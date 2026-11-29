import { NextRequest, NextResponse } from 'next/server';
import {
  appendRoomMessage,
  computeRoomPlaybackTime,
  createEmptyServerlessRoom,
  inferVideoFormat,
  isPublicFetchableUrl,
  isValidHttpUrl,
  pruneStaleRoomEntries,
  sanitizeRoomId,
  serializeServerlessRoom,
  upsertServerlessParticipant,
  type ServerlessRoomRecord,
} from '@/lib/roomLogic';
import type { ChatMessage, SubtitleTrack, VideoFormat, VideoItem } from '@/lib/types';

export const dynamic = 'force-dynamic';

const ROOM_TTL_SECONDS = 60 * 60 * 6; // 6 hours

declare global {
  var __frametwoServerlessRooms: Map<string, ServerlessRoomRecord> | undefined;
}

function getMemoryStore(): Map<string, ServerlessRoomRecord> {
  if (!globalThis.__frametwoServerlessRooms) {
    globalThis.__frametwoServerlessRooms = new Map();
  }
  return globalThis.__frametwoServerlessRooms;
}

function getUpstashConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) return null;
  return { url, token };
}

async function loadRoom(roomId: string): Promise<ServerlessRoomRecord> {
  const upstash = getUpstashConfig();
  if (upstash) {
    try {
      const res = await fetch(`${upstash.url}/get/${encodeURIComponent(`frametwo:room:${roomId}`)}`, {
        headers: { Authorization: `Bearer ${upstash.token}` },
        cache: 'no-store',
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: string | null };
        if (data?.result) {
          return JSON.parse(data.result) as ServerlessRoomRecord;
        }
      }
    } catch {
      // Fall back to empty/memory room
    }
    return createEmptyServerlessRoom(roomId);
  }

  const store = getMemoryStore();
  const existing = store.get(roomId);
  if (existing) return existing;
  const created = createEmptyServerlessRoom(roomId);
  store.set(roomId, created);
  return created;
}

async function saveRoom(room: ServerlessRoomRecord): Promise<void> {
  const upstash = getUpstashConfig();
  if (upstash) {
    try {
      await fetch(
        `${upstash.url}/set/${encodeURIComponent(`frametwo:room:${room.roomId}`)}?EX=${ROOM_TTL_SECONDS}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${upstash.token}`,
            'Content-Type': 'text/plain',
          },
          body: JSON.stringify(room),
        }
      );
    } catch {
      // Ignore transient write failure
    }
    return;
  }

  getMemoryStore().set(room.roomId, room);
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const roomId = sanitizeRoomId(searchParams.get('roomId'));
  const participantId = searchParams.get('participantId')?.trim().slice(0, 64) || '';
  const name = searchParams.get('name')?.trim().slice(0, 32) || undefined;

  const now = Date.now();
  const room = await loadRoom(roomId);
  let dirty = pruneStaleRoomEntries(room, now);

  if (participantId) {
    const existing = room.participants.find((p) => p.id === participantId);
    if (!existing) {
      upsertServerlessParticipant(room, participantId, name, now);
      dirty = true;
    } else if (now - existing.lastSeen > 3000) {
      existing.lastSeen = now;
      dirty = true;
    }
  }

  if (dirty) {
    await saveRoom(room);
  }

  const serialized = serializeServerlessRoom(room);
  return NextResponse.json(
    {
      ...serialized,
      serverTime: now,
    },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}

