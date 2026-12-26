import type {
  BallRecord,
  ChatMessageRecord,
  LeaderboardEntry,
  MatchScoreboard,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
} from '@krikbuzz/shared';

const rawApiUrl = (import.meta.env.VITE_API_URL as string | undefined)?.trim() ?? '';
const rawWsUrl = (import.meta.env.VITE_WS_URL as string | undefined)?.trim() ?? '';

const API_BASE_URL = rawApiUrl.replace(/\/+$/, '');

export function buildWsUrl(matchId: string, sinceSeq: number, token?: string | null): string {
  let base: string;
  if (rawWsUrl) {
    base = rawWsUrl.replace(/\/+$/, '');
  } else if (API_BASE_URL) {
    base = API_BASE_URL.replace(/^http/i, 'ws');
  } else {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    base = `${protocol}//${window.location.host}`;
  }
  const params = new URLSearchParams({
    matchId,
    since: String(Math.max(0, sinceSeq)),
  });
  if (token) params.set('token', token);
  return `${base}/ws?${params.toString()}`;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = typeof data?.error === 'string' ? data.error : `Request failed (${res.status})`;
    const code = typeof data?.code === 'string' ? data.code : undefined;
    throw new ApiError(res.status, message, code);
  }
  return data as T;
}

export interface AuthPayload {
  token: string;
  user: PublicUser;
}

export const api = {
  signup(input: { email: string; password: string; name: string }) {
    return request<AuthPayload>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  login(input: { email: string; password: string }) {
    return request<AuthPayload>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  getMatches() {
    return request<{ matches: MatchScoreboard[] }>('/api/matches');
  },
  getMatch(matchId: string) {
    return request<MatchScoreboard>(`/api/matches/${encodeURIComponent(matchId)}`);
  },
  getBallsSince(matchId: string, since: number) {
    return request<{ balls: BallRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`
    );
  },
  getLeaderboard(matchId: string) {
    return request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    );
  },
  getMyPredictions(matchId: string, token: string) {
    return request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      {},
      token
    );
  },
  submitPrediction(
    matchId: string,
    input: { innings: number; over: number; bucket: PredictionBucket },
    token: string
  ) {
    return request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
      token
    );
  },
  getChat(matchId: string) {
    return request<{ messages: ChatMessageRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`
    );
  },
  sendChat(matchId: string, text: string, token: string) {
    return request<{ message: ChatMessageRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      },
      token
    );
  },
  askMatch(matchId: string, question: string) {
    return request<{ answer: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      {
        method: 'POST',
        body: JSON.stringify({ question }),
      }
    );
  },
  getPushPublicKey(matchId: string) {
    return request<{ publicKey: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/push/public-key`
    );
  },
  subscribePush(matchId: string, subscription: PushSubscriptionJSON) {
    return request<{ subscribed: boolean; subscribers: number }>(
      `/api/matches/${encodeURIComponent(matchId)}/push/subscribe`,
      {
        method: 'POST',
        body: JSON.stringify(subscription),
      }
    );
  },
  unsubscribePush(matchId: string, endpoint: string) {
    return request<{ unsubscribed: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/push/unsubscribe`,
      {
        method: 'POST',
        body: JSON.stringify({ endpoint }),
      }
    );
  },
  simulate(matchId: string, action: 'start' | 'stop' | 'step' | 'reset', token: string) {
    return request<{ status: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      {
        method: 'POST',
        body: JSON.stringify({ action }),
      },
      token
    );
  },
};
