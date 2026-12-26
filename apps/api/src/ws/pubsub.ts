import Redis from 'ioredis';
import type { WsMessage } from '@krikbuzz/shared';

export const MATCH_EVENTS_CHANNEL = 'krikbuzz:ws:events';

export interface MatchPubSubEnvelope {
  originId: string;
  matchId: string;
  kind: 'ball' | 'event';
  message: WsMessage;
}

export interface MatchPubSubAdapter {
  publish(channel: string, envelope: MatchPubSubEnvelope): Promise<void>;
  subscribe(channel: string, handler: (envelope: MatchPubSubEnvelope) => void): Promise<void>;
  close(): Promise<void>;
}

/**
 * In-memory pub/sub broker for deterministic multi-instance unit tests
 * without requiring a live Redis server.
 */
export class InMemoryPubSubBroker {
  private readonly channels = new Map<string, Set<(envelope: MatchPubSubEnvelope) => void>>();

  createAdapter(): MatchPubSubAdapter {
    const owned: Array<{ channel: string; handler: (envelope: MatchPubSubEnvelope) => void }> = [];

    return {
      publish: async (channel, envelope) => {
        const listeners = this.channels.get(channel);
        if (!listeners) return;
        for (const handler of listeners) {
          handler(envelope);
        }
      },
      subscribe: async (channel, handler) => {
        let listeners = this.channels.get(channel);
        if (!listeners) {
          listeners = new Set();
          this.channels.set(channel, listeners);
        }
        listeners.add(handler);
        owned.push({ channel, handler });
      },
      close: async () => {
        for (const { channel, handler } of owned) {
          const listeners = this.channels.get(channel);
          if (!listeners) continue;
          listeners.delete(handler);
          if (listeners.size === 0) {
            this.channels.delete(channel);
          }
        }
        owned.length = 0;
      },
    };
  }
}

/**
 * Production Redis pub/sub adapter using ioredis with separate publish and
 * subscribe connections (required by Redis RESP protocol).
 */
export function createRedisPubSubAdapter(redisUrl: string): MatchPubSubAdapter {
  const pub = new Redis(redisUrl, {
    maxRetriesPerRequest: 3,
    lazyConnect: false,
  });
  const sub = new Redis(redisUrl, {
    maxRetriesPerRequest: 3,
    lazyConnect: false,
  });

  const handlers = new Map<string, Set<(envelope: MatchPubSubEnvelope) => void>>();

  pub.on('error', (err) => {
    console.warn('[redis:pub] error:', err.message);
  });
  sub.on('error', (err) => {
    console.warn('[redis:sub] error:', err.message);
  });

  sub.on('message', (channel, raw) => {
    const listeners = handlers.get(channel);
    if (!listeners || listeners.size === 0) return;
    let parsed: MatchPubSubEnvelope;
    try {
      parsed = JSON.parse(raw) as MatchPubSubEnvelope;
    } catch {
      return;
    }
    for (const handler of listeners) {
      handler(parsed);
    }
  });

  return {
    publish: async (channel, envelope) => {
      await pub.publish(channel, JSON.stringify(envelope));
    },
    subscribe: async (channel, handler) => {
      let listeners = handlers.get(channel);
      const needsSubscribe = !listeners;
      if (!listeners) {
        listeners = new Set();
        handlers.set(channel, listeners);
      }
      listeners.add(handler);
      if (needsSubscribe) {
        await sub.subscribe(channel);
      }
    },
    close: async () => {
      handlers.clear();
      await Promise.allSettled([sub.quit(), pub.quit()]);
    },
  };
}
