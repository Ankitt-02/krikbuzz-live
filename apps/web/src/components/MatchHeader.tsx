import { Bell, BellOff, LogIn, LogOut, Radio, RefreshCw, User, WifiOff } from 'lucide-react';
import type { PublicUser } from '@krikbuzz/shared';
import type { ConnectionState } from '../hooks/useMatchRealtime';

interface MatchHeaderProps {
  connectionState: ConnectionState;
  lastSeq: number;
  isDemo?: boolean;
  user: PublicUser | null;
  notificationsSupported?: boolean;
  notificationsEnabled?: boolean;
  notificationPermission?: NotificationPermission;
  onToggleNotifications?: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
}

const CONNECTION_META: Record<
  ConnectionState,
  { label: string; pillClass: string }
> = {
  live: {
    label: 'LIVE',
    pillClass: 'border-turf-700/70 bg-turf-900/70 text-turf-400',
  },
  connecting: {
    label: 'SYNC',
    pillClass: 'border-amber-700/60 bg-amber-950/60 text-amber-300',
  },
  reconnecting: {
    label: 'RETRY',
    pillClass: 'border-amber-700/60 bg-amber-950/60 text-amber-300',
  },
  offline: {
    label: 'OFFLINE',
    pillClass: 'border-red-800/70 bg-red-950/60 text-red-300',
  },
};

export function MatchHeader({
  connectionState,
  lastSeq,
  isDemo = true,
  user,
  notificationsSupported = false,
  notificationsEnabled = false,
  notificationPermission = 'default',
  onToggleNotifications,
  onOpenAuth,
  onLogout,
}: MatchHeaderProps) {
  const status = CONNECTION_META[connectionState];

  return (
    <header className="sticky top-0 z-30 border-b border-white/10 bg-pitch-950/95 backdrop-blur-md">
      <div className="mx-auto flex h-12 max-w-7xl items-center justify-between gap-2 px-3 sm:h-14 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-turf-600 text-xs font-extrabold tracking-tight text-white sm:h-8 sm:w-8 sm:text-sm">
            KB
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-sm font-bold tracking-tight text-white sm:text-base">
              Krikbuzz <span className="text-turf-400">Live</span>
            </h1>
            {isDemo && (
              <span
                title="Simulated demonstration match"
                aria-label="Demo simulated match"
                className="shrink-0 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-300"
              >
                Demo
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
          <div
            role="status"
            aria-live="polite"
            aria-label={`Connection status: ${status.label}, sequence ${lastSeq}`}
            className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-bold tracking-wider sm:gap-1.5 sm:px-2.5 sm:py-1 sm:text-[11px] ${status.pillClass}`}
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
              <span className="hidden font-mono text-[10px] font-normal text-zinc-400 sm:inline">
                #{lastSeq}
              </span>
            )}
          </div>

          {notificationsSupported && onToggleNotifications && (
            <button
              type="button"
              onClick={onToggleNotifications}
              aria-pressed={notificationsEnabled}
              aria-label={
                notificationPermission === 'denied'
                  ? 'Wicket notifications blocked in browser settings'
                  : notificationsEnabled
                    ? 'Disable wicket alerts'
                    : 'Enable wicket alerts'
              }
              title={
                notificationPermission === 'denied'
                  ? 'Wicket alerts blocked by browser permissions'
                  : notificationsEnabled
                    ? 'Wicket alerts on'
                    : 'Notify me on wickets'
              }
              className={`inline-flex h-7 w-7 items-center justify-center rounded border transition focus:outline-none focus:ring-2 focus:ring-turf-500 sm:h-8 sm:w-8 ${
                notificationsEnabled
                  ? 'border-turf-600/70 bg-turf-900/50 text-turf-300'
                  : 'border-white/10 bg-pitch-900 text-zinc-400 hover:bg-pitch-800 hover:text-white'
              }`}
            >
              {notificationsEnabled ? (
                <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}

          {user ? (
            <div className="flex items-center gap-1.5">
              <div
                title={`Signed in as ${user.name}`}
                aria-label={`Signed in as ${user.name}`}
                className="flex h-7 items-center gap-1.5 rounded border border-white/10 bg-pitch-900 px-2 text-xs sm:h-8"
              >
                <User className="h-3.5 w-3.5 text-turf-400" aria-hidden="true" />
                <span className="hidden max-w-[130px] truncate font-medium text-zinc-100 sm:inline">
                  {user.name}
                </span>
                {user.role === 'admin' && (
                  <span className="hidden rounded bg-amber-500/20 px-1 py-0.5 text-[10px] font-semibold uppercase text-amber-300 sm:inline">
                    Admin
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={onLogout}
                aria-label="Sign out"
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-white/10 bg-pitch-900 text-zinc-300 transition hover:bg-pitch-800 hover:text-white focus:outline-none focus:ring-2 focus:ring-turf-500 sm:h-8 sm:w-8"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center gap-1 rounded bg-turf-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-turf-500 focus:outline-none focus:ring-2 focus:ring-turf-400 sm:gap-1.5 sm:px-3 sm:py-1.5 sm:text-xs"
            >
              <LogIn className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
              <span>Sign in</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
