import http from 'http';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { BallRecord, WsMessage } from '@krikbuzz/shared';
import { InMemoryPubSubBroker } from '../src/ws/pubsub';
import { MatchWebSocketHub } from '../src/ws/wsHub';

function makeBall(seq: number): BallRecord {
  return {
    id: `ball-${seq}`,
    match_id: 'demo',
    cycle_number: 1,
    seq,
    innings: 1,
    over_number: 1,
    ball_number: ((seq - 1) % 6) + 1,
    runs: 4,
    batter_runs: 4,
    extra_runs: 0,
    extra_type: 'none',
    is_legal: true,
    is_wicket: false,
    wicket_type: null,
    dismissed_batter: null,
    striker_name: 'R. Sharma',
    non_striker_name: 'I. Kishan',
    bowler_name: 'M. Siraj',
    batting_team: 'Mumbai Mavericks',
    bowling_team: 'Bengaluru Strikers',
    event_label: '4',
    created_at: new Date().toISOString(),
  };
}

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve(typeof addr === 'object' && addr ? addr.port : 0);
    });
  });
}

function connectWs(url: string): Promise<{ ws: WebSocket; messages: WsMessage[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: WsMessage[] = [];
    ws.on('message', (raw) => {
      messages.push(JSON.parse(raw.toString()) as WsMessage);
    });
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

async function waitFor(cond: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

describe('G1 — Multi-instance WebSocket pub/sub fan-out', () => {
  const cleanup: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanup.length > 0) {
      const fn = cleanup.pop()!;
      await fn();
    }
  });

  it('fans out balls and events across two hub instances without duplicating on origin', async () => {
    const broker = new InMemoryPubSubBroker();
    const s1 = http.createServer();
    const s2 = http.createServer();

    const loader = {
      matchExists: async () => true,
      getBallsSince: async () => [],
    };

    const hub1 = new MatchWebSocketHub(s1, loader, {
      pubsub: broker.createAdapter(),
      instanceId: 'instance-1',
    });
    const hub2 = new MatchWebSocketHub(s2, loader, {
      pubsub: broker.createAdapter(),
      instanceId: 'instance-2',
    });

    const p1 = await listen(s1);
    const p2 = await listen(s2);

    cleanup.push(async () => {
      await hub1.close();
      await hub2.close();
      await new Promise<void>((r) => s1.close(() => r()));
      await new Promise<void>((r) => s2.close(() => r()));
    });

    const c1 = await connectWs(`ws://127.0.0.1:${p1}/ws?matchId=demo&since=0`);
    const c2 = await connectWs(`ws://127.0.0.1:${p2}/ws?matchId=demo&since=0`);
    cleanup.push(async () => {
      c1.ws.close();
      c2.ws.close();
    });

    // Give async matchExists + replay completion a tick so both clients enter live mode
    await new Promise((r) => setTimeout(r, 50));

    // Instance 1 broadcasts a ball and a summary event
    hub1.broadcastBall('demo', makeBall(10));
    hub1.broadcastEvent('demo', {
      type: 'summary',
      data: { innings_number: 1, summary: ['H1', 'H2', 'H3'], provider: 'fallback' },
    });

    await waitFor(
      () =>
        c1.messages.filter((m) => m.type === 'ball').length === 1 &&
        c2.messages.filter((m) => m.type === 'ball').length === 1 &&
        c1.messages.filter((m) => m.type === 'summary').length === 1 &&
        c2.messages.filter((m) => m.type === 'summary').length === 1
    );

    // Neither origin nor peer receives duplicate messages
    await new Promise((r) => setTimeout(r, 50));
    expect(c1.messages.filter((m) => m.type === 'ball')).toHaveLength(1);
    expect(c2.messages.filter((m) => m.type === 'ball')).toHaveLength(1);
    expect(c1.messages.filter((m) => m.type === 'summary')).toHaveLength(1);
    expect(c2.messages.filter((m) => m.type === 'summary')).toHaveLength(1);

    const peerBall = c2.messages.find((m) => m.type === 'ball');
    expect(peerBall?.type === 'ball' && peerBall.seq).toBe(10);
  });
});
