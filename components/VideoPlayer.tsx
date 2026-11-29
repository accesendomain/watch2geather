'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertCircle,
  Captions,
  CaptionsOff,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatTimecode, SAMPLE_VIDEOS, type SampleVideo } from '@/lib/samples';
import { getActiveCues, parseWebVtt } from '@/lib/vtt';
import type { PlaybackState, SubtitleTrack } from '@/lib/types';

interface VideoPlayerProps {
  playback: PlaybackState;
  subtitle: SubtitleTrack | null;
  captionsEnabled: boolean;
  clockOffsetMs: number;
  syncNotice: string | null;
  onEmitPlayback: (
    action: 'play' | 'pause' | 'seek' | 'rate',
    currentTime: number,
    playbackRate?: number
  ) => void;
  onStatusChange: (status: 'ready' | 'buffering') => void;
  onTimeUpdate: (seconds: number) => void;
  onToggleCaptions: () => void;
  onOpenSubtitles: () => void;
  seekRequestRef: React.MutableRefObject<((seconds: number) => void) | null>;
  onQuickLoadSample: (sample: SampleVideo) => void;
}

interface QualityOption {
  index: number;
  label: string;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

export default function VideoPlayer({
  playback,
  subtitle,
  captionsEnabled,
  clockOffsetMs,
  syncNotice,
  onEmitPlayback,
  onStatusChange,
  onTimeUpdate,
  onToggleCaptions,
  onOpenSubtitles,
  seekRequestRef,
  onQuickLoadSample,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);

  const isApplyingRemoteRef = useRef(false);
  const remoteGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playbackRef = useRef(playback);
  const clockOffsetRef = useRef(clockOffsetMs);
  const hideControlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isDraggingTimelineRef = useRef(false);

  useEffect(() => {
    playbackRef.current = playback;
  }, [playback]);

  useEffect(() => {
    clockOffsetRef.current = clockOffsetMs;
  }, [clockOffsetMs]);

  const [currentTime, setCurrentTime] = useState(0);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPseudoFullscreen, setIsPseudoFullscreen] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [qualityOptions, setQualityOptions] = useState<QualityOption[]>([]);
  const [selectedQuality, setSelectedQuality] = useState<number>(-1);
  const [hoverTime, setHoverTime] = useState<{ x: number; time: number } | null>(null);
  const [syncToast, setSyncToast] = useState<string | null>(null);
  const [showOverlayControls, setShowOverlayControls] = useState(true);

