import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowDown, Loader2, MessageSquare, Send, ShieldAlert } from 'lucide-react';
import type { ChatMessageRecord, PublicUser } from '@krikbuzz/shared';
import type { ConnectionState } from '../hooks/useMatchRealtime';
import { api, ApiError } from '../services/api';

interface FanChatPanelProps {
  matchId: string;
  messages: ChatMessageRecord[];
  user: PublicUser | null;
  token: string | null;
  connectionState?: ConnectionState;
  variant?: 'sidebar' | 'mobile-full';
  compactScoreLabel?: string | null;
  onOpenAuth: () => void;
}

export function FanChatPanel({
  matchId,
  messages,
  user,
  token,
  connectionState = 'live',
  variant = 'sidebar',
  compactScoreLabel = null,
  onOpenAuth,
}: FanChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<'moderation' | 'ratelimit' | 'general' | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef<boolean>(true);
  const prevLenRef = useRef<number>(messages.length);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    nearBottomRef.current = true;
    setUnreadCount(0);
  };

  // Start scrolled to the newest conversation on mount
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [variant]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distance < 80;
    nearBottomRef.current = atBottom;
    if (atBottom && unreadCount > 0) {
      setUnreadCount(0);
    }
  };

  useEffect(() => {
    const added = messages.length - prevLenRef.current;
    prevLenRef.current = messages.length;
    if (added <= 0) return;

    if (nearBottomRef.current) {
      scrollToBottom('smooth');
    } else {
      setUnreadCount((c) => c + added);
    }
  }, [messages.length]);

  const sendMessage = async () => {
    if (!token || !user) {
      onOpenAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setErrorMsg(null);
    setErrorKind(null);
    try {
      await api.sendChat(matchId, trimmed, token);
      setText('');
      nearBottomRef.current = true;
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorKind(
          err.status === 422 ? 'moderation' : err.status === 429 ? 'ratelimit' : 'general'
        );
        setErrorMsg(err.message);
      } else {
        setErrorKind('general');
        setErrorMsg('Unable to send message. Please try again.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };

  const statusDotClass =
    connectionState === 'live'
      ? 'bg-turf-400'
      : connectionState === 'reconnecting' || connectionState === 'connecting'
        ? 'bg-amber-400'
        : 'bg-red-500';

  const containerClass =
    variant === 'mobile-full'
      ? 'fixed inset-x-0 top-[49px] bottom-[calc(3.5rem+1px+env(safe-area-inset-bottom))] flex flex-col overflow-hidden bg-pitch-950 sm:top-[57px]'
      : 'relative flex min-h-0 flex-1 flex-col overflow-hidden bg-pitch-900/40';

  return (
    <section aria-label="Live fan chat" className={containerClass}>
      {/* Chat Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-pitch-900/90 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <MessageSquare className="h-3.5 w-3.5 shrink-0 text-turf-400" aria-hidden="true" />
          <h2 className="truncate text-[11px] font-bold uppercase tracking-wider text-zinc-100">
            Fan Chat
          </h2>
          <span
            role="status"
            aria-label={`Chat connection: ${connectionState}`}
            className="inline-flex shrink-0 items-center gap-1 rounded bg-white/[0.05] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-zinc-300"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} aria-hidden="true" />
            {connectionState === 'live' ? 'Live' : connectionState}
          </span>
        </div>

        <span className="shrink-0 text-[10px] text-zinc-400 tabular-nums">
          {compactScoreLabel ? (
            <span className="font-mono font-semibold text-turf-400">{compactScoreLabel}</span>
          ) : (
            'Moderated · 5/10s'
          )}
        </span>
      </div>

      {/* Subtle policy strip on full mobile chat view */}
      {variant === 'mobile-full' && (
        <div className="shrink-0 border-b border-white/5 bg-pitch-900/40 px-3 py-1 text-[10px] text-zinc-400">
          Moderated match discussion · Max 5 messages per 10 seconds
        </div>
      )}

      {/* Independently Scrollable Message Region */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3 py-2"
        role="log"
        aria-live="polite"
        aria-label="Live fan chat messages"
      >
        {messages.length === 0 ? (
          <div className="flex h-full min-h-[120px] flex-col items-center justify-center px-4 text-center">
            <MessageSquare className="mb-2 h-5 w-5 text-zinc-600" aria-hidden="true" />
            <p className="text-xs font-medium text-zinc-400">Quiet stands right now</p>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              React to the next delivery and start the discussion.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = user?.id === msg.user_id;
            return (
              <div
                key={msg.id}
                className={`border-b border-white/[0.05] pb-1.5 last:border-b-0 text-xs leading-snug ${
                  isMine ? 'border-l-2 border-l-turf-500/70 bg-turf-900/15 pl-2 pr-1 pt-1' : ''
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`truncate font-semibold ${isMine ? 'text-turf-400' : 'text-zinc-100'}`}>
                    {msg.user_name}
                    {isMine && <span className="ml-1 text-[10px] font-normal text-turf-500/90">(you)</span>}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-zinc-500 tabular-nums">
                    {new Date(msg.created_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-zinc-300">{msg.text}</p>
              </div>
            );
          })
        )}
      </div>

      {/* New-Message Jump Pill (only when scrolled up) */}
      {unreadCount > 0 && (
        <button
          type="button"
          onClick={() => scrollToBottom('smooth')}
          className="absolute bottom-14 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1 rounded-full border border-turf-500/60 bg-pitch-950/95 px-2.5 py-1 text-[11px] font-semibold text-turf-300 shadow-lg hover:bg-pitch-850 focus:outline-none focus:ring-2 focus:ring-turf-400"
        >
          <ArrowDown className="h-3 w-3" aria-hidden="true" />
          <span>
            {unreadCount} new message{unreadCount === 1 ? '' : 's'}
          </span>
        </button>
      )}

      {/* Moderation / Rate-Limit / Error Feedback */}
      {errorMsg && (
        <div
          role="alert"
          className={`mx-2.5 mb-2 flex shrink-0 items-start gap-2 border-l-2 px-2 py-1.5 text-[11px] ${
            errorKind === 'moderation'
              ? 'border-l-red-500 bg-red-950/60 text-red-200'
              : 'border-l-amber-400 bg-amber-950/60 text-amber-200'
          }`}
        >
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Pinned Composer */}
      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-white/10 bg-pitch-950/95 p-2.5"
      >
        {user ? (
          <div className="flex items-end gap-2">
            <label htmlFor={`chat-input-${variant}`} className="sr-only">
              Send a chat message
            </label>
            <textarea
              id={`chat-input-${variant}`}
              rows={1}
              maxLength={500}
              enterKeyHint="send"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Join the match discussion… (Enter to send)"
              className="max-h-24 flex-1 resize-none rounded border border-white/15 bg-pitch-900 px-2.5 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-turf-500 focus:outline-none focus:ring-1 focus:ring-turf-500"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              aria-label={sending ? 'Sending message' : 'Send message'}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded bg-turf-600 text-white transition hover:bg-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-400 disabled:cursor-not-allowed disabled:bg-pitch-800 disabled:text-zinc-500"
            >
              {sending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="w-full rounded border border-turf-700/60 bg-turf-900/30 px-3 py-2 text-xs font-semibold text-turf-300 transition hover:bg-turf-900/50 focus:outline-none focus:ring-2 focus:ring-turf-400"
          >
            Sign in to join fan chat
          </button>
        )}
      </form>
    </section>
  );
}
