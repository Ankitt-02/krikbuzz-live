import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import type { ChatMessageRecord, PublicUser } from '@krikbuzz/shared';
import { api, ApiError } from '../services/api';

interface FanChatPanelProps {
  matchId: string;
  messages: ChatMessageRecord[];
  user: PublicUser | null;
  token: string | null;
  onOpenAuth: () => void;
}

export function FanChatPanel({
  matchId,
  messages,
  user,
  token,
  onOpenAuth,
}: FanChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isModerationBlock, setIsModerationBlock] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !user) {
      onOpenAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setErrorMsg(null);
    setIsModerationBlock(false);
    try {
      await api.sendChat(matchId, trimmed, token);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        setIsModerationBlock(err.status === 422);
        setErrorMsg(err.message);
      } else {
        setErrorMsg('Unable to send message. Please try again.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-[420px] flex-col rounded-lg border border-pitch-800 bg-pitch-900/40">
      <div className="flex items-center justify-between border-b border-pitch-800 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-turf-400" aria-hidden="true" />
          <h2 className="text-sm font-bold text-white">Fan Chat</h2>
        </div>
        <span className="text-[11px] text-zinc-500">AI-moderated · 5 msgs / 10s</span>
      </div>

      <div
        className="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5"
        role="log"
        aria-live="polite"
        aria-label="Live fan chat messages"
      >
        {messages.length === 0 ? (
          <p className="py-12 text-center text-xs text-zinc-500">
            Quiet stands right now. Say something about the match!
          </p>
        ) : (
          messages.map((msg) => {
            const isMine = user?.id === msg.user_id;
            return (
              <div key={msg.id} className="text-xs leading-relaxed">
                <span className={`font-semibold ${isMine ? 'text-turf-400' : 'text-zinc-200'}`}>
                  {msg.user_name}
                </span>
                <span className="ml-1.5 text-[10px] text-zinc-500 tabular-nums">
                  {new Date(msg.created_at).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
                <p className="text-zinc-300 break-words">{msg.text}</p>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {errorMsg && (
        <div
          role="alert"
          className={`mx-3 mb-2 flex items-start gap-2 rounded-md border px-2.5 py-2 text-[11px] ${
            isModerationBlock
              ? 'border-red-700/70 bg-red-950/60 text-red-200'
              : 'border-amber-700/60 bg-amber-950/50 text-amber-200'
          }`}
        >
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="border-t border-pitch-800 p-2.5">
        {user ? (
          <div className="flex items-center gap-2">
            <label htmlFor="chat-input" className="sr-only">
              Send a chat message
            </label>
            <input
              id="chat-input"
              type="text"
              maxLength={500}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="React to the delivery…"
              className="flex-1 rounded-md border border-pitch-700 bg-pitch-950 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-turf-500 focus:outline-none focus:ring-1 focus:ring-turf-500"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              aria-label="Send message"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-turf-600 text-white transition hover:bg-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-400 disabled:cursor-not-allowed disabled:bg-zinc-700"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="w-full rounded-md border border-pitch-700 bg-pitch-850 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-pitch-800 focus:outline-none focus:ring-2 focus:ring-turf-500"
          >
            Sign in to join fan chat
          </button>
        )}
      </form>
    </div>
  );
}