  const showToast = useCallback((text: string) => {
    setSyncToast(text);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setSyncToast(null), 2600);
  }, []);

  const scheduleControlsHide = useCallback(() => {
    if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
    if (!playbackRef.current.isPlaying || isDraggingTimelineRef.current) return;
    hideControlsTimerRef.current = setTimeout(() => {
      setShowOverlayControls(false);
    }, 3000);
  }, []);

  const revealControlsTemporarily = useCallback(() => {
    setShowOverlayControls(true);
    scheduleControlsHide();
  }, [scheduleControlsHide]);

  useEffect(() => {
    if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
    if (playback.isPlaying && playback.currentUrl) {
      hideControlsTimerRef.current = setTimeout(() => {
        if (!isDraggingTimelineRef.current) {
          setShowOverlayControls(false);
        }
      }, 3000);
    }
    return () => {
      if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
    };
  }, [playback.isPlaying, playback.currentUrl]);

  const getExpectedTime = useCallback((pb: PlaybackState): number => {
    if (!pb.isPlaying) return Math.max(0, pb.baseTime);
    const serverNow = Date.now() + clockOffsetRef.current;
    const elapsed = Math.max(0, (serverNow - pb.updatedAt) / 1000);
    return Math.max(0, pb.baseTime + elapsed * (pb.playbackRate || 1));
  }, []);

  const applyServerSync = useCallback(
    (pb: PlaybackState) => {
      const video = videoRef.current;
      if (!video || !pb.currentUrl) return;

      isApplyingRemoteRef.current = true;
      if (remoteGuardTimerRef.current) clearTimeout(remoteGuardTimerRef.current);

      const rate = pb.playbackRate || 1;
      if (video.playbackRate !== rate) {
        video.playbackRate = rate;
      }

      const targetTime = getExpectedTime(pb);
      if (video.readyState >= 1) {
        const diff = Math.abs(video.currentTime - targetTime);
        if (diff > 0.35) {
          video.currentTime = targetTime;
          setCurrentTime(targetTime);
        }
      }

      if (pb.isPlaying) {
        const playPromise = video.play();
        if (playPromise !== undefined) {
          playPromise
            .then(() => {
              setAutoplayBlocked(false);
            })
            .catch(() => {
              video.muted = true;
              setIsMuted(true);
              setAutoplayBlocked(true);
              video.play().catch(() => {});
            });
        }
      } else {
        video.pause();
      }

      remoteGuardTimerRef.current = setTimeout(() => {
        isApplyingRemoteRef.current = false;
      }, 220);
    },
    [getExpectedTime]
  );

  // Load media whenever currentUrl or format changes
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    setErrorMsg(null);
    setAutoplayBlocked(false);
    setQualityOptions([]);
    setSelectedQuality(-1);
    setCurrentTime(0);
    setScrubTime(null);
    setDuration(0);
    setBufferedEnd(0);

    if (!playback.currentUrl) {
      video.removeAttribute('src');
      video.load();
      return;
    }

    const sourceUrl = playback.currentUrl;
    const isHls =
      playback.format === 'hls' || sourceUrl.toLowerCase().includes('.m3u8');

    if (isHls) {
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
        });
        hlsRef.current = hls;

        hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
          const levels = data.levels.map((lvl, idx) => ({
            index: idx,
            label: lvl.height ? `${lvl.height}p` : `Stream ${idx + 1}`,
          }));
          setQualityOptions(levels);
          applyServerSync(playbackRef.current);
        });

        let recoveredOnce = false;
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredOnce) {
            recoveredOnce = true;
            hls.recoverMediaError();
            return;
          }
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !recoveredOnce) {
            recoveredOnce = true;
            hls.startLoad();
            return;
          }
          setErrorMsg(
            'Unable to play this HLS stream. Verify the .m3u8 URL is accessible and allows browser playback.'
          );
        });

        hls.loadSource(sourceUrl);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = sourceUrl;
      } else {
        setErrorMsg('HLS (.m3u8) playback is not supported in this browser.');
      }
    } else {
      video.src = sourceUrl;
      video.load();
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [playback.currentUrl, playback.format, applyServerSync]);

  // Apply incoming playback state updates
  useEffect(() => {
    if (!playback.currentUrl) return;
    applyServerSync(playback);
  }, [playback, applyServerSync]);

  // Periodic drift correction while playing
  useEffect(() => {
    if (!playback.isPlaying || !playback.currentUrl) return;
    const interval = setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.seeking || isApplyingRemoteRef.current) {
        return;
      }
      const expected = getExpectedTime(playbackRef.current);
      if (Math.abs(video.currentTime - expected) > 0.85) {
        isApplyingRemoteRef.current = true;
        video.currentTime = expected;
        setTimeout(() => {
          isApplyingRemoteRef.current = false;
        }, 180);
      }
    }, 2500);

    return () => clearInterval(interval);
  }, [playback.isPlaying, playback.currentUrl, getExpectedTime]);

  // Sync volume & mute to video element
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = volume;
    video.muted = isMuted;
  }, [volume, isMuted]);

  // Expose seek callback for chat timestamp jumps
  useEffect(() => {
    seekRequestRef.current = (seconds: number) => {
      const video = videoRef.current;
      if (!video || !playbackRef.current.currentUrl) return;
      const clamped = Math.max(0, duration > 0 ? Math.min(duration, seconds) : seconds);
      video.currentTime = clamped;
      setCurrentTime(clamped);
      onEmitPlayback('seek', clamped);
      showToast(`Jumped to ${formatTimecode(clamped)}`);
    };
  }, [duration, onEmitPlayback, seekRequestRef, showToast]);

  // Track fullscreen changes
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const handleTogglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || !playbackRef.current.currentUrl) return;
    revealControlsTemporarily();
    if (playbackRef.current.isPlaying) {
      onEmitPlayback('pause', video.currentTime);
    } else {
      onEmitPlayback('play', video.currentTime);
    }
  }, [onEmitPlayback, revealControlsTemporarily]);

  const handleVideoSurfaceInteraction = (e: React.MouseEvent<HTMLVideoElement>) => {
    const isTouchLike =
      typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
    if (isTouchLike) {
      e.stopPropagation();
      if (showOverlayControls && playbackRef.current.isPlaying) {
        setShowOverlayControls(false);
      } else {
        revealControlsTemporarily();
      }
      return;
    }
    handleTogglePlay();
  };

  const handleSeekBy = useCallback(
    (delta: number) => {
      const video = videoRef.current;
      if (!video || !playbackRef.current.currentUrl) return;
      revealControlsTemporarily();
      const maxTime = duration > 0 ? duration : Number.MAX_SAFE_INTEGER;
      const target = Math.max(0, Math.min(maxTime, video.currentTime + delta));
      video.currentTime = target;
      setCurrentTime(target);
      onEmitPlayback('seek', target);
    },
    [duration, onEmitPlayback, revealControlsTemporarily]
  );

  const handleRateChange = (rate: number) => {
    const video = videoRef.current;
    if (!video || !playbackRef.current.currentUrl) return;
    revealControlsTemporarily();
    video.playbackRate = rate;
    onEmitPlayback('rate', video.currentTime, rate);
  };

  const handleQualityChange = (levelIndex: number) => {
    revealControlsTemporarily();
    setSelectedQuality(levelIndex);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIndex;
    }
  };

  const computeTimelinePosition = (clientX: number) => {
    if (!timelineRef.current || duration <= 0) return null;
    const rect = timelineRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const ratio = rect.width > 0 ? x / rect.width : 0;
    return { x, time: ratio * duration };
  };

  const handleTimelinePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (duration <= 0 || !playback.currentUrl) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    isDraggingTimelineRef.current = true;
    revealControlsTemporarily();
    const pos = computeTimelinePosition(e.clientX);
    if (pos) {
      setScrubTime(pos.time);
      setHoverTime(pos);
    }
  };

  const handleTimelinePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pos = computeTimelinePosition(e.clientX);
    if (!pos) return;
    setHoverTime(pos);
    if (isDraggingTimelineRef.current) {
      setScrubTime(pos.time);
    }
  };

  const handleTimelinePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingTimelineRef.current) return;
    isDraggingTimelineRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const pos = computeTimelinePosition(e.clientX);
    const target = pos ? pos.time : scrubTime;
    setScrubTime(null);
    setHoverTime(null);
    if (target !== null && target !== undefined && playback.currentUrl) {
      if (videoRef.current) {
        videoRef.current.currentTime = target;
      }
      setCurrentTime(target);
      onEmitPlayback('seek', target);
    }
    scheduleControlsHide();
  };

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    const video = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;

    if (isPseudoFullscreen) {
      setIsPseudoFullscreen(false);
      return;
    }

    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      return;
    }

    if (el && typeof el.requestFullscreen === 'function') {
      el.requestFullscreen().catch(() => {
        if (video && typeof video.webkitEnterFullscreen === 'function') {
          video.webkitEnterFullscreen();
        } else {
          setIsPseudoFullscreen(true);
        }
      });
    } else if (video && typeof video.webkitEnterFullscreen === 'function') {
      video.webkitEnterFullscreen();
    } else {
      setIsPseudoFullscreen(true);
    }
  }, [isPseudoFullscreen]);

  const handleUnmuteAutoplay = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = false;
    setIsMuted(false);
    setAutoplayBlocked(false);
    if (playbackRef.current.isPlaying) {
      video.play().catch(() => {});
    }
  };

  // Keyboard shortcuts when not focused in inputs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!playbackRef.current.currentUrl) return;

      if (e.code === 'Space' || e.key === 'k') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSeekBy(-5);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSeekBy(5);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        setIsMuted((prev) => !prev);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        if (subtitle) {
          onToggleCaptions();
        } else {
          onOpenSubtitles();
        }
      } else if (e.key === 'Escape' && isPseudoFullscreen) {
        setIsPseudoFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleTogglePlay,
    handleSeekBy,
    toggleFullscreen,
    subtitle,
    onToggleCaptions,
    onOpenSubtitles,
    isPseudoFullscreen,
  ]);

  const parsedCues = useMemo(
    () => (subtitle?.content ? parseWebVtt(subtitle.content) : []),
    [subtitle]
  );

  const displayTime = scrubTime !== null ? scrubTime : currentTime;

  const activeCues = useMemo(
    () => (captionsEnabled && parsedCues.length > 0 ? getActiveCues(parsedCues, currentTime) : []),
    [captionsEnabled, parsedCues, currentTime]
  );

  const progressPct = duration > 0 ? Math.min(100, (displayTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;
  const controlsVisible =
    !playback.isPlaying || showOverlayControls || isBuffering || Boolean(errorMsg);
  const effectiveFullscreen = isFullscreen || isPseudoFullscreen;

  return (
    <div
      ref={containerRef}
      onMouseMove={revealControlsTemporarily}
      onMouseLeave={() => {
        if (playback.isPlaying && !isDraggingTimelineRef.current) {
          setShowOverlayControls(false);
        }
      }}
      className={
        isPseudoFullscreen
          ? 'fixed inset-0 z-50 bg-black flex items-center justify-center overflow-hidden select-none'
          : `relative w-full ${
              playback.currentUrl ? 'aspect-video' : 'min-h-[290px] sm:aspect-video'
            } lg:max-h-[calc(100vh-220px)] bg-black flex items-center justify-center overflow-hidden select-none group`
      }
    >
      <video
        ref={videoRef}
        playsInline
        preload="auto"
        onClick={handleVideoSurfaceInteraction}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (Number.isFinite(v.duration)) {
            setDuration(v.duration);
          }
          applyServerSync(playbackRef.current);
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d)) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          if (!isDraggingTimelineRef.current) {
            setCurrentTime(v.currentTime);
          }
          onTimeUpdate(v.currentTime);
          if (v.buffered.length > 0) {
            setBufferedEnd(v.buffered.end(v.buffered.length - 1));
          }
        }}
        onWaiting={() => {
          setIsBuffering(true);
          onStatusChange('buffering');
        }}
        onCanPlay={() => {
          setIsBuffering(false);
          onStatusChange('ready');
        }}
        onPlaying={() => {
          setIsBuffering(false);
          onStatusChange('ready');
        }}
        onEnded={() => {
          if (playbackRef.current.isPlaying) {
            onEmitPlayback('pause', duration || currentTime);
          }
        }}
        onError={() => {
          if (playbackRef.current.currentUrl && playbackRef.current.format !== 'hls') {
            setErrorMsg(
              'Unable to load this video file. Check that the direct .mp4 URL is valid and permits cross-origin playback.'
            );
          }
        }}
        className={`w-full h-full object-contain ${playback.currentUrl ? 'cursor-pointer' : 'hidden'}`}
      />

      {/* Empty Stage when no video has been loaded */}
      {!playback.currentUrl && (
        <div className="relative sm:absolute sm:inset-0 bg-[#0A0C10] flex flex-col items-center justify-center px-4 py-6 sm:p-6 text-center w-full">
          <div className="max-w-lg w-full">
            <p className="text-xs font-mono-code text-[#E59A38] mb-1.5 sm:mb-2">
              Screening Stage Ready
            </p>
            <h1 className="font-display text-xl sm:text-3xl font-semibold text-white tracking-tight text-balance mb-2 sm:mb-3">
              Watch MP4 or HLS streams together
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed mb-4 sm:mb-6">
              Paste a direct <span className="font-mono-code text-slate-200">.mp4</span> link or
              adaptive <span className="font-mono-code text-slate-200">.m3u8</span> stream above, or
              start one of these open streams.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
              {SAMPLE_VIDEOS.slice(0, 2).map((sample) => (
                <button
                  key={sample.url}
                  type="button"
                  onClick={() => onQuickLoadSample(sample)}
                  className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.1] bg-[#12151C] hover:border-[#E59A38]/60 hover:bg-[#171B24] px-3.5 py-3 min-h-[48px] transition-colors text-left"
                >
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-medium text-white truncate">
                      {sample.title}
                    </p>
                    <p className="text-[11px] sm:text-xs font-mono-code text-slate-400 mt-0.5">
                      {sample.format.toUpperCase()} · {sample.durationLabel}
                    </p>
                  </div>
                  <Play className="w-4 h-4 text-[#E59A38] shrink-0 fill-current" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Error state overlay */}
      {errorMsg && playback.currentUrl && (
        <div className="absolute inset-0 bg-black/85 flex items-center justify-center p-4 sm:p-6 text-center z-30">
          <div className="max-w-md space-y-2.5">
            <AlertCircle className="w-7 h-7 sm:w-8 sm:h-8 text-rose-400 mx-auto" aria-hidden="true" />
            <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">{errorMsg}</p>
            <p className="text-[11px] sm:text-xs font-mono-code text-slate-400 break-all line-clamp-2">
              {playback.currentUrl}
            </p>
          </div>
        </div>
      )}

      {/* Autoplay muted prompt */}
      {autoplayBlocked && playback.currentUrl && !errorMsg && (
        <button
          type="button"
          onClick={handleUnmuteAutoplay}
          className="absolute top-3 sm:top-4 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-md bg-[#E59A38] text-[#0B0D11] text-xs font-semibold shadow-lg hover:bg-[#EEAA4D] transition-colors whitespace-nowrap"
        >
          <Volume2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Muted — Tap for audio</span>
        </button>
      )}

      {/* Transient sync toast */}
      {(syncToast || syncNotice) && playback.currentUrl && (
        <div className="pointer-events-none absolute top-3 right-3 sm:top-4 sm:right-4 z-30 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-md bg-black/80 border border-white/[0.12] text-[11px] sm:text-xs text-slate-100 backdrop-blur-xs max-w-[75%] truncate">
          {syncToast || syncNotice}
        </div>
      )}

      {/* Synchronized WebVTT Captions Overlay */}
      {playback.currentUrl && activeCues.length > 0 && !errorMsg && (
        <div
          aria-live="polite"
          className={`pointer-events-none absolute inset-x-3 sm:inset-x-6 z-20 flex flex-col items-center gap-1 text-center transition-[bottom] duration-200 ${
            controlsVisible ? 'bottom-16 sm:bottom-24' : 'bottom-3 sm:bottom-6'
          }`}
        >
          {activeCues.map((cue) => (
            <p
              key={cue.id}
              className="max-w-2xl px-2.5 py-1 sm:px-3.5 sm:py-1.5 rounded bg-black/80 text-white text-xs sm:text-base md:text-lg font-medium leading-snug shadow-lg whitespace-pre-line"
            >
              {cue.text}
            </p>
          ))}
        </div>
      )}

      {/* Buffering indicator */}
      {isBuffering && playback.currentUrl && !errorMsg && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-20">
          <div className="px-3.5 py-2 rounded-md bg-black/80 border border-white/[0.12] text-xs font-mono-code text-slate-200">
            Buffering stream...
          </div>
        </div>
      )}

      {/* Mobile Center Touch Transport Overlay */}
      {playback.currentUrl && !errorMsg && !isBuffering && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`sm:hidden absolute inset-0 z-20 flex items-center justify-center gap-6 pointer-events-none transition-opacity duration-200 ${
            controlsVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <button
            type="button"
            onClick={() => handleSeekBy(-10)}
            disabled={!controlsVisible}
            className={`w-12 h-12 rounded-full bg-black/65 border border-white/15 text-white flex items-center justify-center backdrop-blur-xs active:scale-95 transition-transform ${
              controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
            aria-label="Rewind 10 seconds"
          >
            <RotateCcw className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={handleTogglePlay}
            disabled={!controlsVisible}
            className={`w-14 h-14 rounded-full bg-[#E59A38] text-[#0B0D11] flex items-center justify-center shadow-lg active:scale-95 transition-transform ${
              controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
            aria-label={playback.isPlaying ? 'Pause for both' : 'Play for both'}
          >
            {playback.isPlaying ? (
              <Pause className="w-6 h-6 fill-current" />
            ) : (
              <Play className="w-6 h-6 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => handleSeekBy(10)}
            disabled={!controlsVisible}
            className={`w-12 h-12 rounded-full bg-black/65 border border-white/15 text-white flex items-center justify-center backdrop-blur-xs active:scale-95 transition-transform ${
              controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
            aria-label="Forward 10 seconds"
          >
            <RotateCw className="w-5 h-5" />
          </button>
        </div>
      )}

      {/* Top Scrim Title Bar (Visible with controls) */}
      {playback.currentUrl && (
        <div
          className={`pointer-events-none absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/80 via-black/40 to-transparent px-3 sm:px-4 pt-2.5 pb-6 flex items-center justify-between gap-3 text-xs transition-opacity duration-200 ${
            controlsVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-medium text-white truncate">
              {playback.title || 'Shared Video'}
            </span>
            <span className="text-slate-400" aria-hidden="true">
              ·
            </span>
            <span className="font-mono-code text-slate-300 uppercase shrink-0">
              {playback.format}
            </span>
          </div>
          {playback.lastActorName && (
            <span className="hidden md:inline text-slate-300 truncate shrink-0">
              Last control by {playback.lastActorName}
            </span>
          )}
        </div>
      )}

      {/* Custom Cinema Transport Bar */}
      {playback.currentUrl && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/75 to-transparent pt-8 pb-2 sm:pb-3 px-2.5 sm:px-4 transition-opacity duration-200 ${
            controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Touch + Mouse Scrubbable Timeline */}
          <div
            ref={timelineRef}
            onPointerDown={handleTimelinePointerDown}
            onPointerMove={handleTimelinePointerMove}
            onPointerUp={handleTimelinePointerUp}
            onPointerCancel={handleTimelinePointerUp}
            onMouseLeave={() => {
              if (!isDraggingTimelineRef.current) setHoverTime(null);
            }}
            role="slider"
            aria-label="Seek video timeline"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(displayTime)}
            tabIndex={0}
            className="relative h-7 sm:h-6 flex items-center cursor-pointer group/bar touch-none"
          >
            <div className="w-full h-1.5 group-hover/bar:h-2 transition-all rounded-full bg-white/25 overflow-hidden relative">
              <div
                className="absolute inset-y-0 left-0 bg-white/30"
                style={{ width: `${bufferedPct}%` }}
              />
              <div
                className="absolute inset-y-0 left-0 bg-[#E59A38]"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            {hoverTime && (
              <div
                className="pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded bg-black/90 border border-white/15 font-mono-code text-[11px] text-white"
                style={{ left: `${hoverTime.x}px` }}
              >
                {formatTimecode(hoverTime.time)}
              </div>
            )}
          </div>

          {/* Transport Controls Row */}
          <div className="flex items-center justify-between gap-1 sm:gap-3">
            <div className="flex items-center gap-0.5 sm:gap-1.5 min-w-0">
              <button
                type="button"
                onClick={handleTogglePlay}
                className="hidden sm:flex p-2 text-white hover:text-[#E59A38] transition-colors rounded-md hover:bg-white/10 min-h-[40px] min-w-[40px] items-center justify-center"
                aria-label={playback.isPlaying ? 'Pause for both' : 'Play for both'}
              >
                {playback.isPlaying ? (
                  <Pause className="w-5 h-5 fill-current" />
                ) : (
                  <Play className="w-5 h-5 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={() => handleSeekBy(-10)}
                className="hidden sm:flex p-2 text-slate-300 hover:text-white transition-colors rounded-md hover:bg-white/10 min-h-[40px] min-w-[40px] items-center justify-center"
                aria-label="Rewind 10 seconds"
                title="Rewind 10s"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => handleSeekBy(10)}
                className="hidden sm:flex p-2 text-slate-300 hover:text-white transition-colors rounded-md hover:bg-white/10 min-h-[40px] min-w-[40px] items-center justify-center"
                aria-label="Forward 10 seconds"
                title="Forward 10s"
              >
                <RotateCw className="w-4 h-4" />
              </button>

              <span className="font-mono-code text-[11px] sm:text-xs text-slate-200 px-1 sm:ml-1 whitespace-nowrap">
                {formatTimecode(displayTime)} / {formatTimecode(duration)}
              </span>
            </div>

            <div className="flex items-center gap-0.5 sm:gap-2 shrink-0">
              {/* Local Volume */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    revealControlsTemporarily();
                    setIsMuted((prev) => !prev);
                  }}
                  className="p-2 text-slate-200 hover:text-white rounded-md hover:bg-white/10 transition-colors min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center"
                  aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => {
                    const next = parseFloat(e.target.value);
                    setVolume(next);
                    if (next > 0 && isMuted) setIsMuted(false);
                  }}
                  aria-label="Volume"
                  className="hidden sm:block w-16 accent-[#E59A38] cursor-pointer"
                />
              </div>

              {/* Synced Playback Speed */}
              <select
                value={playback.playbackRate || 1}
                onChange={(e) => handleRateChange(parseFloat(e.target.value))}
                aria-label="Synced playback speed"
                className="bg-white/10 hover:bg-white/15 text-slate-100 text-[11px] sm:text-xs font-mono-code rounded px-1.5 sm:px-2 py-1.5 border border-white/10 focus:outline-none focus:border-[#E59A38] cursor-pointer min-h-[38px] sm:min-h-[36px]"
              >
                {SPEED_OPTIONS.map((rate) => (
                  <option key={rate} value={rate} className="bg-[#131720] text-white">
                    {rate}x
                  </option>
                ))}
              </select>

              {/* Adaptive HLS Quality Selector */}
              {qualityOptions.length > 1 && (
                <select
                  value={selectedQuality}
                  onChange={(e) => handleQualityChange(parseInt(e.target.value, 10))}
                  aria-label="HLS stream quality"
                  className="bg-white/10 hover:bg-white/15 text-slate-100 text-[11px] sm:text-xs font-mono-code rounded px-1.5 sm:px-2 py-1.5 border border-white/10 focus:outline-none focus:border-[#E59A38] cursor-pointer min-h-[38px] sm:min-h-[36px] max-w-[74px]"
                >
                  <option value={-1} className="bg-[#131720] text-white">
                    Auto
                  </option>
                  {qualityOptions.map((opt) => (
                    <option key={opt.index} value={opt.index} className="bg-[#131720] text-white">
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => {
                  revealControlsTemporarily();
                  if (subtitle) {
                    onToggleCaptions();
                  } else {
                    onOpenSubtitles();
                  }
                }}
                className={`p-2 rounded-md hover:bg-white/10 transition-colors min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center ${
                  subtitle && captionsEnabled
                    ? 'text-[#E59A38]'
                    : 'text-slate-200 hover:text-white'
                }`}
                aria-label={
                  subtitle
                    ? captionsEnabled
                      ? 'Hide captions (C)'
                      : 'Show captions (C)'
                    : 'Add .vtt subtitles'
                }
                title={
                  subtitle
                    ? `${subtitle.label} (${captionsEnabled ? 'On' : 'Off'})`
                    : 'Upload or link .vtt subtitles'
                }
              >
                {subtitle && !captionsEnabled ? (
                  <CaptionsOff className="w-4 h-4" />
                ) : (
                  <Captions className="w-4 h-4" />
                )}
              </button>

              <button
                type="button"
                onClick={toggleFullscreen}
                className="p-2 text-slate-200 hover:text-white rounded-md hover:bg-white/10 transition-colors min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center"
                aria-label={effectiveFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              >
                {effectiveFullscreen ? (
                  <Minimize className="w-4 h-4" />
                ) : (
                  <Maximize className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
