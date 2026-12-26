import * as webpush from 'web-push';
import type { PushSubscription } from 'web-push';
import type { BallRecord } from '@krikbuzz/shared';
import { getEnv } from '../config/env';

const MAX_SUBSCRIPTIONS_PER_MATCH = 500;

let vapidInitialized = false;
let activePublicKey: string | null = null;

// In-memory store keyed by matchId -> endpoint -> subscription (works immediately
// without requiring a DB migration; capped per match to prevent unbounded growth).
const subscriptionsByMatch = new Map<string, Map<string, PushSubscription>>();

function ensureVapid(): string {
  if (vapidInitialized && activePublicKey) return activePublicKey;
  const env = getEnv();
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
    webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    activePublicKey = env.VAPID_PUBLIC_KEY;
  } else {
    const generated = webpush.generateVAPIDKeys();
    webpush.setVapidDetails(env.VAPID_SUBJECT, generated.publicKey, generated.privateKey);
    activePublicKey = generated.publicKey;
  }
  vapidInitialized = true;
  return activePublicKey;
}

export function getVapidPublicKey(): string {
  return ensureVapid();
}

export function subscribeToMatchPush(matchId: string, subscription: PushSubscription): number {
  ensureVapid();
  let room = subscriptionsByMatch.get(matchId);
  if (!room) {
    room = new Map();
    subscriptionsByMatch.set(matchId, room);
  }
  if (!room.has(subscription.endpoint) && room.size >= MAX_SUBSCRIPTIONS_PER_MATCH) {
    const oldest = room.keys().next().value;
    if (oldest !== undefined) room.delete(oldest);
  }
  room.set(subscription.endpoint, subscription);
  return room.size;
}

export function unsubscribeFromMatchPush(matchId: string, endpoint: string): boolean {
  const room = subscriptionsByMatch.get(matchId);
  if (!room) return false;
  const removed = room.delete(endpoint);
  if (room.size === 0) subscriptionsByMatch.delete(matchId);
  return removed;
}

export function getMatchPushSubscriberCount(matchId: string): number {
  return subscriptionsByMatch.get(matchId)?.size ?? 0;
}

export type PushSender = (
  subscription: PushSubscription,
  payload: string,
  options?: { TTL?: number }
) => Promise<unknown>;

export async function sendWicketPushNotifications(
  matchId: string,
  ball: BallRecord,
  scoreSummary?: string,
  sender: PushSender = (sub, data, opts) => webpush.sendNotification(sub, data, opts)
): Promise<{ sent: number; pruned: number }> {
  const room = subscriptionsByMatch.get(matchId);
  if (!room || room.size === 0) return { sent: 0, pruned: 0 };

  ensureVapid();
  const dismissed = ball.dismissed_batter ?? ball.striker_name;
  const how = ball.wicket_type ? ball.wicket_type.replace('_', ' ') : 'out';
  const payload = JSON.stringify({
    title: 'WICKET! — Krikbuzz Live',
    body: `${dismissed} ${how} off ${ball.bowler_name}${scoreSummary ? ` · ${scoreSummary}` : ''}`,
    tag: `wicket-${matchId}-${ball.seq}`,
    url: '/',
  });

  let sent = 0;
  let pruned = 0;
  const entries = Array.from(room.entries());

  await Promise.allSettled(
    entries.map(async ([endpoint, sub]) => {
      try {
        await sender(sub, payload, { TTL: 60 });
        sent += 1;
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          room.delete(endpoint);
          pruned += 1;
        }
      }
    })
  );

  if (room.size === 0) subscriptionsByMatch.delete(matchId);
  return { sent, pruned };
}
