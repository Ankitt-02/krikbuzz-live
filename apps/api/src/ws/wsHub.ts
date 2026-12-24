import type { IncomingMessage, Server } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import type { BallRecord, PublicUser, WsMessage } from '@krikbuzz/shared';
import * as repo from '../db/repository';
import { verifyAuthToken } from '../middleware/auth';

interface ClientState {
  ws: WebSocket;
  matchId: string;
  user: PublicUser | null;
  isAlive: boolean;
  mode: 'syncing' | 'live';
  lastSentSeq: number;
  pendingBalls: Map<number, BallRecord>;
  pendingEvents: WsMessage[];
}

export interface ReplayLoader {
  matchExists: (matchId: string) => Promise<boolean>;
  getBallsSince: (matchId: string, sinceSeq: number) => Promise<BallRecord[]>;
}

const defaultLoader: ReplayLoader = {
  matchExists: async (matchId) => (await repo.getMatchById(matchId)) !== null,
  getBallsSince: repo.getBallsSince,
};

export class MatchWebSocketHub {
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, Set<ClientState>>();
  private readonly loader: ReplayLoader;
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor(server: Server, loader: ReplayLoader = defaultLoader) {
    this.loader = loader;
    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.wss.on('connection', (ws, req) => {
      void this.handleConnection(ws, req);
    });
    this.startHeartbeat();
  }

  private startHeartbeat(): void {
    this.heartbeatTimer = setInterval(() => {
      for (const clients of this.rooms.values()) {
        for (const client of clients) {
          if (!client.isAlive) {
            client.ws.terminate();
            this.removeClient(client);
            continue;
          }
          client.isAlive = false;
          try {
            client.ws.ping();
          } catch {
            this.removeClient(client);
          }
        }
      }
    }, 25000);
    this.heartbeatTimer.unref();
  }

  private addClient(client: ClientState): void {
    let room = this.rooms.get(client.matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(client.matchId, room);
    }
    room.add(client);
  }

  private removeClient(client: ClientState): void {
    const room = this.rooms.get(client.matchId);
    if (!room) return;
    room.delete(client);
    if (room.size === 0) {
      this.rooms.delete(client.matchId);
    }
  }

  private sendJson(ws: WebSocket, message: WsMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }

  private async handleConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
    const reqUrl = new URL(req.url ?? '/ws', `http://${req.headers.host ?? 'localhost'}`);
    const matchId = reqUrl.searchParams.get('matchId')?.trim() ?? '';
    const sinceParam = reqUrl.searchParams.get('since');
    const tokenParam = reqUrl.searchParams.get('token')?.trim();

    if (!matchId || matchId.length > 64) {
      this.sendJson(ws, { type: 'error', message: 'Valid matchId query parameter is required' });
      ws.close(1008, 'Invalid matchId');
      return;
    }

    let sinceSeq = 0;
    if (sinceParam !== null && sinceParam !== '') {
      const parsed = Number(sinceParam);
      if (!Number.isInteger(parsed) || parsed < 0) {
        this.sendJson(ws, { type: 'error', message: 'since query parameter must be a non-negative integer' });
        ws.close(1008, 'Invalid since');
        return;
      }
      sinceSeq = parsed;
    }

    let user: PublicUser | null = null;
    if (tokenParam) {
      try {
        user = verifyAuthToken(tokenParam);
      } catch {
        this.sendJson(ws, { type: 'error', message: 'Invalid authentication token' });
        ws.close(1008, 'Unauthorized');
        return;
      }
    }

    // Critical race-condition guard:
    // Attach client in 'syncing' mode BEFORE querying historical balls so any ball
    // committed concurrently during replay is buffered in pendingBalls and flushed
    // strictly in ascending seq order without gaps or duplicates.
    const client: ClientState = {
      ws,
      matchId,
      user,
      isAlive: true,
      mode: 'syncing',
      lastSentSeq: sinceSeq,
      pendingBalls: new Map(),
      pendingEvents: [],
    };

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('close', () => {
      this.removeClient(client);
    });

    ws.on('error', () => {
      this.removeClient(client);
    });

    this.addClient(client);

    try {
      const exists = await this.loader.matchExists(matchId);
      if (!exists) {
        this.removeClient(client);
        this.sendJson(ws, { type: 'error', message: `Match "${matchId}" not found` });
        ws.close(1008, 'Match not found');
        return;
      }

      const missedBalls = await this.loader.getBallsSince(matchId, sinceSeq);
      if (ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        return;
      }

      // Send historical replay in strict ascending order
      const orderedMissed = [...missedBalls].sort((a, b) => a.seq - b.seq);
      for (const ball of orderedMissed) {
        if (ball.seq <= client.lastSentSeq) continue;
        this.sendJson(ws, { type: 'ball', seq: ball.seq, data: ball });
        client.lastSentSeq = ball.seq;
      }

      // Flush buffered live balls in ascending order, skipping any already replayed
      let guard = 0;
      while (client.pendingBalls.size > 0 && guard < 10) {
        guard += 1;
        const buffered = Array.from(client.pendingBalls.values()).sort((a, b) => a.seq - b.seq);
        client.pendingBalls.clear();
        for (const ball of buffered) {
          if (ball.seq <= client.lastSentSeq) continue;
          this.sendJson(ws, { type: 'ball', seq: ball.seq, data: ball });
          client.lastSentSeq = ball.seq;
        }
      }

      // Flush buffered non-ball events (commentary, chat, prediction_scored, etc.)
      const bufferedEvents = client.pendingEvents.splice(0);
      client.mode = 'live';
      for (const event of bufferedEvents) {
        this.sendJson(ws, event);
      }
    } catch (err) {
      console.error('[ws] replay failed:', err instanceof Error ? err.message : err);
      this.removeClient(client);
      this.sendJson(ws, { type: 'error', message: 'Failed to replay missed balls' });
      ws.close(1011, 'Replay error');
    }
  }

  public broadcastBall(matchId: string, ball: BallRecord): void {
    const room = this.rooms.get(matchId);
    if (!room) return;

    const payload: WsMessage = { type: 'ball', seq: ball.seq, data: ball };
    const serialized = JSON.stringify(payload);

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        continue;
      }

      if (client.mode === 'syncing') {
        client.pendingBalls.set(ball.seq, ball);
        continue;
      }

      if (ball.seq <= client.lastSentSeq) {
        continue;
      }

      client.ws.send(serialized);
      client.lastSentSeq = ball.seq;
    }
  }

  public broadcastEvent(matchId: string, message: Exclude<WsMessage, { type: 'ball' }>): void {
    const room = this.rooms.get(matchId);
    if (!room) return;
    const serialized = JSON.stringify(message);

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        continue;
      }
      if (client.mode === 'syncing') {
        client.pendingEvents.push(message);
        continue;
      }
      client.ws.send(serialized);
    }
  }

  public getClientCount(matchId?: string): number {
    if (matchId) return this.rooms.get(matchId)?.size ?? 0;
    let total = 0;
    for (const room of this.rooms.values()) total += room.size;
    return total;
  }

  public close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const room of this.rooms.values()) {
      for (const client of room) {
        client.ws.terminate();
      }
    }
    this.rooms.clear();
    return new Promise((resolve) => this.wss.close(() => resolve()));
  }
}
