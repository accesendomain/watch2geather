'use client';

import { Play, Trash2 } from 'lucide-react';
import type { VideoItem } from '@/lib/types';

interface QueueStripProps {
  queue: VideoItem[];
  currentVideoId: string | null;
  onSelectVideo: (videoId: string) => void;
  onRemoveVideo: (videoId: string) => void;
}

export default function QueueStrip({
  queue,
  currentVideoId,
  onSelectVideo,
  onRemoveVideo,
}: QueueStripProps) {
  return (
    <section
      aria-label="Shared Queue"
      className="border-t border-white/[0.08] bg-[#0E1117] px-4 py-3"
    >
      <div className="flex items-center justify-between gap-4 mb-2.5">
        <div className="flex items-center gap-2 text-xs">
          <h2 className="font-display font-semibold text-slate-200">Shared Playlist</h2>
          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>
          <span className="font-mono-code text-slate-400">
            {queue.length} {queue.length === 1 ? 'item' : 'items'}
          </span>
        </div>
      </div>

      {queue.length === 0 ? (
        <p className="text-xs text-slate-500 py-2">
          No videos queued yet. Both viewers can paste a direct MP4 or HLS (.m3u8) URL above.
        </p>
      ) : (
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {queue.map((item, idx) => {
            const isActive = item.id === currentVideoId;
            return (
              <div
                key={item.id}
                className={`group flex items-center justify-between gap-3 min-w-[240px] max-w-[300px] rounded-md border px-3 py-2 transition-colors shrink-0 ${
                  isActive
                    ? 'border-[#E59A38]/50 bg-[#171A22]'
                    : 'border-white/[0.08] bg-[#12151C] hover:border-white/[0.16]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectVideo(item.id)}
                  className="flex items-center gap-2.5 min-w-0 text-left flex-1 focus-visible:outline-none"
                >
                  <span className="font-mono-code text-xs text-slate-500 shrink-0">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-100 truncate">{item.title}</p>
                    <p className="text-[11px] text-slate-400 truncate">
                      <span className={isActive ? 'text-[#E59A38] font-medium' : ''}>
                        {isActive ? 'Playing' : item.format.toUpperCase()}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span>by {item.addedByName}</span>
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  {!isActive && (
                    <button
                      type="button"
                      onClick={() => onSelectVideo(item.id)}
                      className="p-1.5 text-slate-400 hover:text-[#E59A38] rounded transition-colors"
                      aria-label={`Play ${item.title}`}
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveVideo(item.id)}
                    className="p-1.5 text-slate-500 hover:text-rose-400 rounded transition-colors"
                    aria-label={`Remove ${item.title}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
