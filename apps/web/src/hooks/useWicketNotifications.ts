import { useCallback, useEffect, useState } from 'react';
import type { BallRecord, MatchScoreboard } from '@krikbuzz/shared';
import { api } from '../services/api';

const STORAGE_KEY = 'krikbuzz:wicket-notifications';

function isSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    view[i] = raw.charCodeAt(i);
  }
  return view;
}

export function useWicketNotifications(matchId = 'demo') {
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

  const registerWebPush = useCallback(async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        await api.subscribePush(matchId, existing.toJSON());
        return;
      }
      const { publicKey } = await api.getPushPublicKey(matchId);
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      await api.subscribePush(matchId, sub.toJSON());
    } catch {
      // Gracefully continue with foreground Notification API if PushManager is unavailable
    }
  }, [matchId]);

  const unregisterWebPush = useCallback(async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        await api.unsubscribePush(matchId, existing.endpoint).catch(() => {});
        await existing.unsubscribe().catch(() => {});
      }
    } catch {
      // Ignore unsubscribe errors
    }
  }, [matchId]);

  const toggle = useCallback(async () => {
    if (!supported) return;
    if (enabled) {
      setEnabled(false);
      void unregisterWebPush();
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
      void registerWebPush();
      try {
        window.localStorage.setItem(STORAGE_KEY, '1');
      } catch {
        // Ignore storage restrictions
      }
    }
  }, [enabled, registerWebPush, supported, unregisterWebPush]);

  const notifyWicket = useCallback(
    (ball: BallRecord, scoreboard: MatchScoreboard | null) => {
      if (!supported || !enabled || Notification.permission !== 'granted') return;
      const dismissed = ball.dismissed_batter ?? ball.striker_name;
      const how = ball.wicket_type ? ball.wicket_type.replace('_', ' ') : 'out';
      const active = scoreboard?.activeInnings;
      const scoreSuffix = active ? ` · ${ball.batting_team} ${active.totalRuns}/${active.wickets}` : '';
      const body = `${dismissed} ${how} off ${ball.bowler_name}${scoreSuffix}`;

      // Use shared tag so foreground notification and Web Push never duplicate
      try {
        new Notification('WICKET! — Krikbuzz Live', {
          body,
          icon: '/icon.svg',
          tag: `wicket-${ball.match_id}-${ball.seq}`,
        });
      } catch {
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
