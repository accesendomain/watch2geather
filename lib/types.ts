export type VideoFormat = 'mp4' | 'hls';

export interface Participant {
  id: string;
  socketId: string;
  name: string;
  color: string;
  joinedAt: number;
  status: 'ready' | 'buffering';
}

export interface VideoItem {
  id: string;
  url: string;
  title: string;
  format: VideoFormat;
  addedById: string;
  addedByName: string;
  addedAt: number;
}

export interface SubtitleTrack {
  id: string;
  label: string;
  sourceType: 'url' | 'upload';
  sourceUrl?: string;
  content: string;
  addedById: string;
  addedByName: string;
  addedAt: number;
}

export interface PlaybackState {
  currentVideoId: string | null;
  currentUrl: string | null;
  title: string | null;
  format: VideoFormat | null;
  isPlaying: boolean;
  baseTime: number;
  playbackRate: number;
  updatedAt: number;
  lastActorId: string | null;
  lastActorName: string | null;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderColor: string;
  text: string;
  timestamp: number;
  type: 'chat' | 'system';
  videoTimestamp?: number;
}

export interface RoomState {
  roomId: string;
  participants: Participant[];
  queue: VideoItem[];
  playback: PlaybackState;
  subtitle: SubtitleTrack | null;
  messages: ChatMessage[];
}

export interface TypingPayload {
  participantId: string;
  name: string;
  isTyping: boolean;
}
