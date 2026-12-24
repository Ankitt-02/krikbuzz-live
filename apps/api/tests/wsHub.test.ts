import http from 'http';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { BallRecord, WsMessage } from '@krikbuzz/shared';
import { MatchWebSocketHub } from '../src/ws/wsHub';

function makeBall(seq: number): BallRecord {
  return {
    id: `ball-${seq}`,
    match_id: 'demo',
    cycle_number: 1,
    seq,
    innings: 1,
    over_number: Math.floor((seq - 1) / 6) + 1,
    ball_number: ((seq - 1) % 6) + 1,
    runs: seq % 4,
    batter_runs: seq % 4,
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
    event_label: String(seq % 4),
    created_at: new Date().toISOString(),
  };
}

function collectBalls(ws: WebSocket, targetCount: number, timeoutMs = 5000): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const seqs: number[] = [];
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for ${targetCount} balls; got ${seqs.length}: [${seqs.join(',')}]`));
    }, timeoutMs);

    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as WsMessage;
      if (msg.type === 'ball') {
        seqs.push(msg.seq);
        if (seqs.length >= targetCount) {
          clearTimeout(timer);
          resolve(seqs);
        }
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe('MatchWebSocketHub reliability & concurrency', () => {
  let server: http.Server | null = null;
  let hub: MatchWebSocketHub | null = null;

  afterEach(async () => {
    if (hub) {
      await hub.close();
      hub = null;
    }
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  it('prevents replay/live race condition with zero gaps and zero duplicates', async () => {
    const historical = [makeBall(1), makeBall(2), makeBall(3), makeBall(4), makeBall(5)];
    let releaseReplay!: () => void;
    let replayStarted!: () => void;
    const replayStartedPromise = new Promise<void>((res) => {
      replayStarted = res;
    });

    server = http.createServer();
    hub = new MatchWebSocketHub(server, {
      matchExists: async () => true,
      getBallsSince: async (_matchId, sinceSeq) => {
        replayStarted();
        await new Promise<void>((res) => {
          releaseReplay = res;
        });
        return historical.filter((b) => b.seq > sinceSeq);
      },
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=2`);
    const resultPromise = collectBalls(ws, 6); // Expect seq 3,4,5 (replay) + 6,7,8 (live during replay!)

    await replayStartedPromise;
    // Broadcast balls 4 (duplicate of replay!), 5 (duplicate!), 6, 7, 8 WHILE replay DB query is paused
    hub.broadcastBall('demo', makeBall(4));
    hub.broadcastBall('demo', makeBall(5));
    hub.broadcastBall('demo', makeBall(6));
    hub.broadcastBall('demo', makeBall(7));
    releaseReplay();
    // Broadcast ball 8 immediately after releasing replay
    hub.broadcastBall('demo', makeBall(8));

    const received = await resultPromise;
    expect(received).toEqual([3, 4, 5, 6, 7, 8]);
    ws.close();
  });

  it('delivers every broadcast to 50 simultaneous clients within 1 second in strict order', async () => {
    const stored: BallRecord[] = [makeBall(1), makeBall(2)];
    server = http.createServer();
    hub = new MatchWebSocketHub(server, {
      matchExists: async () => true,
      getBallsSince: async (_id, since) => stored.filter((b) => b.seq > since),
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    const clientCount = 50;
    const sockets = Array.from({ length: clientCount }, () =>
      new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`)
    );

    const promises = sockets.map((ws) => collectBalls(ws, 5, 5000));
    await Promise.all(
      sockets.map(
        (ws) =>
          new Promise<void>((resolve, reject) => {
            ws.once('open', () => resolve());
            ws.once('error', reject);
          })
      )
    );

    // Wait briefly for initial replay of balls 1 & 2, then broadcast 3, 4, 5
    await new Promise((r) => setTimeout(r, 100));
    const start = Date.now();
    for (const seq of [3, 4, 5]) {
      const ball = makeBall(seq);
      stored.push(ball);
      hub.broadcastBall('demo', ball);
    }

    const results = await Promise.all(promises);
    const elapsedMs = Date.now() - start;

    expect(elapsedMs).toBeLessThan(1000);
    for (const seqs of results) {
      expect(seqs).toEqual([1, 2, 3, 4, 5]);
    }
    sockets.forEach((ws) => ws.close());
  });

  it('rejects invalid matchId, negative since, and missing matches with close code 1008', async () => {
    server = http.createServer();
    hub = new MatchWebSocketHub(server, {
      matchExists: async (id) => id === 'demo',
      getBallsSince: async () => [],
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    const expectCloseCode = (url: string) =>
      new Promise<number>((resolve) => {
        const ws = new WebSocket(url);
        ws.once('close', (code) => resolve(code));
      });

    expect(await expectCloseCode(`ws://127.0.0.1:${port}/ws`)).toBe(1008);
    expect(await expectCloseCode(`ws://127.0.0.1:${port}/ws?matchId=demo&since=-5`)).toBe(1008);
    expect(await expectCloseCode(`ws://127.0.0.1:${port}/ws?matchId=unknown&since=0`)).toBe(1008);
  });

  it('delivers async commentary and chat events without affecting ball sequencing', async () => {
    server = http.createServer();
    hub = new MatchWebSocketHub(server, {
      matchExists: async () => true,
      getBallsSince: async () => [],
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    const events: WsMessage[] = [];
    const done = new Promise<void>((resolve) => {
      ws.on('message', (raw) => {
        events.push(JSON.parse(String(raw)) as WsMessage);
        if (events.length === 3) resolve();
      });
    });

    await new Promise<void>((resolve) => ws.once('open', resolve));
    await new Promise((r) => setTimeout(r, 50));

    hub.broadcastBall('demo', makeBall(1));
    hub.broadcastEvent('demo', {
      type: 'commentary',
      seq: 1,
      data: { match_id: 'demo', ball_id: 'ball-1', seq: 1, text: 'Great shot!', provider: 'fallback' },
    });
    hub.broadcastEvent('demo', {
      type: 'chat',
      data: {
        id: 'c1',
        match_id: 'demo',
        user_id: 'u1',
        user_name: 'Fan',
        text: 'Nice four!',
        moderation_status: 'approved',
        created_at: new Date().toISOString(),
      },
    });

    await done;
    expect(events.map((e) => e.type)).toEqual(['ball', 'commentary', 'chat']);
    ws.close();
  });
});
