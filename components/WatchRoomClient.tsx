'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import AddVideoBar from './AddVideoBar';
import ChatSidebar from './ChatSidebar';
import QueueStrip from './QueueStrip';
import RoomHeader from './RoomHeader';
import VideoPlayer from './VideoPlayer';
import { formatTimecode, type SampleVideo } from '@/lib/samples';
import type {
  ChatMessage,
  Participant,
  PlaybackState,
  RoomState,
  SubtitleTrack,
  TypingPayload,
  VideoFormat,
  VideoItem,
} from '@/lib/types';

interface WatchRoomClientProps {
  initialRoomId: string;
}

interface RealtimeModeResponse {
  websocketAvailable: boolean;
  socketUrl: string | null;
  store: string;
}

interface ServerlessRoomResponse {
  state: RoomState;
  typingUsers: TypingPayload[];
  serverTime: number;
  error?: string | null;
}

const EMPTY_PLAYBACK: PlaybackState = {
  currentVideoId: null,
  currentUrl: null,
  title: null,
  format: null,
  isPlaying: false,
  baseTime: 0,
  playbackRate: 1,
  updatedAt: 0,
  lastActorId: null,
  lastActorName: null,
};

function getOrCreateTabParticipantId(): string {
  if (typeof window === 'undefined') return 'viewer-ssr';
  const existing = window.sessionStorage.getItem('frametwo_participant_id');
  if (existing) return existing;
  const created = `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  window.sessionStorage.setItem('frametwo_participant_id', created);
  return created;
}

function getSavedDisplayName(): string {
  if (typeof window === 'undefined') return '';
  return window.sessionStorage.getItem('frametwo_display_name') || '';
}

function playbackEqual(a: PlaybackState, b: PlaybackState): boolean {
  return (
    a.currentVideoId === b.currentVideoId &&
    a.currentUrl === b.currentUrl &&
    a.isPlaying === b.isPlaying &&
    a.baseTime === b.baseTime &&
    a.playbackRate === b.playbackRate &&
    a.updatedAt === b.updatedAt
  );
}

export default function WatchRoomClient({ initialRoomId }: WatchRoomClientProps) {
  const [roomId, setRoomId] = useState<string>(initialRoomId);
  const [participantId] = useState<string>(() => getOrCreateTabParticipantId());
  const [connectionStatus, setConnectionStatus] = useState<
    'connected' | 'connecting' | 'disconnected'
  >('connecting');
  const [transportMode, setTransportMode] = useState<'detecting' | 'websocket' | 'http'>(
    'detecting'
  );
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [queue, setQueue] = useState<VideoItem[]>([]);
  const [playback, setPlayback] = useState<PlaybackState>(EMPTY_PLAYBACK);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [typingUsers, setTypingUsers] = useState<TypingPayload[]>([]);
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0);
  const [currentVideoTime, setCurrentVideoTime] = useState<number>(0);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [subtitle, setSubtitle] = useState<SubtitleTrack | null>(null);
  const [subtitleError, setSubtitleError] = useState<string | null>(null);
  const [captionsEnabled, setCaptionsEnabled] = useState<boolean>(true);
  const [isSubtitlePanelOpen, setIsSubtitlePanelOpen] = useState<boolean>(false);
  const [mobileTab, setMobileTab] = useState<'chat' | 'queue'>('chat');

  const socketRef = useRef<Socket | null>(null);
  const seekRequestRef = useRef<((seconds: number) => void) | null>(null);
  const roomIdRef = useRef(roomId);
  const syncNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPlaybackRef = useRef<PlaybackState>(EMPTY_PLAYBACK);
  const broadcastRef = useRef<BroadcastChannel | null>(null);
  const pollNowRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    roomIdRef.current = roomId;
  }, [roomId]);

  useEffect(() => {
    lastPlaybackRef.current = playback;
  }, [playback]);

  // Keep URL ?room= synchronized
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('room') !== roomId) {
      url.searchParams.set('room', roomId);
      window.history.replaceState(null, '', url.toString());
    }
  }, [roomId]);

  const showRemoteActionNotice = useCallback(
    (pb: PlaybackState, action?: string) => {
      if (pb.lastActorId && pb.lastActorId !== participantId && pb.lastActorName) {
        const verb =
          action === 'seek'
            ? 'jumped to'
            : action === 'rate'
              ? `set speed ${pb.playbackRate}x at`
              : pb.isPlaying
                ? 'resumed at'
                : 'paused at';
        setSyncNotice(`${pb.lastActorName} ${verb} ${formatTimecode(pb.baseTime)}`);
        if (syncNoticeTimerRef.current) clearTimeout(syncNoticeTimerRef.current);
        syncNoticeTimerRef.current = setTimeout(() => setSyncNotice(null), 2600);
      }
    },
    [participantId]
  );

  const applyServerlessSnapshot = useCallback(
    (data: ServerlessRoomResponse) => {
      if (data.serverTime) {
        setClockOffsetMs(data.serverTime - Date.now());
      }
      const st = data.state;
      setParticipants(st.participants || []);
      setQueue(st.queue || []);
      setMessages(st.messages || []);
      setTypingUsers(data.typingUsers || []);

      setSubtitle((prev) => {
        const nextSub = st.subtitle || null;
        if (prev?.id !== nextSub?.id && nextSub) {
          setCaptionsEnabled(true);
        }
        return nextSub;
      });

      const nextPb = st.playback || EMPTY_PLAYBACK;
      if (!playbackEqual(lastPlaybackRef.current, nextPb)) {
        const prevPb = lastPlaybackRef.current;
        const inferredAction =
          prevPb.playbackRate !== nextPb.playbackRate
            ? 'rate'
            : prevPb.isPlaying === nextPb.isPlaying && prevPb.currentUrl === nextPb.currentUrl
              ? 'seek'
              : undefined;
        setPlayback(nextPb);
        showRemoteActionNotice(nextPb, inferredAction);
      }
    },
    [showRemoteActionNotice]
  );

  // Detect WebSocket availability and initialize appropriate transport
  useEffect(() => {
    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let activeSocket: Socket | null = null;
    let inFlightController: AbortController | null = null;
    let isPolling = false;

    const setupHttpSync = () => {
      if (cancelled) return;
      setTransportMode('http');

      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel(`frametwo-room-${roomIdRef.current}`);
        broadcastRef.current = bc;
        bc.onmessage = () => {
          pollNowRef.current?.();
        };
      }

      const fetchState = async () => {
        if (cancelled || isPolling) return;
        isPolling = true;
        inFlightController = new AbortController();
        try {
          const params = new URLSearchParams({
            roomId: roomIdRef.current,
            participantId,
            name: getSavedDisplayName(),
          });
          const res = await fetch(`/api/room?${params.toString()}`, {
            cache: 'no-store',
            signal: inFlightController.signal,
          });
          if (!res.ok) {
            setConnectionStatus('disconnected');
            return;
          }
          const data = (await res.json()) as ServerlessRoomResponse;
          if (!cancelled) {
            setConnectionStatus('connected');
            applyServerlessSnapshot(data);
          }
        } catch {
          if (!cancelled) {
            setConnectionStatus('disconnected');
          }
        } finally {
          isPolling = false;
        }
      };

      pollNowRef.current = () => {
        void fetchState();
      };

      void fetchState();
      pollTimer = setInterval(() => {
        void fetchState();
      }, 750);

      const handlePageHide = () => {
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          const blob = new Blob(
            [
              JSON.stringify({
                roomId: roomIdRef.current,
                participantId,
                event: 'leave',
              }),
            ],
            { type: 'application/json' }
          );
          navigator.sendBeacon('/api/room', blob);
        }
      };
      window.addEventListener('pagehide', handlePageHide);

      return () => {
        window.removeEventListener('pagehide', handlePageHide);
      };
    };

    const setupWebSocket = (targetUrl: string | null) => {
      if (cancelled) return;
      setTransportMode('websocket');

      const socket = targetUrl
        ? io(targetUrl, {
            path: '/socket.io',
            transports: ['websocket', 'polling'],
            reconnection: true,
            reconnectionAttempts: Infinity,
            reconnectionDelay: 600,
            reconnectionDelayMax: 4000,
          })
        : io({
            path: '/socket.io',
            transports: ['websocket', 'polling'],
            reconnection: true,
            reconnectionAttempts: Infinity,
            reconnectionDelay: 600,
            reconnectionDelayMax: 4000,
          });

      activeSocket = socket;
      socketRef.current = socket;

      const joinActiveRoom = () => {
        socket.emit('clock:ping', { clientTime: Date.now() });
        socket.emit('room:join', {
          roomId: roomIdRef.current,
          participantId,
          name: getSavedDisplayName(),
        });
      };

      socket.on('connect', () => {
        setConnectionStatus('connected');
        joinActiveRoom();
      });

      socket.on('disconnect', () => {
        setConnectionStatus('disconnected');
      });

      socket.on('connect_error', () => {
        setConnectionStatus('disconnected');
      });

      socket.on('clock:pong', (payload: { clientTime: number; serverTime: number }) => {
        const now = Date.now();
        const rtt = Math.max(0, now - payload.clientTime);
        const estimatedServerNow = payload.serverTime + rtt / 2;
        setClockOffsetMs(estimatedServerNow - now);
      });

      socket.on('room:state', (payload: { state: RoomState; serverTime: number }) => {
        const now = Date.now();
        if (payload.serverTime) {
          setClockOffsetMs(payload.serverTime - now);
        }
        setParticipants(payload.state.participants || []);
        setQueue(payload.state.queue || []);
        setPlayback(payload.state.playback || EMPTY_PLAYBACK);
        setSubtitle(payload.state.subtitle || null);
        setMessages(payload.state.messages || []);
        setTypingUsers([]);
      });

      socket.on('room:participants', (list: Participant[]) => {
        setParticipants(list);
      });

      socket.on('room:queue', (nextQueue: VideoItem[]) => {
        setQueue(nextQueue);
      });

      socket.on('room:subtitle', (track: SubtitleTrack | null) => {
        setSubtitle(track);
        setSubtitleError(null);
        if (track) {
          setCaptionsEnabled(true);
        }
      });

      socket.on('subtitle:error', (payload: { message?: string }) => {
        setSubtitleError(payload?.message || 'Unable to load subtitle file.');
      });

      socket.on(
        'playback:sync',
        (payload: { playback: PlaybackState; serverTime: number; action?: string }) => {
          if (payload.serverTime) {
            setClockOffsetMs(payload.serverTime - Date.now());
          }
          setPlayback(payload.playback);
          showRemoteActionNotice(payload.playback, payload.action);
        }
      );

      socket.on('chat:message', (msg: ChatMessage) => {
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          const next = [...prev, msg];
          return next.length > 200 ? next.slice(-200) : next;
        });
      });

      socket.on('chat:typing', (payload: TypingPayload) => {
        setTypingUsers((prev) => {
          const filtered = prev.filter((item) => item.participantId !== payload.participantId);
          if (payload.isTyping) {
            return [...filtered, payload];
          }
          return filtered;
        });
      });

      pingTimer = setInterval(() => {
        if (socket.connected) {
          socket.emit('clock:ping', { clientTime: Date.now() });
        }
      }, 30000);
    };

    let cleanupHttpListeners: (() => void) | undefined;

    const init = async () => {
      const envSocketUrl = process.env.NEXT_PUBLIC_SOCKET_URL?.trim() || null;
      if (envSocketUrl) {
        setupWebSocket(envSocketUrl);
        return;
      }

      try {
        const res = await fetch('/api/realtime-mode', { cache: 'no-store' });
        if (cancelled) return;
        if (res.ok) {
          const mode = (await res.json()) as RealtimeModeResponse;
          if (mode.websocketAvailable) {
            setupWebSocket(mode.socketUrl || null);
            return;
          }
        }
      } catch {
        // Fall through to HTTP sync
      }

      cleanupHttpListeners = setupHttpSync();
    };

    void init();

    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
      if (pingTimer) clearInterval(pingTimer);
      inFlightController?.abort();
      cleanupHttpListeners?.();
      if (broadcastRef.current) {
        broadcastRef.current.close();
        broadcastRef.current = null;
      }
      if (activeSocket) {
        activeSocket.disconnect();
        socketRef.current = null;
      }
    };
  }, [participantId, applyServerlessSnapshot, showRemoteActionNotice]);

  const sendHttpEvent = useCallback(
    async (event: string, payload: Record<string, unknown> = {}, targetRoomId?: string) => {
      try {
        const res = await fetch('/api/room', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            roomId: targetRoomId || roomIdRef.current,
            participantId,
            name: getSavedDisplayName(),
            event,
            payload,
          }),
        });
        const data = (await res.json()) as ServerlessRoomResponse;
        if (!res.ok && data.error) {
          setSubtitleError(data.error);
          return;
        }
        if (data.state) {
          setConnectionStatus('connected');
          applyServerlessSnapshot(data);
          broadcastRef.current?.postMessage({ roomId: targetRoomId || roomIdRef.current });
        }
      } catch {
        setConnectionStatus('disconnected');
      }
    },
    [participantId, applyServerlessSnapshot]
  );

  const handleSwitchRoom = useCallback(
    (nextRoomId: string) => {
      if (!nextRoomId || nextRoomId === roomId) return;
      setRoomId(nextRoomId);
      setQueue([]);
      setPlayback(EMPTY_PLAYBACK);
      setSubtitle(null);
      setSubtitleError(null);
      setMessages([]);
      setTypingUsers([]);
      if (transportMode === 'websocket' && socketRef.current?.connected) {
        socketRef.current.emit('room:join', {
          roomId: nextRoomId,
          participantId,
          name: getSavedDisplayName(),
        });
      } else if (transportMode === 'http') {
        void sendHttpEvent('join', {}, nextRoomId);
      }
    },
    [roomId, participantId, transportMode, sendHttpEvent]
  );

  const handleAddVideo = useCallback(
    (payload: {
      url: string;
      title: string;
      format: VideoFormat;
      playImmediately: boolean;
    }) => {
      const id = `vid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const body = {
        id,
        url: payload.url,
        title: payload.title,
        format: payload.format,
        playImmediately: payload.playImmediately,
      };
      if (transportMode === 'websocket') {
        socketRef.current?.emit('video:add', body);
      } else {
        void sendHttpEvent('video:add', body);
      }
    },
    [transportMode, sendHttpEvent]
  );

  const handleQuickLoadSample = useCallback(
    (sample: SampleVideo) => {
      handleAddVideo({
        url: sample.url,
        title: sample.title,
        format: sample.format,
        playImmediately: true,
      });
    },
    [handleAddVideo]
  );

  const handleSelectVideo = useCallback(
    (videoId: string) => {
      if (transportMode === 'websocket') {
        socketRef.current?.emit('video:select', { videoId });
      } else {
        void sendHttpEvent('video:select', { videoId });
      }
    },
    [transportMode, sendHttpEvent]
  );

  const handleRemoveVideo = useCallback(
    (videoId: string) => {
      if (transportMode === 'websocket') {
        socketRef.current?.emit('video:remove', { videoId });
      } else {
        void sendHttpEvent('video:remove', { videoId });
      }
    },
    [transportMode, sendHttpEvent]
  );

  const handleEmitPlayback = useCallback(
    (
      action: 'play' | 'pause' | 'seek' | 'rate',
      currentTime: number,
      playbackRate?: number
    ) => {
      if (transportMode === 'websocket') {
        socketRef.current?.emit('playback:update', {
          action,
          currentTime,
          playbackRate,
        });
      } else {
        void sendHttpEvent('playback:update', {
          action,
          currentTime,
          playbackRate,
        });
      }
    },
    [transportMode, sendHttpEvent]
  );

  const handleStatusChange = useCallback(
    (status: 'ready' | 'buffering') => {
      if (transportMode === 'websocket') {
        socketRef.current?.emit('participant:status', { status });
      } else if (transportMode === 'http') {
        void sendHttpEvent('status', { status });
      }
    },
    [transportMode, sendHttpEvent]
  );

  const handleRename = useCallback(
    (nextName: string) => {
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem('frametwo_display_name', nextName);
      }
      if (transportMode === 'websocket') {
        socketRef.current?.emit('participant:rename', { name: nextName });
      } else {
        void sendHttpEvent('rename', { name: nextName });
      }
    },
    [transportMode, sendHttpEvent]
  );

  const handleSendMessage = useCallback(
    (text: string, videoTimestamp?: number) => {
      const id = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      if (transportMode === 'websocket') {
        socketRef.current?.emit('chat:send', {
          id,
          text,
          videoTimestamp,
        });
      } else {
        void sendHttpEvent('chat:send', {
          id,
          text,
          videoTimestamp,
        });
      }
    },
    [transportMode, sendHttpEvent]
  );

  const handleTypingChange = useCallback(
    (isTyping: boolean) => {
      if (transportMode === 'websocket') {
        socketRef.current?.emit('chat:typing', { isTyping });
      } else if (transportMode === 'http') {
        void sendHttpEvent('chat:typing', { isTyping });
      }
    },
    [transportMode, sendHttpEvent]
  );

  const handleSeekToTimestamp = useCallback((seconds: number) => {
    seekRequestRef.current?.(seconds);
  }, []);

  const handleLinkSubtitle = useCallback(
    (payload: { url: string; label: string }) => {
      setSubtitleError(null);
      const body = {
        id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        url: payload.url,
        label: payload.label,
      };
      if (transportMode === 'websocket') {
        socketRef.current?.emit('subtitle:set', body);
      } else {
        void sendHttpEvent('subtitle:set', body);
      }
    },
    [transportMode, sendHttpEvent]
  );

  const handleUploadSubtitle = useCallback(
    (payload: { label: string; content: string }) => {
      setSubtitleError(null);
      const body = {
        id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        label: payload.label,
        content: payload.content,
      };
      if (transportMode === 'websocket') {
        socketRef.current?.emit('subtitle:set', body);
      } else {
        void sendHttpEvent('subtitle:set', body);
      }
    },
    [transportMode, sendHttpEvent]
  );

  const handleClearSubtitle = useCallback(() => {
    setSubtitleError(null);
    if (transportMode === 'websocket') {
      socketRef.current?.emit('subtitle:clear');
    } else {
      void sendHttpEvent('subtitle:clear', {});
    }
  }, [transportMode, sendHttpEvent]);

  return (
    <div className="min-h-dvh lg:h-screen flex flex-col bg-[#0B0D11] text-slate-100 lg:overflow-hidden">
      <RoomHeader
        roomId={roomId}
        connectionStatus={connectionStatus}
        participantCount={participants.length}
        onSwitchRoom={handleSwitchRoom}
      />

      <main className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Left Theater & Shared Controls Column */}
        <div className="flex flex-col min-w-0 lg:flex-1 lg:overflow-y-auto">
          <AddVideoBar
            subtitle={subtitle}
            subtitleError={subtitleError}
            isSubtitlePanelOpen={isSubtitlePanelOpen}
            onToggleSubtitlePanel={() => setIsSubtitlePanelOpen((prev) => !prev)}
            onAddVideo={handleAddVideo}
            onLinkSubtitle={handleLinkSubtitle}
            onUploadSubtitle={handleUploadSubtitle}
            onClearSubtitle={handleClearSubtitle}
            onClearSubtitleError={() => setSubtitleError(null)}
          />

          <div className="bg-black flex items-center justify-center lg:flex-1">
            <VideoPlayer
              playback={playback}
              subtitle={subtitle}
              captionsEnabled={captionsEnabled}
              clockOffsetMs={clockOffsetMs}
              syncNotice={syncNotice}
              onEmitPlayback={handleEmitPlayback}
              onStatusChange={handleStatusChange}
              onTimeUpdate={setCurrentVideoTime}
              onToggleCaptions={() => setCaptionsEnabled((prev) => !prev)}
              onOpenSubtitles={() => setIsSubtitlePanelOpen(true)}
              seekRequestRef={seekRequestRef}
              onQuickLoadSample={handleQuickLoadSample}
            />
          </div>

          <div className="hidden lg:block">
            <QueueStrip
              queue={queue}
              currentVideoId={playback.currentVideoId}
              onSelectVideo={handleSelectVideo}
              onRemoveVideo={handleRemoveVideo}
            />
          </div>
        </div>

        {/* Mobile Segmented Switcher between Live Chat and Shared Playlist */}
        <div
          role="tablist"
          aria-label="Mobile workspace view"
          className="lg:hidden grid grid-cols-2 border-y border-white/[0.08] bg-[#0E1117] shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'chat'}
            onClick={() => setMobileTab('chat')}
            className={`min-h-[44px] text-xs font-semibold transition-colors border-b-2 ${
              mobileTab === 'chat'
                ? 'border-[#E59A38] text-white bg-white/[0.03]'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Chat ({messages.filter((m) => m.type === 'chat').length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'queue'}
            onClick={() => setMobileTab('queue')}
            className={`min-h-[44px] text-xs font-semibold transition-colors border-b-2 ${
              mobileTab === 'queue'
                ? 'border-[#E59A38] text-white bg-white/[0.03]'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Playlist ({queue.length})
          </button>
        </div>

        {/* Mobile Queue View */}
        {mobileTab === 'queue' && (
          <div className="lg:hidden flex-1 bg-[#0E1117]">
            <QueueStrip
              queue={queue}
              currentVideoId={playback.currentVideoId}
              onSelectVideo={(id) => {
                handleSelectVideo(id);
                setMobileTab('chat');
              }}
              onRemoveVideo={handleRemoveVideo}
            />
          </div>
        )}

        {/* Right Live Chat & Watchers Sidebar (Always visible on desktop, active tab on mobile) */}
        <div
          className={`${
            mobileTab === 'chat' ? 'flex' : 'hidden'
          } lg:flex flex-1 lg:flex-none flex-col min-h-0`}
        >
          <ChatSidebar
            roomId={roomId}
            participants={participants}
            currentParticipantId={participantId}
            messages={messages}
            typingUsers={typingUsers}
            currentVideoTime={currentVideoTime}
            hasActiveVideo={Boolean(playback.currentUrl)}
            onRename={handleRename}
            onSendMessage={handleSendMessage}
            onTypingChange={handleTypingChange}
            onSeekToTimestamp={handleSeekToTimestamp}
          />
        </div>
      </main>
    </div>
  );
}