export async function POST(req: NextRequest) {
  let body: {
    roomId?: string;
    participantId?: string;
    name?: string;
    event?: string;
    payload?: Record<string, unknown>;
  };

  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const roomId = sanitizeRoomId(body?.roomId);
  const participantId = body?.participantId?.trim().slice(0, 64);
  const event = body?.event;
  const payload = body?.payload || {};

  if (!participantId || !event) {
    return NextResponse.json({ error: 'Missing participantId or event' }, { status: 400 });
  }

  const now = Date.now();
  const room = await loadRoom(roomId);
  pruneStaleRoomEntries(room, now);

  if (event === 'leave') {
    const idx = room.participants.findIndex((p) => p.id === participantId);
    if (idx !== -1) {
      const [removed] = room.participants.splice(idx, 1);
      appendRoomMessage(room, {
        id: `sys-leave-${removed.id}-${now}`,
        senderId: 'system',
        senderName: 'System',
        senderColor: '#64748B',
        text: `${removed.name} left the room`,
        timestamp: now,
        type: 'system',
      });
      if (room.participants.length === 0 && room.playback.isPlaying) {
        room.playback.isPlaying = false;
        room.playback.baseTime = computeRoomPlaybackTime(room.playback, now);
        room.playback.updatedAt = now;
      }
      await saveRoom(room);
    }
    return NextResponse.json({ ...serializeServerlessRoom(room), serverTime: now });
  }

  const participant = upsertServerlessParticipant(room, participantId, body?.name, now);
  let errorMessage: string | null = null;

  if (event === 'rename') {
    const nextName =
      typeof payload.name === 'string' ? payload.name.trim().slice(0, 32) : '';
    if (nextName && nextName !== participant.name) {
      const prevName = participant.name;
      participant.name = nextName;
      appendRoomMessage(room, {
        id: `sys-rename-${now}-${Math.random().toString(36).slice(2, 6)}`,
        senderId: 'system',
        senderName: 'System',
        senderColor: '#64748B',
        text: `${prevName} is now ${nextName}`,
        timestamp: now,
        type: 'system',
      });
    }
  } else if (event === 'status') {
    participant.status = payload.status === 'buffering' ? 'buffering' : 'ready';
  } else if (event === 'video:add') {
    if (isValidHttpUrl(payload.url)) {
      const cleanUrl = payload.url.trim();
      const itemId =
        typeof payload.id === 'string' && payload.id.trim()
          ? payload.id.trim().slice(0, 64)
          : `vid-${now}-${Math.random().toString(36).slice(2, 7)}`;

      if (!room.queue.some((v) => v.id === itemId)) {
        const format = inferVideoFormat(cleanUrl, payload.format as VideoFormat | undefined);
        const title =
          typeof payload.title === 'string' && payload.title.trim()
            ? payload.title.trim().slice(0, 80)
            : 'Shared Video';

        const item: VideoItem = {
          id: itemId,
          url: cleanUrl,
          title,
          format,
          addedById: participant.id,
          addedByName: participant.name,
          addedAt: now,
        };

        room.queue.push(item);
        if (room.queue.length > 50) room.queue = room.queue.slice(-50);

        const shouldPlayNow = Boolean(payload.playImmediately) || !room.playback.currentUrl;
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

        appendRoomMessage(room, {
          id: `sys-vid-${item.id}`,
          senderId: 'system',
          senderName: 'System',
          senderColor: '#64748B',
          text: shouldPlayNow
            ? `${participant.name} loaded "${item.title}" (${item.format.toUpperCase()})`
            : `${participant.name} queued "${item.title}" (${item.format.toUpperCase()})`,
          timestamp: now,
          type: 'system',
        });
      }
    }
  } else if (event === 'video:select') {
    const item = room.queue.find((v) => v.id === payload.videoId);
    if (item) {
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
      appendRoomMessage(room, {
        id: `sys-sel-${item.id}-${now}`,
        senderId: 'system',
        senderName: 'System',
        senderColor: '#64748B',
        text: `${participant.name} started "${item.title}"`,
        timestamp: now,
        type: 'system',
      });
    }
  } else if (event === 'video:remove') {
    const idx = room.queue.findIndex((v) => v.id === payload.videoId);
    if (idx !== -1) {
      const [removed] = room.queue.splice(idx, 1);
      if (room.playback.currentVideoId === removed.id) {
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
      }
    }
  } else if (event === 'playback:update' && room.playback.currentUrl) {
    const action = (payload.action as 'play' | 'pause' | 'seek' | 'rate') || 'seek';
    const fallbackTime = computeRoomPlaybackTime(room.playback, now);
    const safeTime =
      typeof payload.currentTime === 'number' &&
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
      room.playback.baseTime = safeTime;
      room.playback.playbackRate = Math.min(2, Math.max(0.5, Number(payload.playbackRate) || 1));
      room.playback.updatedAt = now;
    }

    room.playback.lastActorId = participant.id;
    room.playback.lastActorName = participant.name;
  } else if (event === 'chat:send') {
    const text = typeof payload.text === 'string' ? payload.text.trim().slice(0, 1000) : '';
    if (text) {
      const msgId =
        typeof payload.id === 'string' && payload.id.trim()
          ? payload.id.trim().slice(0, 64)
          : `msg-${now}-${Math.random().toString(36).slice(2, 7)}`;

      const videoTimestamp =
        typeof payload.videoTimestamp === 'number' &&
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
        timestamp: now,
        type: 'chat',
        videoTimestamp,
      };
      appendRoomMessage(room, msg);
    }
  } else if (event === 'chat:typing') {
    const isTyping = Boolean(payload.isTyping);
    room.typing = room.typing.filter((t) => t.participantId !== participant.id);
    if (isTyping) {
      room.typing.push({
        participantId: participant.id,
        name: participant.name,
        isTyping: true,
        updatedAt: now,
      });
    }
  } else if (event === 'subtitle:set') {
    const trackId =
      typeof payload.id === 'string' && payload.id.trim()
        ? payload.id.trim().slice(0, 64)
        : `sub-${now}-${Math.random().toString(36).slice(2, 7)}`;

    let content = '';
    let sourceType: 'url' | 'upload' = 'upload';
    let sourceUrl: string | undefined;
    let label =
      typeof payload.label === 'string' && payload.label.trim()
        ? payload.label.trim().slice(0, 80)
        : 'Subtitles.vtt';

    if (typeof payload.content === 'string' && payload.content.trim()) {
      if (payload.content.length > 1_000_000) {
        errorMessage = 'Subtitle file is too large (1 MB limit).';
      } else {
        content = payload.content;
        sourceType = 'upload';
      }
    } else if (typeof payload.url === 'string' && payload.url.trim()) {
      const rawUrl = payload.url.trim();
      if (!isPublicFetchableUrl(rawUrl)) {
        errorMessage = 'Enter a valid public http:// or https:// .vtt URL.';
      } else {
        try {
          const response = await fetch(rawUrl, {
            signal: AbortSignal.timeout(8000),
            headers: { Accept: 'text/vtt, text/plain, */*' },
          });
          if (!response.ok) {
            errorMessage = `Could not fetch subtitle URL (HTTP ${response.status}). Try uploading the .vtt file directly.`;
          } else {
            const fetchedText = await response.text();
            if (!fetchedText.trim() || fetchedText.length > 1_000_000) {
              errorMessage = 'Subtitle file is empty or exceeds the 1 MB limit.';
            } else if (!fetchedText.includes('-->') && !fetchedText.trim().startsWith('WEBVTT')) {
              errorMessage = 'That URL did not return a valid WebVTT (.vtt) subtitle file.';
            } else {
              content = fetchedText;
              sourceType = 'url';
              sourceUrl = rawUrl;
              if (!payload.label) {
                try {
                  const parsed = new URL(rawUrl);
                  const last = parsed.pathname.split('/').filter(Boolean).pop();
                  if (last) label = decodeURIComponent(last).slice(0, 80);
                } catch {
                  label = 'Linked Subtitles.vtt';
                }
              }
            }
          }
        } catch {
          errorMessage =
            'Unable to download the .vtt file from that URL. You can upload the .vtt file directly instead.';
        }
      }
    } else {
      errorMessage = 'Provide a .vtt file or URL.';
    }

    if (!errorMessage && content) {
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
      appendRoomMessage(room, {
        id: `sys-sub-${track.id}`,
        senderId: 'system',
        senderName: 'System',
        senderColor: '#64748B',
        text: `${participant.name} added subtitles "${track.label}"`,
        timestamp: now,
        type: 'system',
      });
    }
  } else if (event === 'subtitle:clear' && room.subtitle) {
    room.subtitle = null;
    appendRoomMessage(room, {
      id: `sys-sub-clear-${now}`,
      senderId: 'system',
      senderName: 'System',
      senderColor: '#64748B',
      text: `${participant.name} removed subtitles`,
      timestamp: now,
      type: 'system',
    });
  }

  await saveRoom(room);
  const serialized = serializeServerlessRoom(room);

  return NextResponse.json(
    {
      ...serialized,
      serverTime: now,
      error: errorMessage,
    },
    {
      status: errorMessage ? 400 : 200,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}
