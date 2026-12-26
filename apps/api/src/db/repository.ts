import type {
  BallRecord,
  ChatMessageRecord,
  CommentaryRecord,
  InningsRecord,
  LeaderboardEntry,
  MatchRecord,
  PredictionBucket,
  PredictionRecord,
  PredictionResultRecord,
  PublicUser,
  UserRole,
} from '@krikbuzz/shared';
import { getSupabase } from '../config/supabase';
import { AppError } from '../utils/errors';

export interface UserRow extends PublicUser {
  password_hash: string;
  created_at: string;
}

export interface CommitBallInput {
  matchId: string;
  innings: number;
  overNumber: number;
  ballNumber: number;
  runs: number;
  batterRuns: number;
  extraRuns: number;
  extraType: BallRecord['extra_type'];
  isLegal: boolean;
  isWicket: boolean;
  wicketType: BallRecord['wicket_type'];
  dismissedBatter: string | null;
  strikerName: string;
  nonStrikerName: string;
  bowlerName: string;
  battingTeam: string;
  bowlingTeam: string;
  eventLabel: string;
  inningsCompleted: boolean;
  matchCompleted: boolean;
  winnerText: string | null;
  nextTargetRuns: number | null;
}

export interface CommitBallResult {
  ball: BallRecord;
  scoredPredictions: PredictionResultRecord[];
  overCompleted: boolean;
  overRuns: number;
}

export async function findUserByEmail(email: string): Promise<UserRow | null> {
  const { data, error } = await getSupabase()
    .from('users')
    .select('id, email, password_hash, name, role, created_at')
    .eq('email', email.toLowerCase())
    .maybeSingle();

  if (error) throw new AppError(500, `Database error: ${error.message}`, 'DB_ERROR');
  return data as UserRow | null;
}

export async function createUser(input: {
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
}): Promise<PublicUser> {
  const { data, error } = await getSupabase()
    .from('users')
    .insert({
      email: input.email.toLowerCase(),
      password_hash: input.passwordHash,
      name: input.name,
      role: input.role,
    })
    .select('id, email, name, role')
    .single();

  if (error) {
    if (error.code === '23505') {
      throw new AppError(409, 'An account with this email already exists', 'EMAIL_EXISTS');
    }
    throw new AppError(500, `Database error: ${error.message}`, 'DB_ERROR');
  }
  return data as PublicUser;
}

export async function ensureAdminUser(email: string, passwordHash: string, name: string): Promise<void> {
  const existing = await findUserByEmail(email);
  if (existing) return;
  const { error } = await getSupabase().from('users').insert({
    email: email.toLowerCase(),
    password_hash: passwordHash,
    name,
    role: 'admin',
  });
  if (error && error.code !== '23505') {
    throw new AppError(500, `Failed to bootstrap admin user: ${error.message}`, 'DB_ERROR');
  }
}

export async function listMatches(): Promise<MatchRecord[]> {
  const { data, error } = await getSupabase()
    .from('matches')
    .select('*')
    .order('is_demo', { ascending: false })
    .order('created_at', { ascending: true });

  if (error) throw new AppError(500, `Database error: ${error.message}`, 'DB_ERROR');
  return (data ?? []) as MatchRecord[];
}

export async function getMatchById(matchId: string): Promise<MatchRecord | null> {
  const { data, error } = await getSupabase()
    .from('matches')
    .select('*')
    .eq('id', matchId)
    .maybeSingle();

  if (error) throw new AppError(500, `Database error: ${error.message}`, 'DB_ERROR');
  return data as MatchRecord | null;
}

export async function updateMatchSimulatorFlag(matchId: string, enabled: boolean): Promise<void> {
  const { error } = await getSupabase()
    .from('matches')
    .update({ simulator_enabled: enabled, updated_at: new Date().toISOString() })
    .eq('id', matchId);
  if (error) throw new AppError(500, `Database error: ${error.message}`, 'DB_ERROR');
}

export async function updateMatchStatus(matchId: string, status: MatchRecord['status']): Promise<void> {
  const { error } = await getSupabase()
    .from('matches')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', matchId);
  if (error) throw new AppError(500, `Database error: ${error.message}`, 'DB_ERROR');
}

