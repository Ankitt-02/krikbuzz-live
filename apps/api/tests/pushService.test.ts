import { describe, expect, it, vi } from 'vitest';
import type { BallRecord } from '@krikbuzz/shared';
import {
  getMatchPushSubscriberCount,
  getVapidPublicKey,
  sendWicketPushNotifications,
  subscribeToMatchPush,
  unsubscribeFromMatchPush,
} from '../src/services/pushService';

function makeWicketBall(seq: number): BallRecord {
  return {
    id: `w-${seq}`,
    match_id: 'push-test',
    cycle_number: 1,
    seq,
    innings: 1,
    over_number: 3,
    ball_number: 2,
    runs: 0,
    batter_runs: 0,
    extra_runs: 0,
    extra_type: 'none',
    is_legal: true,
    is_wicket: true,
    wicket_type: 'bowled',
    dismissed_batter: 'R. Sharma',
    striker_name: 'R. Sharma',
    non_striker_name: 'I. Kishan',
    bowler_name: 'M. Siraj',
    batting_team: 'Mumbai Mavericks',
    bowling_team: 'Bengaluru Strikers',
    event_label: 'W',
    created_at: new Date().toISOString(),
  };
}

describe('Web Push wicket notifications', () => {
  it('generates VAPID key, tracks subscriptions, delivers wicket push, and prunes stale 410 endpoints', async () => {
    const pubKey = getVapidPublicKey();
    expect(pubKey.length).toBeGreaterThan(20);

    const activeSub = {
      endpoint: 'https://push.example.test/active',
      keys: { p256dh: 'p256dh-active', auth: 'auth-active' },
    };
    const staleSub = {
      endpoint: 'https://push.example.test/stale',
      keys: { p256dh: 'p256dh-stale', auth: 'auth-stale' },
    };

    subscribeToMatchPush('push-test', activeSub);
    subscribeToMatchPush('push-test', staleSub);
    expect(getMatchPushSubscriberCount('push-test')).toBe(2);

    const mockSend = vi.fn(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith('/stale')) {
        const err = new Error('Gone') as Error & { statusCode: number };
        err.statusCode = 410;
        throw err;
      }
      return { statusCode: 201 };
    });

    try {
      const result = await sendWicketPushNotifications(
        'push-test',
        makeWicketBall(99),
        'Mumbai Mavericks 42/1',
        mockSend
      );
      expect(result).toEqual({ sent: 1, pruned: 1 });
      expect(getMatchPushSubscriberCount('push-test')).toBe(1);
      expect(mockSend).toHaveBeenCalledTimes(2);
      const sentPayload = JSON.parse(String(mockSend.mock.calls[0][1]));
      expect(sentPayload.title).toContain('WICKET');
      expect(sentPayload.body).toContain('R. Sharma');
      expect(sentPayload.body).toContain('Mumbai Mavericks 42/1');

      expect(unsubscribeFromMatchPush('push-test', activeSub.endpoint)).toBe(true);
      expect(getMatchPushSubscriberCount('push-test')).toBe(0);
    } finally {
      unsubscribeFromMatchPush('push-test', activeSub.endpoint);
      unsubscribeFromMatchPush('push-test', staleSub.endpoint);
    }
  });
});
