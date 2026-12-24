import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BallRecord,
  ChatMessageRecord,
  LeaderboardEntry,
  MatchScoreboard,
  PredictionRecord,
  WsMessage,
} from '@krikbuzz/shared';
import { api, buildWsUrl } from '../services/api';

export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';

interface UseMatchRealtimeOptions {
  matchId: string;
  token: string | null;
}

export function useMatchRealtime({ matchId, token }: UseMatchRealtimeOptions) {
  const [scoreboard, setScoreboard] = useState<MatchScoreboard | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [lastSeq, setLastSeq] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [lastBallFlash, setLastBallFlash] = useState<number>(0);

  const lastSeqRef = useRef<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const retryAttemptRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);
  const tokenRef = useRef<string | null>(token);
  const refreshPredictionsRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  const refreshScoreboard = useCallback(async () => {
    try {
      const data = await api.getMatch(matchId);
      if (unmountedRef.current) return;
      setScoreboard(data);
      setError(null);
      if (data.match.last_seq > lastSeqRef.current) {
        // Track highest known server seq only after balls are fetched/processed
        if (lastSeqRef.current === 0 && data.recentBalls.length > 0) {
          const ordered = [...data.recentBalls].sort((a, b) => a.seq - b.seq);
          const maxSeq = ordered[ordered.length - 1].seq;
          lastSeqRef.current = maxSeq;
          setLastSeq(maxSeq);
          setBalls((prev) => {
            const merged = new Map<number, BallRecord>();
            for (const b of prev) merged.set(b.seq, b);
            for (const b of data.recentBalls) merged.set(b.seq, b);
            return Array.from(merged.values()).sort((a, b) => b.seq - a.seq).slice(0, 60);
          });
        }
      }
    } catch (err) {
      if (unmountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load match data');
    }
  }, [matchId]);

  const refreshLeaderboard = useCallback(async () => {
    try {
      const res = await api.getLeaderboard(matchId);
      if (!unmountedRef.current) setLeaderboard(res.leaderboard);
    } catch {
      // Non-fatal background refresh
    }
  }, [matchId]);

  const refreshPredictions = useCallback(async () => {
    if (!token) {
      setPredictions([]);
      return;
    }
    try {
      const res = await api.getMyPredictions(matchId, token);
      if (!unmountedRef.current) setPredictions(res.predictions);
    } catch {
      // Non-fatal background refresh
    }
  }, [matchId, token]);

  const refreshChat = useCallback(async () => {
    try {
      const res = await api.getChat(matchId);
      if (!unmountedRef.current) setChatMessages(res.messages);
    } catch {
      // Non-fatal background refresh
    }
  }, [matchId]);

  // Initial data load
  useEffect(() => {
    unmountedRef.current = false;
    lastSeqRef.current = 0;
    setLastSeq(0);
    setLoading(true);
    setError(null);

    Promise.all([refreshScoreboard(), refreshLeaderboard(), refreshChat()])
      .finally(() => {
        if (!unmountedRef.current) setLoading(false);
      });

    return () => {
      unmountedRef.current = true;
    };
  }, [matchId, refreshScoreboard, refreshLeaderboard, refreshChat]);

  useEffect(() => {
    refreshPredictionsRef.current = refreshPredictions;
    void refreshPredictions();
  }, [refreshPredictions]);

  // WebSocket lifecycle with automatic exponential backoff and missed-ball recovery
  useEffect(() => {
    let active = true;

    const connect = () => {
      if (!active || unmountedRef.current) return;

      const isRetry = retryAttemptRef.current > 0;
      setConnectionState(isRetry ? 'reconnecting' : 'connecting');

      const ws = new WebSocket(buildWsUrl(matchId, lastSeqRef.current, tokenRef.current));
      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) return;
        retryAttemptRef.current = 0;
        setConnectionState('live');
      };

      ws.onmessage = (event) => {
        if (!active) return;
        let msg: WsMessage;
        try {
          msg = JSON.parse(String(event.data)) as WsMessage;
        } catch {
          return;
        }

        if (msg.type === 'ball') {
          if (msg.seq <= lastSeqRef.current) return;
          lastSeqRef.current = msg.seq;
          setLastSeq(msg.seq);
          setLastBallFlash(Date.now());
          setBalls((prev) => {
            if (prev.some((b) => b.seq === msg.seq)) return prev;
            return [msg.data, ...prev].sort((a, b) => b.seq - a.seq).slice(0, 60);
          });
          // Recompute authoritative scoreboard from backend
          void refreshScoreboard();
          return;
        }

        if (msg.type === 'commentary') {
          setBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.seq ? { ...b, commentary: msg.data.text } : b
            )
          );
          return;
        }

        if (msg.type === 'chat') {
          setChatMessages((prev) => {
            if (prev.some((m) => m.id === msg.data.id)) return prev;
            return [...prev, msg.data].slice(-80);
          });
          return;
        }

        if (msg.type === 'prediction_scored') {
          void refreshLeaderboard();
          void refreshPredictionsRef.current();
          return;
        }

        if (msg.type === 'cycle_reset' || msg.type === 'summary') {
          void refreshScoreboard();
          void refreshPredictionsRef.current();
          return;
        }
      };

      ws.onclose = () => {
        if (!active || unmountedRef.current) return;
        const attempt = retryAttemptRef.current++;
        const delay = Math.min(10000, 1000 * 2 ** Math.min(attempt, 4));
        setConnectionState(attempt > 3 ? 'offline' : 'reconnecting');
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        // Close event handles reconnect scheduling cleanly
        ws.close();
      };
    };

    connect();

    return () => {
      active = false;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [matchId, refreshScoreboard, refreshLeaderboard]);

  return {
    scoreboard,
    balls,
    leaderboard,
    predictions,
    chatMessages,
    connectionState,
    lastSeq,
    loading,
    error,
    lastBallFlash,
    refreshScoreboard,
    refreshLeaderboard,
    refreshPredictions,
    refreshChat,
  };
}