/**
 * Atomically advances a completed demo match to the next cycle ONLY if it is
 * still on `expectedCycle` and in `completed` status. Prevents duplicate empty
 * cycles if two ticks or processes race right after match completion.
 * Preserves monotonically increasing `last_seq` and all leaderboard records.
 */
export async function advanceDemoCycleIfCompleted(
  matchId: string,
  expectedCycle: number,
  teamA: string,
  teamB: string
): Promise<MatchRecord | null> {
  const nextCycle = expectedCycle + 1;
  const { data, error } = await getSupabase()
    .from('matches')
    .update({
      cycle_number: nextCycle,
      current_innings: 1,
      status: 'live',
      winner_text: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', matchId)
    .eq('cycle_number', expectedCycle)
    .eq('status', 'completed')
    .eq('is_demo', true)
    .select('*')
    .maybeSingle();

  if (error) {
    throw new AppError(500, `Failed to advance match cycle: ${error.message}`, 'DB_ERROR');
  }
  if (!data) return null;

  await getSupabase()
    .from('innings')
    .upsert(
      {
        match_id: matchId,
        cycle_number: nextCycle,
        innings_number: 1,
        batting_team: teamA,
        bowling_team: teamB,
        status: 'in_progress',
      },
      { onConflict: 'match_id,cycle_number,innings_number', ignoreDuplicates: true }
    );

  return data as MatchRecord;
}

export async function getInningsForCycle(matchId: string, cycleNumber: number): Promise<InningsRecord[]> {
  const { data, error } = await getSupabase()
    .from('innings')
    .select('*')
    .eq('match_id', matchId)
    .eq('cycle_number', cycleNumber)
    .order('innings_number', { ascending: true });

  if (error) throw new AppError(500, `Database error: ${error.message}`, 'DB_ERROR');
  return (data ?? []) as InningsRecord[];
}

export async function updateInningsSummary(
  matchId: string,
  cycleNumber: number,
  inningsNumber: number,
  summary: string[]
): Promise<void> {
  const { error } = await getSupabase()
    .from('innings')
    .update({ summary, updated_at: new Date().toISOString() })
    .eq('match_id', matchId)
    .eq('cycle_number', cycleNumber)
    .eq('innings_number', inningsNumber);
  if (error) {
    console.warn('[db] failed to save innings summary:', error.message);
  }
}

export async function getBallsForCycle(matchId: string, cycleNumber: number): Promise<BallRecord[]> {
  const { data: balls, error } = await getSupabase()
    .from('balls')
    .select('*')
    .eq('match_id', matchId)
    .eq('cycle_number', cycleNumber)
    .order('seq', { ascending: true });

  if (error) throw new AppError(500, `Database error: ${error.message}`, 'DB_ERROR');
  if (!balls || balls.length === 0) return [];

  const minSeq = balls[0].seq as number;
  const { data: commentaryRows } = await getSupabase()
    .from('commentary')
    .select('seq, text, provider')
    .eq('match_id', matchId)
    .gte('seq', minSeq);

  const commentaryMap = new Map<number, { text: string; provider: string | null }>();
  for (const row of commentaryRows ?? []) {
    commentaryMap.set(row.seq as number, {
      text: row.text as string,
      provider: (row.provider as string | null) ?? null,
    });
  }

  return (balls as BallRecord[]).map((ball) => {
    const entry = commentaryMap.get(ball.seq);
    return {
      ...ball,
      commentary: entry?.text ?? null,
      commentary_provider: entry?.provider ?? null,
    };
  });
}

export interface GetBallsSinceOptions {
  cycleNumber?: number;
  maxRows?: number;
}

export async function getBallsSince(
  matchId: string,
  sinceSeq: number,
  options: GetBallsSinceOptions = {}
): Promise<BallRecord[]> {
  // Fetch balls in ascending seq order without hitting PostgREST's 1000-row cap.
  // When sinceSeq === 0 and cycleNumber is provided, scope to the current cycle so
  // long-running looping demo matches return fast instead of scanning 45k+ old rows.
  const pageSize = 1000;
  const maxRows = options.maxRows ?? 2000;
  const scopeToCycle = sinceSeq === 0 && options.cycleNumber !== undefined;

  const allBalls: BallRecord[] = [];
  let cursor = sinceSeq;
  while (allBalls.length < maxRows) {
    const remaining = maxRows - allBalls.length;
    const limit = Math.min(pageSize, remaining);
    let query = getSupabase()
      .from('balls')
      .select('*')
      .eq('match_id', matchId)
      .gt('seq', cursor)
      .order('seq', { ascending: true })
      .limit(limit);

    if (scopeToCycle) {
      query = query.eq('cycle_number', options.cycleNumber!);
    }

    const { data, error } = await query;
    if (error) throw new AppError(500, `Database error: ${error.message}`, 'DB_ERROR');
    const batch = (data ?? []) as BallRecord[];
    if (batch.length === 0) break;
    allBalls.push(...batch);
    if (batch.length < limit) break;
    cursor = batch[batch.length - 1].seq;
  }

  if (allBalls.length === 0) return [];

  // Fetch commentary strictly for the returned seq range (avoids scanning old cycles)
  const minSeq = allBalls[0].seq;
  const maxSeq = allBalls[allBalls.length - 1].seq;
  const commentaryMap = new Map<number, { text: string; provider: string | null }>();
  let commCursor = minSeq - 1;
  while (commCursor < maxSeq) {
    const { data: commentaryRows, error: commErr } = await getSupabase()
      .from('commentary')
      .select('seq, text, provider')
      .eq('match_id', matchId)
      .gt('seq', commCursor)
      .lte('seq', maxSeq)
      .order('seq', { ascending: true })
      .limit(pageSize);

    if (commErr || !commentaryRows || commentaryRows.length === 0) break;
    for (const row of commentaryRows) {
      commentaryMap.set(row.seq as number, {
        text: row.text as string,
        provider: (row.provider as string | null) ?? null,
      });
    }
    if (commentaryRows.length < pageSize) break;
    commCursor = commentaryRows[commentaryRows.length - 1].seq as number;
  }

  return allBalls.map((ball) => {
    const entry = commentaryMap.get(ball.seq);
    return {
      ...ball,
      commentary: entry?.text ?? null,
      commentary_provider: entry?.provider ?? null,
    };
  });
}

export async function commitBallAtomic(input: CommitBallInput): Promise<CommitBallResult> {
  const { data, error } = await getSupabase().rpc('commit_ball', {
    p_match_id: input.matchId,
    p_innings: input.innings,
    p_over_number: input.overNumber,
    p_ball_number: input.ballNumber,
    p_runs: input.runs,
    p_batter_runs: input.batterRuns,
    p_extra_runs: input.extraRuns,
    p_extra_type: input.extraType,
    p_is_legal: input.isLegal,
    p_is_wicket: input.isWicket,
    p_wicket_type: input.wicketType,
    p_dismissed_batter: input.dismissedBatter,
    p_striker_name: input.strikerName,
    p_non_striker_name: input.nonStrikerName,
    p_bowler_name: input.bowlerName,
    p_batting_team: input.battingTeam,
    p_bowling_team: input.bowlingTeam,
    p_event_label: input.eventLabel,
    p_innings_completed: input.inningsCompleted,
    p_match_completed: input.matchCompleted,
    p_winner_text: input.winnerText,
    p_next_target_runs: input.nextTargetRuns,
  });

  if (error) {
    if (error.message.includes('MATCH_NOT_FOUND')) {
      throw new AppError(404, 'Match not found', 'MATCH_NOT_FOUND');
    }
    throw new AppError(500, `Failed to commit ball: ${error.message}`, 'DB_ERROR');
  }

  const result = data as {
    ball: BallRecord;
    scored_predictions: PredictionResultRecord[];
    over_completed: boolean;
    over_runs: number;
  };

  return {
    ball: result.ball,
    scoredPredictions: result.scored_predictions ?? [],
    overCompleted: Boolean(result.over_completed),
    overRuns: result.over_runs ?? 0,
  };
}

export async function startNewMatchCycle(matchId: string): Promise<MatchRecord> {
  const { data, error } = await getSupabase().rpc('start_new_match_cycle', {
    p_match_id: matchId,
  });
  if (error) throw new AppError(500, `Failed to start new match cycle: ${error.message}`, 'DB_ERROR');
  return data as MatchRecord;
}

export async function saveCommentary(input: {
  matchId: string;
  ballId: string;
  seq: number;
  text: string;
  provider: string;
}): Promise<CommentaryRecord | null> {
  const { data, error } = await getSupabase()
    .from('commentary')
    .upsert(
      {
        match_id: input.matchId,
        ball_id: input.ballId,
        seq: input.seq,
        text: input.text,
        provider: input.provider,
      },
      { onConflict: 'ball_id' }
    )
    .select('*')
    .single();

  if (error) {
    console.warn('[db] failed to persist commentary:', error.message);
    return null;
  }
  return data as CommentaryRecord;
}

export async function submitPredictionAtomic(input: {
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
}): Promise<PredictionRecord> {
  const { data, error } = await getSupabase().rpc('submit_prediction', {
    p_match_id: input.matchId,
    p_user_id: input.userId,
    p_innings: input.innings,
    p_over: input.over,
    p_bucket: input.bucket,
  });

  if (error) {
    if (error.message.includes('MATCH_NOT_FOUND')) {
      throw new AppError(404, 'Match not found', 'MATCH_NOT_FOUND');
    }
    if (error.message.includes('PREDICTION_LOCKED')) {
      throw new AppError(409, 'Prediction locked: target over has already started', 'PREDICTION_LOCKED');
    }
    if (error.message.includes('MATCH_COMPLETED')) {
      throw new AppError(409, 'Predictions are closed because the match has ended', 'MATCH_COMPLETED');
    }
    if (error.message.includes('INVALID_OVER') || error.message.includes('INVALID_INNINGS') || error.message.includes('INVALID_BUCKET')) {
      throw new AppError(400, error.message, 'INVALID_PREDICTION');
    }
    if (error.code === '23505') {
      throw new AppError(409, 'You have already submitted a prediction for this innings and over', 'DUPLICATE_PREDICTION');
    }
    throw new AppError(500, `Failed to submit prediction: ${error.message}`, 'DB_ERROR');
  }

  return data as PredictionRecord;
}

export async function getUserPredictionsForMatch(matchId: string, userId: string): Promise<PredictionRecord[]> {
  const { data: predictions, error } = await getSupabase()
    .from('predictions')
    .select('*')
    .eq('match_id', matchId)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) throw new AppError(500, `Database error: ${error.message}`, 'DB_ERROR');
  if (!predictions || predictions.length === 0) return [];

  const ids = predictions.map((p) => p.id as string);
  const { data: results } = await getSupabase()
    .from('prediction_results')
    .select('*')
    .in('prediction_id', ids);

  const resultMap = new Map<string, PredictionResultRecord>();
  for (const r of (results ?? []) as PredictionResultRecord[]) {
    resultMap.set(r.prediction_id, r);
  }

  return (predictions as PredictionRecord[]).map((p) => ({
    ...p,
    result: resultMap.get(p.id) ?? null,
  }));
}

export async function getMatchLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
  const { data, error } = await getSupabase().rpc('get_match_leaderboard', {
    p_match_id: matchId,
  });

  if (error) throw new AppError(500, `Database error: ${error.message}`, 'DB_ERROR');
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    user_id: String(row.user_id),
    name: String(row.name),
    total_points: Number(row.total_points ?? 0),
    predictions_count: Number(row.predictions_count ?? 0),
    exact_hits: Number(row.exact_hits ?? 0),
    rank: Number(row.rank ?? 0),
  }));
}

export async function getChatMessages(matchId: string, limit = 50): Promise<ChatMessageRecord[]> {
  const { data, error } = await getSupabase()
    .from('chat_messages')
    .select('*')
    .eq('match_id', matchId)
    .eq('moderation_status', 'approved')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw new AppError(500, `Database error: ${error.message}`, 'DB_ERROR');
  return ((data ?? []) as ChatMessageRecord[]).reverse();
}

export async function saveChatMessage(input: {
  matchId: string;
  userId: string;
  userName: string;
  text: string;
}): Promise<ChatMessageRecord> {
  const { data, error } = await getSupabase()
    .from('chat_messages')
    .insert({
      match_id: input.matchId,
      user_id: input.userId,
      user_name: input.userName,
      text: input.text,
      moderation_status: 'approved',
    })
    .select('*')
    .single();

  if (error) throw new AppError(500, `Database error: ${error.message}`, 'DB_ERROR');
  return data as ChatMessageRecord;
}
