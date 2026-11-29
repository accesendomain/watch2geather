'use client';

import { useRef, useState } from 'react';
import {
  Captions,
  ChevronDown,
  Film,
  Link2,
  ListPlus,
  Play,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  deriveVideoTitle,
  detectVideoFormat,
  SAMPLE_VIDEOS,
  type SampleVideo,
} from '@/lib/samples';
import { deriveSubtitleLabel, isValidVttContent } from '@/lib/vtt';
import type { SubtitleTrack, VideoFormat } from '@/lib/types';

interface AddVideoBarProps {
  subtitle: SubtitleTrack | null;
  subtitleError: string | null;
  isSubtitlePanelOpen: boolean;
  onToggleSubtitlePanel: () => void;
  onAddVideo: (payload: {
    url: string;
    title: string;
    format: VideoFormat;
    playImmediately: boolean;
  }) => void;
  onLinkSubtitle: (payload: { url: string; label: string }) => void;
  onUploadSubtitle: (payload: { label: string; content: string }) => void;
  onClearSubtitle: () => void;
  onClearSubtitleError: () => void;
}

export default function AddVideoBar({
  subtitle,
  subtitleError,
  isSubtitlePanelOpen,
  onToggleSubtitlePanel,
  onAddVideo,
  onLinkSubtitle,
  onUploadSubtitle,
  onClearSubtitle,
  onClearSubtitleError,
}: AddVideoBarProps) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showSamples, setShowSamples] = useState(false);

  const [vttUrl, setVttUrl] = useState('');
  const [localSubError, setLocalSubError] = useState<string | null>(null);
  const [isDraggingVtt, setIsDraggingVtt] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const detectedFormat = detectVideoFormat(url);

  const submitVideo = (playImmediately: boolean) => {
    const trimmed = url.trim();
    const format = detectVideoFormat(trimmed);
    if (!format) {
      setError('Enter a valid http:// or https:// direct .mp4 or HLS (.m3u8) URL.');
      return;
    }

    const finalTitle = title.trim() || deriveVideoTitle(trimmed);
    onAddVideo({
      url: trimmed,
      title: finalTitle,
      format,
      playImmediately,
    });

    setUrl('');
    setTitle('');
    setError(null);
    setShowSamples(false);
  };

  const handleLoadSample = (sample: SampleVideo, playImmediately: boolean) => {
    onAddVideo({
      url: sample.url,
      title: sample.title,
      format: sample.format,
      playImmediately,
    });
    setShowSamples(false);
    setError(null);
  };

  const handleVttFile = async (file: File) => {
    setLocalSubError(null);
    onClearSubtitleError();

    if (!file.name.toLowerCase().endsWith('.vtt') && file.type !== 'text/vtt') {
      setLocalSubError('Please choose a WebVTT (.vtt) subtitle file.');
      return;
    }
    if (file.size > 1_000_000) {
      setLocalSubError('Subtitle file must be 1 MB or smaller.');
      return;
    }

    const content = await file.text();
    if (!isValidVttContent(content)) {
      setLocalSubError('This file does not appear to be valid WebVTT (.vtt) content.');
      return;
    }

    onUploadSubtitle({
      label: file.name,
      content,
    });
  };

  const handleSubmitVttUrl = (e: React.FormEvent) => {
    e.preventDefault();
    setLocalSubError(null);
    onClearSubtitleError();

    const trimmed = vttUrl.trim();
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setLocalSubError('Enter a valid http:// or https:// .vtt subtitle URL.');
        return;
      }
    } catch {
      setLocalSubError('Enter a valid http:// or https:// .vtt subtitle URL.');
      return;
    }

    onLinkSubtitle({
      url: trimmed,
      label: deriveSubtitleLabel(trimmed),
    });
    setVttUrl('');
  };

  const displayedSubError = localSubError || subtitleError;

  return (
    <div className="relative border-b border-white/[0.08] bg-[#10131A] px-3 sm:px-4 py-2 sm:py-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitVideo(true);
        }}
        className="flex flex-col md:flex-row items-stretch md:items-center gap-2"
      >
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <div className="relative flex-1 min-w-0 flex items-center bg-[#0B0D11] border border-white/[0.12] rounded-md focus-within:border-[#E59A38] transition-colors">
            <Film className="w-4 h-4 text-slate-500 ml-2.5 sm:ml-3 shrink-0" aria-hidden="true" />
            <input
              type="url"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Paste .mp4 or .m3u8 URL..."
              aria-label="Video stream URL"
              className="flex-1 min-w-0 bg-transparent px-2.5 sm:px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none min-h-[44px] sm:min-h-[40px]"
            />
            {detectedFormat && (
              <span className="pr-2.5 text-[11px] font-mono-code text-[#E59A38] shrink-0 select-none">
                {detectedFormat === 'hls' ? 'HLS' : 'MP4'}
              </span>
            )}
          </div>

          <button
            type="submit"
            className="md:hidden inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-[#E59A38] text-[#0B0D11] hover:bg-[#EEAA4D] transition-colors whitespace-nowrap shrink-0 min-h-[44px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E59A38]"
          >
            <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
            <span>Play</span>
          </button>
        </div>

        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Optional title"
          aria-label="Optional video title"
          className="hidden md:block md:w-40 bg-[#0B0D11] border border-white/[0.12] rounded-md px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#E59A38] min-h-[40px]"
        />

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 overflow-x-auto">
          <button
            type="submit"
            className="hidden md:inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#E59A38] text-[#0B0D11] hover:bg-[#EEAA4D] transition-colors whitespace-nowrap shrink-0 min-h-[40px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E59A38]"
          >
            <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
            <span>Play Together</span>
          </button>

          <button
            type="button"
            onClick={() => submitVideo(false)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-white/[0.12] text-slate-200 hover:text-white hover:border-white/[0.24] transition-colors whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-[40px]"
            title="Add to shared queue without interrupting current playback"
          >
            <ListPlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Queue</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (!isSubtitlePanelOpen) setShowSamples(false);
              onToggleSubtitlePanel();
            }}
            aria-expanded={isSubtitlePanelOpen}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-[40px] ${
              subtitle || isSubtitlePanelOpen
                ? 'border-[#E59A38]/50 text-[#E59A38] bg-[#E59A38]/10'
                : 'border-white/[0.12] text-slate-300 hover:text-white hover:border-white/[0.24]'
            }`}
          >
            <Captions className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{subtitle ? 'CC Loaded' : 'Subtitles'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowSamples((prev) => !prev);
              if (isSubtitlePanelOpen) onToggleSubtitlePanel();
            }}
            aria-expanded={showSamples}
            className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium rounded-md text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-[40px]"
          >
            <span>Samples</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${showSamples ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </form>

      {error && (
        <p className="mt-2 text-xs text-rose-400" role="alert">
          {error}
        </p>
      )}

      {showSamples && (
        <div className="mt-3 pt-3 border-t border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {SAMPLE_VIDEOS.map((sample) => (
            <div
              key={sample.url}
              className="flex items-center justify-between gap-2 rounded-md border border-white/[0.08] bg-[#0B0D11] px-3 py-2"
            >
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-200 truncate">{sample.title}</p>
                <p className="text-[11px] font-mono-code text-slate-400">
                  {sample.format.toUpperCase()} · {sample.durationLabel}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleLoadSample(sample, true)}
                  className="px-2.5 py-1.5 text-xs font-medium text-[#E59A38] hover:bg-white/[0.06] rounded transition-colors whitespace-nowrap"
                >
                  Play
                </button>
                <button
                  type="button"
                  onClick={() => handleLoadSample(sample, false)}
                  className="px-2 py-1.5 text-xs text-slate-400 hover:text-white hover:bg-white/[0.06] rounded transition-colors whitespace-nowrap"
                >
                  +Queue
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {isSubtitlePanelOpen && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingVtt(true);
          }}
          onDragLeave={() => setIsDraggingVtt(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingVtt(false);
            const droppedFile = e.dataTransfer.files?.[0];
            if (droppedFile) {
              void handleVttFile(droppedFile);
            }
          }}
          className={`mt-3 pt-3 border-t border-white/[0.08] transition-colors ${
            isDraggingVtt ? 'bg-[#E59A38]/5 rounded-md' : ''
          }`}
        >
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
            <form
              onSubmit={handleSubmitVttUrl}
              className="flex-1 min-w-0 flex items-center gap-2"
            >
              <div className="flex-1 min-w-0 flex items-center bg-[#0B0D11] border border-white/[0.12] rounded-md focus-within:border-[#E59A38] transition-colors">
                <Link2 className="w-4 h-4 text-slate-500 ml-3 shrink-0" aria-hidden="true" />
                <input
                  type="url"
                  value={vttUrl}
                  onChange={(e) => {
                    setVttUrl(e.target.value);
                    if (localSubError) setLocalSubError(null);
                    if (subtitleError) onClearSubtitleError();
                  }}
                  placeholder="Link .vtt subtitle URL (https://.../captions.vtt)"
                  aria-label="Subtitle .vtt URL"
                  className="flex-1 min-w-0 bg-transparent px-3 py-2 text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none min-h-[40px]"
                />
              </div>
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-medium rounded-md border border-white/[0.14] text-slate-100 hover:border-[#E59A38] hover:text-[#E59A38] transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
              >
                Link .vtt
              </button>
            </form>

            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept=".vtt,text/vtt"
                onChange={(e) => {
                  const selected = e.target.files?.[0];
                  if (selected) {
                    void handleVttFile(selected);
                  }
                  e.target.value = '';
                }}
                className="hidden"
                aria-label="Upload .vtt subtitle file"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-white transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Upload .vtt File</span>
              </button>
            </div>
          </div>

          {subtitle && (
            <div className="mt-2.5 flex items-center justify-between gap-3 text-xs text-slate-300 bg-[#0B0D11] border border-white/[0.08] rounded-md px-3 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <Captions className="w-4 h-4 text-[#E59A38] shrink-0" aria-hidden="true" />
                <span className="font-medium text-white truncate">{subtitle.label}</span>
                <span className="text-slate-500" aria-hidden="true">
                  ·
                </span>
                <span className="text-slate-400 truncate">
                  {subtitle.sourceType === 'upload' ? 'Uploaded' : 'Linked'} by{' '}
                  {subtitle.addedByName}
                </span>
              </div>
              <button
                type="button"
                onClick={onClearSubtitle}
                className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-rose-400 transition-colors whitespace-nowrap shrink-0 py-1 px-2"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Remove</span>
              </button>
            </div>
          )}

          {displayedSubError && (
            <p className="mt-2 text-xs text-rose-400" role="alert">
              {displayedSubError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
