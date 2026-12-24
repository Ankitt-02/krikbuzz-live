import { LogIn, LogOut, Radio, RefreshCw, User, WifiOff } from 'lucide-react';
import type { PublicUser } from '@krikbuzz/shared';
import type { ConnectionState } from '../hooks/useMatchRealtime';

interface MatchHeaderProps {
  connectionState: ConnectionState;
  lastSeq: number;
  user: PublicUser | null;
  onOpenAuth: () => void;
  onLogout: () => void;
}

const CONNECTION_META: Record<
  ConnectionState,
  { label: string; dotClass: string; pillClass: string }
> = {
  live: {
    label: 'LIVE',
    dotClass: 'bg-turf-400 animate-pulse',
    pillClass: 'border-turf-700/80 bg-turf-900/60 text-turf-400',
  },
  connecting: {
    label: 'CONNECTING',
    dotClass: 'bg-amber-400 animate-pulse',
    pillClass: 'border-amber-700/60 bg-amber-950/50 text-amber-300',
  },
  reconnecting: {
    label: 'RECONNECTING',
    dotClass: 'bg-amber-400 animate-spin',
    pillClass: 'border-amber-700/60 bg-amber-950/50 text-amber-300',
  },
  offline: {
    label: 'OFFLINE',
    dotClass: 'bg-red-500',
    pillClass: 'border-red-800/70 bg-red-950/50 text-red-300',
  },
};

export function MatchHeader({
  connectionState,
  lastSeq,
  user,
  onOpenAuth,
  onLogout,
}: MatchHeaderProps) {
  const status = CONNECTION_META[connectionState];

  return (
    <header className="sticky top-0 z-30 border-b border-pitch-800 bg-pitch-950/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-turf-600 text-white font-extrabold tracking-tight text-sm shadow-sm">
            KB
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-bold tracking-tight text-white sm:text-base">
              Krikbuzz <span className="text-turf-400">Live</span>
            </h1>
            <p className="hidden text-[11px] text-zinc-400 sm:block">
              Real-time Cricket Match Centre
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <div
            role="status"
            aria-live="polite"
            aria-label={`Connection status: ${status.label}, sequence ${lastSeq}`}
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tracking-wider ${status.pillClass}`}
          >
            {connectionState === 'reconnecting' ? (
              <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : connectionState === 'offline' ? (
              <WifiOff className="h-3 w-3" aria-hidden="true" />
            ) : (
              <Radio className="h-3 w-3" aria-hidden="true" />
            )}
            <span>{status.label}</span>
            {lastSeq > 0 && (
              <span className="hidden font-mono text-[10px] opacity-80 sm:inline">
                #{lastSeq}
              </span>
            )}
          </div>

          {user ? (
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-md border border-pitch-700 bg-pitch-900 px-2.5 py-1.5 text-xs">
                <User className="h-3.5 w-3.5 text-turf-400" aria-hidden="true" />
                <span className="max-w-[90px] truncate font-medium text-zinc-100 sm:max-w-[140px]">
                  {user.name}
                </span>
                {user.role === 'admin' && (
                  <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
                    Admin
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={onLogout}
                aria-label="Sign out"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-pitch-700 bg-pitch-900 text-zinc-300 transition hover:border-pitch-700 hover:bg-pitch-800 hover:text-white focus:outline-none focus:ring-2 focus:ring-turf-500"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center gap-1.5 rounded-md bg-turf-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-400"
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign in</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
