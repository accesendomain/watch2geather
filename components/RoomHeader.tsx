'use client';

import { useState } from 'react';
import { Check, Copy, Link2, Radio, RefreshCw, X } from 'lucide-react';
import { generateRoomCode } from '@/lib/samples';

interface RoomHeaderProps {
  roomId: string;
  connectionStatus: 'connected' | 'connecting' | 'disconnected';
  participantCount: number;
  onSwitchRoom: (nextRoomId: string) => void;
}

export default function RoomHeader({
  roomId,
  connectionStatus,
  participantCount,
  onSwitchRoom,
}: RoomHeaderProps) {
  const [copied, setCopied] = useState(false);
  const [isRoomModalOpen, setIsRoomModalOpen] = useState(false);
  const [roomInput, setRoomInput] = useState('');

  const getInviteUrl = () => {
    if (typeof window === 'undefined') return '';
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomId);
    return url.toString();
  };

  const handleCopyInvite = async () => {
    const url = getInviteUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleSubmitRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomInput
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, '');
    if (!cleaned) return;
    onSwitchRoom(cleaned);
    setRoomInput('');
    setIsRoomModalOpen(false);
  };

  const handleCreateFreshRoom = () => {
    const nextCode = generateRoomCode();
    onSwitchRoom(nextCode);
    setRoomInput('');
    setIsRoomModalOpen(false);
  };

  return (
    <>
      <header className="h-12 sm:h-14 shrink-0 border-b border-white/[0.08] bg-[#0E1117] px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            FrameTwo
          </span>
          <span className="text-slate-600 select-none" aria-hidden="true">
            /
          </span>
          <button
            type="button"
            onClick={() => setIsRoomModalOpen(true)}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm text-slate-300 hover:text-white transition-colors min-h-[44px] sm:min-h-[36px] px-2 -mx-1 rounded-md hover:bg-white/[0.04] focus-visible:outline-2 focus-visible:outline-[#E59A38] whitespace-nowrap min-w-0"
            title="Switch or join another room"
          >
            <span className="hidden sm:inline text-slate-400">Room</span>
            <span className="font-mono-code text-slate-100 font-medium truncate max-w-[100px] sm:max-w-none">
              {roomId}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2 sm:gap-4 shrink-0">
          <div className="flex items-center gap-1.5 text-xs whitespace-nowrap shrink-0">
            <Radio
              className={`w-3.5 h-3.5 ${
                connectionStatus === 'connected'
                  ? 'text-emerald-400'
                  : connectionStatus === 'connecting'
                    ? 'text-amber-400'
                    : 'text-rose-400'
              }`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline text-slate-300">
              {connectionStatus === 'connected'
                ? `Synced · ${participantCount} ${participantCount === 1 ? 'viewer' : 'viewers'}`
                : connectionStatus === 'connecting'
                  ? 'Connecting'
                  : 'Reconnecting'}
            </span>
            <span className="sm:hidden font-mono-code text-[11px] text-slate-300">
              {participantCount}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setIsRoomModalOpen(true)}
            className="hidden sm:inline-flex items-center text-xs font-medium text-slate-300 hover:text-white transition-colors px-3 py-2 rounded-md border border-white/[0.1] hover:border-white/[0.2] whitespace-nowrap shrink-0 min-h-[40px]"
          >
            Join Room
          </button>

          <button
            type="button"
            onClick={handleCopyInvite}
            className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold rounded-md bg-[#E59A38] text-[#0B0D11] hover:bg-[#EEAA4D] transition-colors whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-[40px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E59A38]"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="sm:hidden">Copied</span>
                <span className="hidden sm:inline">Link Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="sm:hidden">Invite</span>
                <span className="hidden sm:inline">Invite Partner</span>
              </>
            )}
          </button>
        </div>
      </header>

      {isRoomModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="room-modal-title"
        >
          <div className="w-full max-w-md rounded-xl bg-[#131720] border border-white/[0.1] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h2 id="room-modal-title" className="font-display text-base font-semibold text-white">
                Switch or Join Screening Room
              </h2>
              <button
                type="button"
                onClick={() => setIsRoomModalOpen(false)}
                className="p-2 text-slate-400 hover:text-white rounded-md hover:bg-white/[0.06] transition-colors"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-slate-400 mb-5 leading-relaxed">
              Enter a shared room code to watch with someone else, or generate a fresh private
              room link.
            </p>

            <form onSubmit={handleSubmitRoom} className="space-y-4">
              <div>
                <label htmlFor="room-code-input" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Room Code
                </label>
                <div className="flex gap-2">
                  <input
                    id="room-code-input"
                    type="text"
                    value={roomInput}
                    onChange={(e) => setRoomInput(e.target.value)}
                    placeholder={`e.g. ${roomId}`}
                    className="flex-1 min-w-0 bg-[#0B0D11] border border-white/[0.12] rounded-md px-3 py-2 text-sm font-mono-code text-white placeholder:text-slate-500 focus:outline-none focus:border-[#E59A38] min-h-[40px]"
                    autoFocus
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 bg-[#E59A38] text-[#0B0D11] text-sm font-semibold rounded-md hover:bg-[#EEAA4D] transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
                  >
                    Enter Room
                  </button>
                </div>
              </div>
            </form>

            <div className="mt-5 pt-4 border-t border-white/[0.08] flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleCreateFreshRoom}
                className="inline-flex items-center gap-2 text-xs font-medium text-slate-300 hover:text-white transition-colors py-2"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Create New Room</span>
              </button>

              <a
                href={getInviteUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E59A38] hover:text-[#EEAA4D] transition-colors py-2"
              >
                <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Open Room in New Tab</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
