import type { VideoFormat } from './types';

export interface SampleVideo {
  title: string;
  url: string;
  format: VideoFormat;
  durationLabel: string;
}

export const SAMPLE_VIDEOS: SampleVideo[] = [
  {
    title: 'Big Buck Bunny (MP4)',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
    format: 'mp4',
    durationLabel: '09:56',
  },
  {
    title: 'Mux Adaptive Test Stream (HLS)',
    url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    format: 'hls',
    durationLabel: '10:34',
  },
  {
    title: 'Elephant Dream (MP4)',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4',
    format: 'mp4',
    durationLabel: '10:53',
  },
  {
    title: 'Tears of Steel (HLS)',
    url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8',
    format: 'hls',
    durationLabel: '12:14',
  },
];

export function detectVideoFormat(rawUrl: string): VideoFormat | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const pathAndQuery = `${parsed.pathname}${parsed.search}`.toLowerCase();
    if (pathAndQuery.includes('.m3u8') || pathAndQuery.includes('format=m3u8')) {
      return 'hls';
    }
    if (
      pathAndQuery.includes('.mp4') ||
      pathAndQuery.includes('.m4v') ||
      pathAndQuery.includes('.webm') ||
      pathAndQuery.includes('.mov')
    ) {
      return 'mp4';
    }
    // Default valid http/https direct stream URLs to mp4 unless m3u8 is indicated
    return 'mp4';
  } catch {
    return null;
  }
}

export function deriveVideoTitle(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    const segments = parsed.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    if (!last) return parsed.hostname;
    const cleaned = decodeURIComponent(last)
      .replace(/\.(mp4|m3u8|webm|mov|m4v)$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    if (!cleaned || cleaned.toLowerCase() === 'playlist' || cleaned.toLowerCase() === 'master' || cleaned.toLowerCase() === 'index') {
      const parent = segments[segments.length - 2];
      if (parent) {
        return decodeURIComponent(parent).replace(/[-_]+/g, ' ');
      }
      return parsed.hostname;
    }
    return cleaned.slice(0, 64);
  } catch {
    return 'Untitled Video';
  }
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function generateRoomCode(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let partA = '';
  let partB = '';
  for (let i = 0; i < 3; i += 1) {
    partA += chars[Math.floor(Math.random() * chars.length)];
    partB += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${partA}-${partB}`;
}
