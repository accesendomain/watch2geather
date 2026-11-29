'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Clock, ExternalLink, Pencil, Send, Users } from 'lucide-react';
import { formatTimecode } from '@/lib/samples';
import type { ChatMessage, Participant, TypingPayload } from '@/lib/types';

interface ChatSidebarProps {
  roomId: string;
  participants: Participant[];
  currentParticipantId: string;
  messages: ChatMessage[];
  typingUsers: TypingPayload[];
  currentVideoTime: number;
  hasActiveVideo: boolean;
  onRename: (nextName: string) => void;
  onSendMessage: (text: string, videoTimestamp?: number) => void;
  onTypingChange: (isTyping: boolean) => void;
  onSeekToTimestamp: (seconds: number) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || 'VW';
}

function formatClockTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function ChatSidebar({
  roomId,
  participants,
  currentParticipantId,
  messages,
  typingUsers,
  currentVideoTime,
  hasActiveVideo,
  onRename,
  onSendMessage,
  onTypingChange,
  onSeekToTimestamp,
}: ChatSidebarProps) {
  const [draft, setDraft] = useState('');
  const [attachTimestamp, setAttachTimestamp] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameInput, setNameInput] = useState('');

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, typingUsers.length]);

  const handleDraftChange = (value: string) => {
    setDraft(value);
    onTypingChange(value.trim().length > 0);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    if (value.trim().length > 0) {
      typingTimeoutRef.current = setTimeout(() => {
        onTypingChange(false);
      }, 2200);
    }
  };

  const handleSubmitMessage = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned) return;
    onSendMessage(
      cleaned,
      attachTimestamp && hasActiveVideo ? Math.floor(currentVideoTime) : undefined
    );
    setDraft('');
    setAttachTimestamp(false);
    onTypingChange(false);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
  };

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameInput.trim();
    if (trimmed) {
      onRename(trimmed);
    }
    setIsEditingName(false);
  };

  const activeTypers = typingUsers.filter(
    (t) => t.isTyping && t.participantId !== currentParticipantId
  );

  return (
    <aside
      aria-label="Watchers and live chat"
      className="w-full lg:w-[360px] xl:w-[390px] shrink-0 lg:border-l border-white/[0.08] bg-[#10131A] flex flex-col flex-1 min-h-[340px] lg:min-h-0 lg:h-full"
    >
      {/* Watchers Presence Section */}
      <div className="px-3 py-2.5 sm:p-4 border-b border-white/[0.08] shrink-0">
        <div className="flex items-center justify-between gap-2 mb-2 sm:mb-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-400" aria-hidden="true" />
            <h2 className="font-display text-xs sm:text-sm font-semibold text-white">Watchers</h2>
          </div>
          <span className="font-mono-code text-xs text-slate-400">
            {participants.length} online
          </span>
        </div>

        <div className="space-y-1.5 sm:space-y-2">
          {participants.map((p) => {
            const isSelf = p.id === currentParticipantId;
            return (
              <div
                key={p.socketId}
                className="flex items-center justify-between gap-2 py-0.5 sm:py-1"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div
                    className="w-6 h-6 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-[10px] sm:text-[11px] font-semibold text-[#0B0D11] shrink-0"
                    style={{ backgroundColor: p.color }}
                  >
                    {getInitials(p.name)}
                  </div>

                  {isSelf && isEditingName ? (
                    <form onSubmit={handleSaveName} className="flex items-center gap-1.5 flex-1 min-w-0">
                      <input
                        type="text"
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        maxLength={32}
                        className="flex-1 min-w-0 bg-[#0B0D11] border border-white/[0.16] rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-[#E59A38]"
                        autoFocus
                      />
                      <button
                        type="submit"
                        className="p-1.5 text-emerald-400 hover:text-emerald-300 min-h-[36px] min-w-[36px] flex items-center justify-center"
                        aria-label="Save name"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  ) : (
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs sm:text-sm font-medium text-slate-100 truncate">
                        {p.name}
                      </span>
                      {isSelf && (
                        <>
                          <span className="text-xs text-slate-500 shrink-0">(you)</span>
                          <button
                            type="button"
                            onClick={() => {
                              setNameInput(p.name);
                              setIsEditingName(true);
                            }}
                            className="p-1.5 text-slate-500 hover:text-slate-200 rounded transition-colors"
                            aria-label="Edit your display name"
                            title="Change display name"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                <span
                  className={`text-xs shrink-0 ${
                    p.status === 'buffering' ? 'text-amber-400' : 'text-slate-400'
                  }`}
                >
                  {p.status === 'buffering' ? 'Buffering' : 'In sync'}
                </span>
              </div>
            );
          })}

          {participants.length < 2 && (
            <div className="mt-1.5 sm:mt-2 pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 text-xs text-slate-400">
              <span>Waiting for second viewer</span>
              <a
                href={`/?room=${encodeURIComponent(roomId)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#E59A38] hover:text-[#EEAA4D] font-medium whitespace-nowrap shrink-0 py-1"
              >
                <span>Open 2nd Tab</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
          )}
        </div>
      </div>

      {/* Real-Time Chat Messages */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-3 space-y-3 min-h-[160px]">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-6">
            <p className="text-sm text-slate-400">Room chat is ready</p>
            <p className="text-xs text-slate-500 mt-1 max-w-[240px]">
              Send messages in real time or tag video timestamps to jump together.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.type === 'system') {
              return (
                <div key={msg.id} className="text-center py-0.5">
                  <span className="text-[11px] text-slate-500">
                    {msg.text} · {formatClockTime(msg.timestamp)}
                  </span>
                </div>
              );
            }

            const isSelf = msg.senderId === currentParticipantId;
            return (
              <div key={msg.id} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="text-xs font-semibold truncate"
                      style={{ color: msg.senderColor }}
                    >
                      {msg.senderName}
                    </span>
                    {isSelf && <span className="text-[11px] text-slate-500">you</span>}
                  </div>
                  <span className="font-mono-code text-[11px] text-slate-500 shrink-0">
                    {formatClockTime(msg.timestamp)}
                  </span>
                </div>

                <div className="text-sm text-slate-200 leading-relaxed break-words">
                  {msg.videoTimestamp !== undefined && (
                    <button
                      type="button"
                      onClick={() => onSeekToTimestamp(msg.videoTimestamp!)}
                      className="inline-flex items-center gap-1 mr-2 font-mono-code text-xs text-[#E59A38] hover:text-[#EEAA4D] underline underline-offset-2"
                      title="Jump both players to this moment"
                    >
                      @{formatTimecode(msg.videoTimestamp)}
                    </button>
                  )}
                  <span>{msg.text}</span>
                </div>
              </div>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Typing Indicator + Composer */}
      <div className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-white/[0.08] bg-[#0D1016] shrink-0">
        {activeTypers.length > 0 && (
          <p className="text-xs text-slate-400 mb-2 px-1">
            {activeTypers.map((t) => t.name).join(', ')}{' '}
            {activeTypers.length === 1 ? 'is' : 'are'} typing...
          </p>
        )}

        {hasActiveVideo && (
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setAttachTimestamp((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 text-xs transition-colors py-1.5 px-2 rounded min-h-[36px] ${
                attachTimestamp
                  ? 'text-[#E59A38] bg-white/[0.06]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {attachTimestamp
                  ? `Tagged at ${formatTimecode(currentVideoTime)}`
                  : `Tag @${formatTimecode(currentVideoTime)}`}
              </span>
            </button>
          </div>
        )}

        <form onSubmit={handleSubmitMessage} className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => handleDraftChange(e.target.value)}
            placeholder="Message room..."
            aria-label="Chat message"
            maxLength={1000}
            className="flex-1 min-w-0 bg-[#141821] border border-white/[0.1] rounded-md px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#E59A38] min-h-[44px]"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label="Send message"
            className="px-3.5 py-2 rounded-md bg-[#E59A38] text-[#0B0D11] hover:bg-[#EEAA4D] disabled:opacity-40 disabled:pointer-events-none transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
          </button>
        </form>
      </div>
    </aside>
  );
}
