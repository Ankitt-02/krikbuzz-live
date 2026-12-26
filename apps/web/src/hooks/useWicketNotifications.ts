import { useCallback, useEffect, useState } from 'react';
import type { BallRecord, MatchScoreboard } from '@krikbuzz/shared';

const STORAGE_KEY = 'krikbuzz:wicket-notifications';

function isSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function useWicketNotifications() {
  const supported = isSupported();
  const [enabled, setEnabled] = useState<boolean>(() => {
    if (!isSupported()) return false;
    try {
      return window.localStorage.getItem(STORAGE_KEY) === '1' && Notification.permission === 'granted';
    } catch {
      return false;
    }
  });
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    isSupported() ? Notification.permission : 'denied'
  );

  useEffect(() => {
    if (!supported) return;
    setPermission(Notification.permission);
  }, [supported]);

  const toggle = useCallback(async () => {
    if (!supported) return;
    if (enabled) {
      setEnabled(false);
      try {
        window.localStorage.setItem(STORAGE_KEY, '0');
      } catch {
        // Ignore storage restrictions
      }
      return;
    }

    let currentPermission = Notification.permission;
    if (currentPermission === 'default') {
      try {
        currentPermission = await Notification.requestPermission();
      } catch {
        return;
      }
    }
    setPermission(currentPermission);

    if (currentPermission === 'granted') {
      setEnabled(true);
      try {
        window.localStorage.setItem(STORAGE_KEY, '1');
      } catch {
        // Ignore storage restrictions
      }
    }
  }, [enabled, supported]);

  const notifyWicket = useCallback(
    (ball: BallRecord, scoreboard: MatchScoreboard | null) => {
      if (!supported || !enabled || Notification.permission !== 'granted') return;
      const dismissed = ball.dismissed_batter ?? ball.striker_name;
      const how = ball.wicket_type ? ball.wicket_type.replace('_', ' ') : 'out';
      const active = scoreboard?.activeInnings;
      const scoreSuffix = active ? ` · ${ball.batting_team} ${active.totalRuns}/${active.wickets}` : '';
      const body = `${dismissed} ${how} off ${ball.bowler_name}${scoreSuffix}`;

      try {
        new Notification('WICKET! — Krikbuzz Live', {
          body,
          icon: '/icon.svg',
          tag: `wicket-${ball.match_id}-${ball.seq}`,
        });
      } catch {
        // Some browsers require service worker showNotification on mobile
        navigator.serviceWorker?.ready
          .then((reg) =>
            reg.showNotification('WICKET! — Krikbuzz Live', {
              body,
              icon: '/icon.svg',
              tag: `wicket-${ball.match_id}-${ball.seq}`,
            })
          )
          .catch(() => {});
      }
    },
    [enabled, supported]
  );

  return {
    supported,
    enabled,
    permission,
    toggle,
    notifyWicket,
  };
}
