import type {
  ChatMessage,
  Participant,
  PlaybackState,
  RoomState,
  SubtitleTrack,
  TypingPayload,
  VideoFormat,
  VideoItem,
} from './types.ts';

export const PARTICIPANT_COLORS = ['#E59A38', '#38BDF8', '#34D399', '#F472B6'];

export interface StoredParticipant extends Participant {
  lastSeen: number;
}

export interface StoredTyping extends TypingPayload {
  updatedAt: number;
}

export interface ServerlessRoomRecord {
  roomId: string;
  participants: StoredParticipant[];
  queue: VideoItem[];
  playback: PlaybackState;
  subtitle: SubtitleTrack | null;
  messages: ChatMessage[];
  typing: StoredTyping[];
}

export function sanitizeRoomId(raw: unknown): string {
  if (typeof raw !== 'string') return 'screening-1';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '')
    .slice(0, 32);
  return cleaned || 'screening-1';
}

export function createEmptyServerlessRoom(roomId: string): ServerlessRoomRecord {
  return {
    roomId,
    participants: [],
    queue: [],
    playback: {
      currentVideoId: null,
      currentUrl: null,
      title: null,
      format: null,
      isPlaying: false,
      baseTime: 0,
      playbackRate: 1,
      updatedAt: Date.now(),
      lastActorId: null,
      lastActorName: null,
    },
    subtitle: null,
    messages: [],
    typing: [],
  };
}

export function pruneStaleRoomEntries(room: ServerlessRoomRecord, now: number): boolean {
  let changed = false;
  const activeParticipants = room.participants.filter((p) => now - p.lastSeen < 18000);
  if (activeParticipants.length !== room.participants.length) {
    const activeIds = new Set(activeParticipants.map((p) => p.id));
    for (const oldP of room.participants) {
      if (!activeIds.has(oldP.id)) {
        appendRoomMessage(room, {
          id: `sys-leave-${oldP.id}-${now}`,
          senderId: 'system',
          senderName: 'System',
          senderColor: '#64748B',
          text: `${oldP.name} left the room`,
          timestamp: now,
          type: 'system',
        });
      }
    }
    room.participants = activeParticipants;
    if (room.participants.length === 0 && room.playback.isPlaying) {
      room.playback.isPlaying = false;
      room.playback.baseTime = computeRoomPlaybackTime(room.playback, now);
      room.playback.updatedAt = now;
    }
    changed = true;
  }

  const activeTyping = room.typing.filter((t) => t.isTyping && now - t.updatedAt < 4000);
  if (activeTyping.length !== room.typing.length) {
    room.typing = activeTyping;
    changed = true;
  }

  return changed;
}

export function serializeServerlessRoom(room: ServerlessRoomRecord): {
  state: RoomState;
  typingUsers: TypingPayload[];
} {
  return {
    state: {
      roomId: room.roomId,
      participants: room.participants.map(({ lastSeen: _lastSeen, ...rest }) => rest),
      queue: room.queue,
      playback: room.playback,
      subtitle: room.subtitle,
      messages: room.messages,
    },
    typingUsers: room.typing.map(({ updatedAt: _updatedAt, ...rest }) => rest),
  };
}

export function computeRoomPlaybackTime(pb: PlaybackState, now: number): number {
  if (!pb.isPlaying) return Math.max(0, pb.baseTime);
  const elapsed = Math.max(0, (now - pb.updatedAt) / 1000);
  return Math.max(0, pb.baseTime + elapsed * (pb.playbackRate || 1));
}

export function appendRoomMessage(room: ServerlessRoomRecord, msg: ChatMessage): void {
  if (room.messages.some((m) => m.id === msg.id)) return;
  room.messages.push(msg);
  if (room.messages.length > 200) {
    room.messages = room.messages.slice(-200);
  }
}

export function isValidHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isPublicFetchableUrl(raw: unknown): raw is string {
  if (!isValidHttpUrl(raw)) return false;
  try {
    const parsed = new URL(raw.trim());
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function inferVideoFormat(url: string, requested?: unknown): VideoFormat {
  if (requested === 'hls' || requested === 'mp4') return requested;
  const lower = url.toLowerCase();
  return lower.includes('.m3u8') || lower.includes('format=m3u8') ? 'hls' : 'mp4';
}

export function pickColorForParticipant(room: ServerlessRoomRecord): string {
  const used = new Set(room.participants.map((p) => p.color));
  for (const color of PARTICIPANT_COLORS) {
    if (!used.has(color)) return color;
  }
  return PARTICIPANT_COLORS[room.participants.length % PARTICIPANT_COLORS.length];
}

export function upsertServerlessParticipant(
  room: ServerlessRoomRecord,
  participantId: string,
  rawName: string | undefined,
  now: number
): StoredParticipant {
  const existing = room.participants.find((p) => p.id === participantId);
  if (existing) {
    existing.lastSeen = now;
    if (rawName && rawName.trim() && rawName.trim() !== existing.name) {
      existing.name = rawName.trim().slice(0, 32);
    }
    return existing;
  }

  const defaultName =
    room.participants.length === 0 ? 'Viewer 1' : `Viewer ${room.participants.length + 1}`;
  const cleanName = (rawName?.trim() || defaultName).slice(0, 32);
  const created: StoredParticipant = {
    id: participantId,
    socketId: participantId,
    name: cleanName,
    color: pickColorForParticipant(room),
    joinedAt: now,
    status: 'ready',
    lastSeen: now,
  };
  room.participants.push(created);

  appendRoomMessage(room, {
    id: `sys-join-${created.id}-${now}`,
    senderId: 'system',
    senderName: 'System',
    senderColor: '#64748B',
    text: `${created.name} joined the room`,
    timestamp: now,
    type: 'system',
  });

  return created;
}
