import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyBallToScoreboard,
  classifyIncomingBallSeq,
  mergeBallsDescending,
  reconcileScoreboardSnapshot,
  type BallRecord,
  type ChatMessageRecord,
  type LeaderboardEntry,
  type MatchScoreboard,
  type PredictionRecord,
  type WsMessage,
} from '@krikbuzz/shared';
import { api, buildWsUrl } from '../services/api';

export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';

interface UseMatchRealtimeOptions {
  matchId: string;
  token: string | null;
  onWicket?: (ball: BallRecord, scoreboard: MatchScoreboard | null) => void;
}

function getOfflineCacheKey(matchId: string): string {
  return `krikbuzz:offline-scoreboard:${matchId}`;
}

function saveOfflineScoreboard(matchId: string, snapshot: MatchScoreboard): void {
  try {
    window.localStorage.setItem(getOfflineCacheKey(matchId), JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function loadOfflineScoreboard(matchId: string): MatchScoreboard | null {
  try {
    const raw = window.localStorage.getItem(getOfflineCacheKey(matchId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MatchScoreboard;
    return parsed?.match?.id ? parsed : null;
  } catch {
    return null;
  }
}

export function useMatchRealtime({ matchId, token, onWicket }: UseMatchRealtimeOptions) {
  const [scoreboard, setScoreboard] = useState<MatchScoreboard | null>(null);
  const [isOfflineCached, setIsOfflineCached] = useState<boolean>(false);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState<boolean>(true);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [lastSeq, setLastSeq] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [lastBallFlash, setLastBallFlash] = useState<number>(0);
  const [pendingCommentarySeqs, setPendingCommentarySeqs] = useState<number[]>([]);

  const lastSeqRef = useRef<number>(0);
  const scoreboardSeqRef = useRef<number>(0);
  const lastBgRefreshAtRef = useRef<number>(0);
  const recoveryInFlightRef = useRef<boolean>(false);
  const pendingTimersRef = useRef<Map<number, number>>(new Map());
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const retryAttemptRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);
  const tokenRef = useRef<string | null>(token);
  const onWicketRef = useRef(onWicket);
  const scoreboardRef = useRef<MatchScoreboard | null>(null);
  const refreshPredictionsRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    onWicketRef.current = onWicket;
  }, [onWicket]);

  useEffect(() => {
    scoreboardRef.current = scoreboard;
  }, [scoreboard]);

  const applyAuthoritativeSnapshot = useCallback((snapshot: MatchScoreboard) => {
    // Drop stale out-of-order HTTP responses before touching React state
    if (snapshot.match.last_seq < scoreboardSeqRef.current) {
      return;
    }

    scoreboardSeqRef.current = snapshot.match.last_seq;
    setScoreboard((prev) => reconcileScoreboardSnapshot(prev, snapshot));
    setIsOfflineCached(false);
    setError(null);
    saveOfflineScoreboard(matchId, snapshot);

    if (snapshot.recentBalls.length > 0 && snapshot.match.last_seq >= lastSeqRef.current) {
      const ordered = [...snapshot.recentBalls].sort((a, b) => a.seq - b.seq);
      const maxSeq = ordered[ordered.length - 1].seq;
      if (maxSeq > lastSeqRef.current) {
        lastSeqRef.current = maxSeq;
        setLastSeq(maxSeq);
      }
      setBalls((prev) => mergeBallsDescending(prev, snapshot.recentBalls, 60));
    }
  }, []);

  const refreshScoreboard = useCallback(async () => {
    try {
      const data = await api.getMatch(matchId);
      if (unmountedRef.current) return;
      applyAuthoritativeSnapshot(data);
    } catch (err) {
      if (unmountedRef.current) return;
      const cached = loadOfflineScoreboard(matchId);
      if (cached && !scoreboardRef.current) {
        setScoreboard(cached);
        setBalls(cached.recentBalls.slice().sort((a, b) => b.seq - a.seq));
        setLastSeq(cached.match.last_seq);
        setIsOfflineCached(true);
        setError(null);
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to load match data');
    }
  }, [matchId, applyAuthoritativeSnapshot]);

  const recoverMissedBalls = useCallback(
    async (fallbackBall: BallRecord) => {
      if (recoveryInFlightRef.current) return;
      recoveryInFlightRef.current = true;
      try {
        const sinceSeq = lastSeqRef.current;
        const [historyRes, snapshot] = await Promise.all([
          api.getBallsSince(matchId, sinceSeq),
          api.getMatch(matchId),
        ]);
        if (unmountedRef.current) return;

        const recovered = [...historyRes.balls, fallbackBall].sort((a, b) => a.seq - b.seq);
        const deduped = new Map<number, BallRecord>();
        for (const b of recovered) {
          if (b.seq > lastSeqRef.current) deduped.set(b.seq, b);
        }
        const orderedNew = Array.from(deduped.values()).sort((a, b) => a.seq - b.seq);

        if (orderedNew.length > 0) {
          const newestSeq = orderedNew[orderedNew.length - 1].seq;
          lastSeqRef.current = Math.max(lastSeqRef.current, newestSeq);
          setLastSeq(lastSeqRef.current);
          setLastBallFlash(Date.now());
          setBalls((prev) => mergeBallsDescending(prev, orderedNew, 60));

          // Advance scoreboard using recovered deliveries, then reconcile with authoritative snapshot
          setScoreboard((prev) => {
            let next = prev;
            if (next) {
              for (const ball of orderedNew) {
                next = applyBallToScoreboard(next, ball);
              }
            }
            return reconcileScoreboardSnapshot(next, snapshot);
          });
          scoreboardSeqRef.current = Math.max(scoreboardSeqRef.current, snapshot.match.last_seq);
        } else {
          applyAuthoritativeSnapshot(snapshot);
        }
      } catch {
        // Fall back to authoritative snapshot on recovery error
        void refreshScoreboard();
      } finally {
        recoveryInFlightRef.current = false;
      }
    },
    [matchId, applyAuthoritativeSnapshot, refreshScoreboard]
  );

  const refreshLeaderboard = useCallback(async () => {
    try {
      const res = await api.getLeaderboard(matchId);
      if (!unmountedRef.current) {
        setLeaderboard(res.leaderboard);
        setLeaderboardError(null);
      }
    } catch (err) {
      if (!unmountedRef.current) {
        setLeaderboardError(err instanceof Error ? err.message : 'Unable to load leaderboard');
      }
    } finally {
      if (!unmountedRef.current) setLeaderboardLoading(false);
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
    scoreboardSeqRef.current = 0;
    recoveryInFlightRef.current = false;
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
          const kind = classifyIncomingBallSeq(lastSeqRef.current, msg.seq);
          if (kind === 'duplicate') return;

          if (kind === 'gap') {
            void recoverMissedBalls(msg.data);
            return;
          }

          // Contiguous delivery: advance ball feed and scoreboard synchronously in one batch
          const nextScoreboard = scoreboardRef.current
            ? applyBallToScoreboard(scoreboardRef.current, msg.data)
            : null;
          lastSeqRef.current = msg.seq;
          scoreboardSeqRef.current = Math.max(scoreboardSeqRef.current, msg.seq);
          setLastSeq(msg.seq);
          setLastBallFlash(Date.now());
          setBalls((prev) => mergeBallsDescending(prev, [msg.data], 60));
          setScoreboard((prev) => (prev ? applyBallToScoreboard(prev, msg.data) : prev));

          if (msg.data.is_wicket) {
            onWicketRef.current?.(msg.data, nextScoreboard);
          }

          // Track temporary async commentary placeholder for newly broadcast live ball only (auto-clears after 8s)
          if (!msg.data.commentary) {
            setPendingCommentarySeqs((prev) => (prev.includes(msg.seq) ? prev : [...prev, msg.seq]));
            const existingTimer = pendingTimersRef.current.get(msg.seq);
            if (existingTimer) window.clearTimeout(existingTimer);
            const clearTimer = window.setTimeout(() => {
              pendingTimersRef.current.delete(msg.seq);
              setPendingCommentarySeqs((prev) => prev.filter((s) => s !== msg.seq));
            }, 8000);
            pendingTimersRef.current.set(msg.seq, clearTimer);
          }

          // Throttle background HTTP reconciliation to every 10s (state already updated synchronously from WS)
          const now = Date.now();
          if (now - lastBgRefreshAtRef.current >= 10_000) {
            lastBgRefreshAtRef.current = now;
            void refreshScoreboard();
          }
          return;
        }

        if (msg.type === 'commentary') {
          const timer = pendingTimersRef.current.get(msg.seq);
          if (timer) {
            window.clearTimeout(timer);
            pendingTimersRef.current.delete(msg.seq);
          }
          setPendingCommentarySeqs((prev) => prev.filter((s) => s !== msg.seq));
          setBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.seq
                ? { ...b, commentary: msg.data.text, commentary_provider: msg.data.provider }
                : b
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

        if (msg.type === 'cycle_reset') {
          // Reset local sequence watermark for the new cycle's scoreboard snapshot (balls keep monotonic seq)
          scoreboardSeqRef.current = 0;
          void refreshScoreboard();
          void refreshPredictionsRef.current();
          return;
        }

        if (msg.type === 'summary') {
          setScoreboard((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              innings: prev.innings.map((inn) =>
                inn.inningsNumber === msg.data.innings_number
                  ? { ...inn, summary: msg.data.summary, summaryProvider: msg.data.provider ?? inn.summaryProvider ?? null }
                  : inn
              ),
            };
          });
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
      for (const timer of pendingTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      pendingTimersRef.current.clear();
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [matchId, refreshScoreboard, refreshLeaderboard, recoverMissedBalls]);

  return {
    scoreboard,
    balls,
    leaderboard,
    leaderboardLoading,
    leaderboardError,
    predictions,
    chatMessages,
    connectionState,
    lastSeq,
    loading,
    error,
    isOfflineCached,
    lastBallFlash,
    pendingCommentarySeqs,
    refreshScoreboard,
    refreshLeaderboard,
    refreshPredictions,
    refreshChat,
  };
}
