import { createServer } from 'node:http';
import { parse } from 'node:url';
import next from 'next';
import { Server as SocketIOServer } from 'socket.io';
import type { Socket } from 'socket.io';
import type {
  ChatMessage,
  Participant,
  PlaybackState,
  RoomState,
  SubtitleTrack,
  VideoFormat,
  VideoItem,
} from './lib/types.ts';

const dev = process.env.NODE_ENV !== 'production';
const hostname = '0.0.0.0';
const port = parseInt(process.env.PORT || '3000', 10);

const PARTICIPANT_COLORS = ['#E59A38', '#38BDF8', '#34D399', '#F472B6'];

interface RoomRecord {
  roomId: string;
  participants: Map<string, Participant>;
  queue: VideoItem[];
  playback: PlaybackState;
  subtitle: SubtitleTrack | null;
  messages: ChatMessage[];
  cleanupTimer: ReturnType<typeof setTimeout> | null;
}

const rooms = new Map<string, RoomRecord>();

function sanitizeRoomId(raw: unknown): string {
  if (typeof raw !== 'string') return 'screening-1';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '')
    .slice(0, 32);
  return cleaned || 'screening-1';
}

function createEmptyRoom(roomId: string): RoomRecord {
  return {
    roomId,
    participants: new Map(),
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
    cleanupTimer: null,
  };
}

function getOrCreateRoom(roomId: string): RoomRecord {
  const existing = rooms.get(roomId);
  if (existing) {
    if (existing.cleanupTimer) {
      clearTimeout(existing.cleanupTimer);
      existing.cleanupTimer = null;
    }
    return existing;
  }
  const created = createEmptyRoom(roomId);
  rooms.set(roomId, created);
  return created;
}

function serializeRoom(room: RoomRecord): RoomState {
  return {
    roomId: room.roomId,
    participants: Array.from(room.participants.values()),
    queue: room.queue,
    playback: room.playback,
    subtitle: room.subtitle,
    messages: room.messages,
  };
}

function computePlaybackTime(pb: PlaybackState, now: number): number {
  if (!pb.isPlaying) return Math.max(0, pb.baseTime);
  const elapsed = Math.max(0, (now - pb.updatedAt) / 1000);
  return Math.max(0, pb.baseTime + elapsed * pb.playbackRate);
}

function appendMessage(room: RoomRecord, msg: ChatMessage): void {
  if (room.messages.some((m) => m.id === msg.id)) return;
  room.messages.push(msg);
  if (room.messages.length > 200) {
    room.messages = room.messages.slice(-200);
  }
}

function isValidHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isPublicFetchableUrl(raw: unknown): raw is string {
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

function inferFormat(url: string, requested?: unknown): VideoFormat {
  if (requested === 'hls' || requested === 'mp4') return requested;
  const lower = url.toLowerCase();
  return lower.includes('.m3u8') || lower.includes('format=m3u8') ? 'hls' : 'mp4';
}

function pickParticipantColor(room: RoomRecord): string {
  const used = new Set(Array.from(room.participants.values()).map((p) => p.color));
  for (const color of PARTICIPANT_COLORS) {
    if (!used.has(color)) return color;
  }
  return PARTICIPANT_COLORS[room.participants.size % PARTICIPANT_COLORS.length];
}

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const httpServer = createServer((req, res) => {
    if (req.url && req.url.startsWith('/socket.io')) {
      return;
    }
    if (req.url && req.url.split('?')[0] === '/api/realtime-mode') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      });
      res.end(
        JSON.stringify({
          websocketAvailable: true,
          socketUrl: null,
          store: 'websocket',
        })
      );
      return;
    }
    const parsedUrl = parse(req.url || '/', true);
    handle(req, res, parsedUrl);
  });

  const io = new SocketIOServer(httpServer, {
    path: '/socket.io',
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
    },
    transports: ['websocket', 'polling'],
  });

  function leaveCurrentRoom(socket: Socket, notify: boolean): void {
    const currentRoomId = socket.data.roomId as string | undefined;
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    socket.leave(currentRoomId);
    socket.data.roomId = undefined;

    if (!room) return;
    const participant = room.participants.get(socket.id);
    if (participant) {
      room.participants.delete(socket.id);
      if (notify) {
        const leaveMsg: ChatMessage = {
          id: `sys-leave-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          senderId: 'system',
          senderName: 'System',
          senderColor: '#64748B',
          text: `${participant.name} left the room`,
          timestamp: Date.now(),
          type: 'system',
        };
        appendMessage(room, leaveMsg);
        io.to(currentRoomId).emit('chat:message', leaveMsg);
      }
      io.to(currentRoomId).emit('room:participants', Array.from(room.participants.values()));
    }

    if (room.participants.size === 0) {
      room.playback.isPlaying = false;
      room.playback.baseTime = computePlaybackTime(room.playback, Date.now());
      room.playback.updatedAt = Date.now();
      room.cleanupTimer = setTimeout(() => {
        const check = rooms.get(currentRoomId);
        if (check && check.participants.size === 0) {
          rooms.delete(currentRoomId);
        }
      }, 30 * 60 * 1000);
    }
  }

  io.on('connection', (socket) => {
    socket.on('clock:ping', (payload: { clientTime?: number }) => {
      socket.emit('clock:pong', {
        clientTime: payload?.clientTime ?? Date.now(),
        serverTime: Date.now(),
      });
    });

    socket.on(
      'room:join',
      (payload: { roomId?: string; participantId?: string; name?: string }) => {
        const roomId = sanitizeRoomId(payload?.roomId);
        const rawName = typeof payload?.name === 'string' ? payload.name.trim() : '';
        const participantId =
          typeof payload?.participantId === 'string' && payload.participantId.trim()
            ? payload.participantId.trim().slice(0, 64)
            : socket.id;

        if (socket.data.roomId && socket.data.roomId !== roomId) {
          leaveCurrentRoom(socket, true);
        } else if (socket.data.roomId === roomId) {
          leaveCurrentRoom(socket, false);
        }

        const room = getOrCreateRoom(roomId);

        // Remove any stale socket for the same participantId (e.g., quick reconnect)
        let preservedColor: string | null = null;
        for (const [sid, existing] of room.participants.entries()) {
          if (existing.id === participantId) {
            preservedColor = existing.color;
            room.participants.delete(sid);
          }
        }

        const defaultName =
          room.participants.size === 0 ? 'Viewer 1' : `Viewer ${room.participants.size + 1}`;
        const name = (rawName || defaultName).slice(0, 32);

        const participant: Participant = {
          id: participantId,
          socketId: socket.id,
          name,
          color: preservedColor || pickParticipantColor(room),
          joinedAt: Date.now(),
          status: 'ready',
        };

        room.participants.set(socket.id, participant);
        socket.data.roomId = roomId;
        socket.data.participantId = participantId;
        socket.join(roomId);

        if (!preservedColor) {
          const joinMsg: ChatMessage = {
            id: `sys-join-${participant.id}-${Date.now()}`,
            senderId: 'system',
            senderName: 'System',
            senderColor: '#64748B',
            text: `${participant.name} joined the room`,
            timestamp: Date.now(),
            type: 'system',
          };
          appendMessage(room, joinMsg);
          socket.to(roomId).emit('chat:message', joinMsg);
        }

        socket.emit('room:state', {
          state: serializeRoom(room),
          serverTime: Date.now(),
        });
        io.to(roomId).emit('room:participants', Array.from(room.participants.values()));
      }
    );

    socket.on('participant:rename', (payload: { name?: string }) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId) return;
      const room = rooms.get(roomId);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;

      const nextName = typeof payload?.name === 'string' ? payload.name.trim().slice(0, 32) : '';
      if (!nextName || nextName === participant.name) return;

      const prevName = participant.name;
      participant.name = nextName;

      const sysMsg: ChatMessage = {
        id: `sys-rename-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        senderId: 'system',
        senderName: 'System',
        senderColor: '#64748B',
        text: `${prevName} is now ${nextName}`,
        timestamp: Date.now(),
        type: 'system',
      };
      appendMessage(room, sysMsg);
      io.to(roomId).emit('chat:message', sysMsg);
      io.to(roomId).emit('room:participants', Array.from(room.participants.values()));
    });

    socket.on('participant:status', (payload: { status?: string }) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId) return;
      const room = rooms.get(roomId);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;

      const nextStatus = payload?.status === 'buffering' ? 'buffering' : 'ready';
      if (participant.status === nextStatus) return;
      participant.status = nextStatus;
      io.to(roomId).emit('room:participants', Array.from(room.participants.values()));
    });

    socket.on(
      'video:add',
      (payload: {
        id?: string;
        url?: string;
        title?: string;
        format?: VideoFormat;
        playImmediately?: boolean;
      }) => {
        const roomId = socket.data.roomId as string | undefined;
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        const participant = room.participants.get(socket.id);
        if (!participant) return;
        if (!isValidHttpUrl(payload?.url)) return;

        const cleanUrl = payload.url.trim();
        const itemId =
          typeof payload?.id === 'string' && payload.id.trim()
            ? payload.id.trim().slice(0, 64)
            : `vid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

        if (room.queue.some((v) => v.id === itemId)) return;

        const format = inferFormat(cleanUrl, payload?.format);
        const title =
          typeof payload?.title === 'string' && payload.title.trim()
            ? payload.title.trim().slice(0, 80)
            : 'Shared Video';

        const item: VideoItem = {
          id: itemId,
          url: cleanUrl,
          title,
          format,
          addedById: participant.id,
          addedByName: participant.name,
          addedAt: Date.now(),
        };

        room.queue.push(item);
        if (room.queue.length > 50) {
          room.queue = room.queue.slice(-50);
        }

        const shouldPlayNow = Boolean(payload?.playImmediately) || !room.playback.currentUrl;
        const now = Date.now();

        if (shouldPlayNow) {
          room.playback = {
            currentVideoId: item.id,
            currentUrl: item.url,
            title: item.title,
            format: item.format,
            isPlaying: true,
            baseTime: 0,
            playbackRate: room.playback.playbackRate || 1,
            updatedAt: now,
            lastActorId: participant.id,
            lastActorName: participant.name,
          };
        }

        const sysMsg: ChatMessage = {
          id: `sys-vid-${item.id}`,
          senderId: 'system',
          senderName: 'System',
          senderColor: '#64748B',
          text: shouldPlayNow
            ? `${participant.name} loaded "${item.title}" (${item.format.toUpperCase()})`
            : `${participant.name} queued "${item.title}" (${item.format.toUpperCase()})`,
          timestamp: now,
          type: 'system',
        };
        appendMessage(room, sysMsg);

        io.to(roomId).emit('room:queue', room.queue);
        io.to(roomId).emit('chat:message', sysMsg);
        if (shouldPlayNow) {
          io.to(roomId).emit('playback:sync', {
            playback: room.playback,
            serverTime: now,
            action: 'load',
          });
        }
      }
    );

    socket.on('video:select', (payload: { videoId?: string }) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId) return;
      const room = rooms.get(roomId);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;

      const item = room.queue.find((v) => v.id === payload?.videoId);
      if (!item) return;

      const now = Date.now();
      room.playback = {
        currentVideoId: item.id,
        currentUrl: item.url,
        title: item.title,
        format: item.format,
        isPlaying: true,
        baseTime: 0,
        playbackRate: room.playback.playbackRate || 1,
        updatedAt: now,
        lastActorId: participant.id,
        lastActorName: participant.name,
      };

      const sysMsg: ChatMessage = {
        id: `sys-sel-${item.id}-${now}`,
        senderId: 'system',
        senderName: 'System',
        senderColor: '#64748B',
        text: `${participant.name} started "${item.title}"`,
        timestamp: now,
        type: 'system',
      };
      appendMessage(room, sysMsg);

      io.to(roomId).emit('chat:message', sysMsg);
      io.to(roomId).emit('playback:sync', {
        playback: room.playback,
        serverTime: now,
        action: 'load',
      });
    });

    socket.on('video:remove', (payload: { videoId?: string }) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId) return;
      const room = rooms.get(roomId);
      if (!room) return;

      const idx = room.queue.findIndex((v) => v.id === payload?.videoId);
      if (idx === -1) return;

      const [removed] = room.queue.splice(idx, 1);
      io.to(roomId).emit('room:queue', room.queue);

      if (room.playback.currentVideoId === removed.id) {
        const now = Date.now();
        const nextItem = room.queue[idx] || room.queue[0] || null;
        if (nextItem) {
          room.playback = {
            currentVideoId: nextItem.id,
            currentUrl: nextItem.url,
            title: nextItem.title,
            format: nextItem.format,
            isPlaying: false,
            baseTime: 0,
            playbackRate: room.playback.playbackRate || 1,
            updatedAt: now,
            lastActorId: room.playback.lastActorId,
            lastActorName: room.playback.lastActorName,
          };
        } else {
          room.playback = {
            currentVideoId: null,
            currentUrl: null,
            title: null,
            format: null,
            isPlaying: false,
            baseTime: 0,
            playbackRate: 1,
            updatedAt: now,
            lastActorId: null,
            lastActorName: null,
          };
        }
        io.to(roomId).emit('playback:sync', {
          playback: room.playback,
          serverTime: now,
          action: 'load',
        });
      }
    });

    socket.on(
      'playback:update',
      (payload: {
        action?: 'play' | 'pause' | 'seek' | 'rate';
        currentTime?: number;
        playbackRate?: number;
      }) => {
        const roomId = socket.data.roomId as string | undefined;
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room || !room.playback.currentUrl) return;
        const participant = room.participants.get(socket.id);
        if (!participant) return;

        const now = Date.now();
        const action = payload?.action || 'seek';
        const fallbackTime = computePlaybackTime(room.playback, now);
        const safeTime =
          typeof payload?.currentTime === 'number' &&
          Number.isFinite(payload.currentTime) &&
          payload.currentTime >= 0
            ? payload.currentTime
            : fallbackTime;

        if (action === 'play') {
          room.playback.isPlaying = true;
          room.playback.baseTime = safeTime;
          room.playback.updatedAt = now;
        } else if (action === 'pause') {
          room.playback.isPlaying = false;
          room.playback.baseTime = safeTime;
          room.playback.updatedAt = now;
        } else if (action === 'seek') {
          room.playback.baseTime = safeTime;
          room.playback.updatedAt = now;
        } else if (action === 'rate') {
          const nextRate = Math.min(2, Math.max(0.5, Number(payload?.playbackRate) || 1));
          room.playback.baseTime = safeTime;
          room.playback.playbackRate = nextRate;
          room.playback.updatedAt = now;
        }

        room.playback.lastActorId = participant.id;
        room.playback.lastActorName = participant.name;

        io.to(roomId).emit('playback:sync', {
          playback: room.playback,
          serverTime: now,
          action,
        });
      }
    );

    socket.on(
      'chat:send',
      (payload: { id?: string; text?: string; videoTimestamp?: number }) => {
        const roomId = socket.data.roomId as string | undefined;
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        const participant = room.participants.get(socket.id);
        if (!participant) return;

        const text = typeof payload?.text === 'string' ? payload.text.trim().slice(0, 1000) : '';
        if (!text) return;

        const msgId =
          typeof payload?.id === 'string' && payload.id.trim()
            ? payload.id.trim().slice(0, 64)
            : `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

        if (room.messages.some((m) => m.id === msgId)) return;

        const videoTimestamp =
          typeof payload?.videoTimestamp === 'number' &&
          Number.isFinite(payload.videoTimestamp) &&
          payload.videoTimestamp >= 0
            ? payload.videoTimestamp
            : undefined;

        const msg: ChatMessage = {
          id: msgId,
          senderId: participant.id,
          senderName: participant.name,
          senderColor: participant.color,
          text,
          timestamp: Date.now(),
          type: 'chat',
          videoTimestamp,
        };

        appendMessage(room, msg);
        io.to(roomId).emit('chat:message', msg);
      }
    );

    socket.on('chat:typing', (payload: { isTyping?: boolean }) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId) return;
      const room = rooms.get(roomId);
      if (!room) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;

      socket.to(roomId).emit('chat:typing', {
        participantId: participant.id,
        name: participant.name,
        isTyping: Boolean(payload?.isTyping),
      });
    });

    socket.on(
      'subtitle:set',
      async (payload: {
        id?: string;
        label?: string;
        url?: string;
        content?: string;
      }) => {
        const roomId = socket.data.roomId as string | undefined;
        if (!roomId) return;
        const room = rooms.get(roomId);
        if (!room) return;
        const participant = room.participants.get(socket.id);
        if (!participant) return;

        const now = Date.now();
        const trackId =
          typeof payload?.id === 'string' && payload.id.trim()
            ? payload.id.trim().slice(0, 64)
            : `sub-${now}-${Math.random().toString(36).slice(2, 7)}`;

        let content = '';
        let sourceType: 'url' | 'upload' = 'upload';
        let sourceUrl: string | undefined;
        let label =
          typeof payload?.label === 'string' && payload.label.trim()
            ? payload.label.trim().slice(0, 80)
            : 'Subtitles.vtt';

        if (typeof payload?.content === 'string' && payload.content.trim()) {
          if (payload.content.length > 1_000_000) {
            socket.emit('subtitle:error', {
              message: 'Subtitle file is too large (1 MB limit).',
            });
            return;
          }
          content = payload.content;
          sourceType = 'upload';
        } else if (typeof payload?.url === 'string' && payload.url.trim()) {
          const rawUrl = payload.url.trim();
          if (!isPublicFetchableUrl(rawUrl)) {
            socket.emit('subtitle:error', {
              message: 'Enter a valid public http:// or https:// .vtt URL.',
            });
            return;
          }
          try {
            const response = await fetch(rawUrl, {
              signal: AbortSignal.timeout(8000),
              headers: { Accept: 'text/vtt, text/plain, */*' },
            });
            if (!response.ok) {
              socket.emit('subtitle:error', {
                message: `Could not fetch subtitle URL (HTTP ${response.status}). Try uploading the .vtt file directly.`,
              });
              return;
            }
            const fetchedText = await response.text();
            if (!fetchedText.trim() || fetchedText.length > 1_000_000) {
              socket.emit('subtitle:error', {
                message: 'Subtitle file is empty or exceeds the 1 MB limit.',
              });
              return;
            }
            if (!fetchedText.includes('-->') && !fetchedText.trim().startsWith('WEBVTT')) {
              socket.emit('subtitle:error', {
                message: 'That URL did not return a valid WebVTT (.vtt) subtitle file.',
              });
              return;
            }
            content = fetchedText;
            sourceType = 'url';
            sourceUrl = rawUrl;
            if (!payload?.label) {
              try {
                const parsed = new URL(rawUrl);
                const last = parsed.pathname.split('/').filter(Boolean).pop();
                if (last) label = decodeURIComponent(last).slice(0, 80);
              } catch {
                label = 'Linked Subtitles.vtt';
              }
            }
          } catch {
            socket.emit('subtitle:error', {
              message:
                'Unable to download the .vtt file from that URL. You can upload the .vtt file directly instead.',
            });
            return;
          }
        } else {
          socket.emit('subtitle:error', {
            message: 'Provide a .vtt file or URL.',
          });
          return;
        }

        const track: SubtitleTrack = {
          id: trackId,
          label,
          sourceType,
          sourceUrl,
          content,
          addedById: participant.id,
          addedByName: participant.name,
          addedAt: now,
        };

        room.subtitle = track;

        const sysMsg: ChatMessage = {
          id: `sys-sub-${track.id}`,
          senderId: 'system',
          senderName: 'System',
          senderColor: '#64748B',
          text: `${participant.name} added subtitles "${track.label}"`,
          timestamp: now,
          type: 'system',
        };
        appendMessage(room, sysMsg);

        io.to(roomId).emit('room:subtitle', track);
        io.to(roomId).emit('chat:message', sysMsg);
      }
    );

    socket.on('subtitle:clear', () => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId) return;
      const room = rooms.get(roomId);
      if (!room || !room.subtitle) return;
      const participant = room.participants.get(socket.id);
      if (!participant) return;

      room.subtitle = null;
      const now = Date.now();
      const sysMsg: ChatMessage = {
        id: `sys-sub-clear-${now}`,
        senderId: 'system',
        senderName: 'System',
        senderColor: '#64748B',
        text: `${participant.name} removed subtitles`,
        timestamp: now,
        type: 'system',
      };
      appendMessage(room, sysMsg);
      io.to(roomId).emit('room:subtitle', null);
      io.to(roomId).emit('chat:message', sysMsg);
    });

    socket.on('disconnect', () => {
      leaveCurrentRoom(socket, true);
    });
  });

  httpServer.listen(port, hostname, () => {
    console.log(`> FrameTwo ready on http://${hostname}:${port}`);
  });
});
