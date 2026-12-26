import { z } from 'zod';

export type UserRole = 'fan' | 'admin';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export type ExtraType = 'none' | 'wide' | 'noball' | 'bye' | 'legbye';
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped';
export type PredictionBucket = '0-5' | '6-10' | '11+';
export type MatchStatus = 'upcoming' | 'live' | 'innings_break' | 'completed';
export type BattingPhase = 'powerplay' | 'middle' | 'death';

export interface MatchRecord {
  id: string;
  title: string;
  venue: string;
  format: string;
  overs_per_innings: number;
  team_a: string;
  team_a_short: string;
  team_b: string;
  team_b_short: string;
  status: MatchStatus;
  is_demo: boolean;
  cycle_number: number;
  current_innings: number;
  last_seq: number;
  winner_text: string | null;
  simulator_enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface InningsRecord {
  id: string;
  match_id: string;
  cycle_number: number;
  innings_number: number;
  batting_team: string;
  bowling_team: string;
  total_runs: number;
  wickets: number;
  legal_balls: number;
  extras: number;
  target_runs: number | null;
  status: 'in_progress' | 'completed';
  summary: string[] | null;
  created_at: string;
  updated_at: string;
}

export interface BallRecord {
  id: string;
  match_id: string;
  cycle_number: number;
  seq: number;
  innings: number;
  over_number: number;
  ball_number: number;
  runs: number;
  batter_runs: number;
  extra_runs: number;
  extra_type: ExtraType;
  is_legal: boolean;
  is_wicket: boolean;
  wicket_type: WicketType | null;
  dismissed_batter: string | null;
  striker_name: string;
  non_striker_name: string;
  bowler_name: string;
  batting_team: string;
  bowling_team: string;
  event_label: string;
  created_at: string;
  commentary?: string | null;
  commentary_provider?: string | null;
}

export interface CommentaryRecord {
  id: string;
  match_id: string;
  ball_id: string;
  seq: number;
  text: string;
  provider: string;
  created_at: string;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  overs: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
}

export interface InningsScoreboard {
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  targetRuns: number | null;
  requiredRuns: number | null;
  requiredRunRate: number | null;
  status: 'in_progress' | 'completed';
  batters: BatterStats[];
  bowlers: BowlerStats[];
  currentStriker: string | null;
  currentNonStriker: string | null;
  isFreeHit: boolean;
  phase: BattingPhase;
  currentOverBalls: BallRecord[];
  lastOverRuns: number | null;
  lastOverNumber: number | null;
  summary: string[] | null;
  summaryProvider?: 'gemini' | 'fallback' | null;
}

export interface MatchScoreboard {
  match: MatchRecord;
  innings: InningsScoreboard[];
  activeInnings: InningsScoreboard | null;
  nextOpenOver: number | null;
  currentOverStarted: boolean;
  recentBalls: BallRecord[];
  topScorer: BatterStats | null;
  topWicketTaker: BowlerStats | null;
}

export interface PredictionRecord {
  id: string;
  match_id: string;
  cycle_number: number;
  user_id: string;
  innings: number;
  over_number: number;
  bucket: PredictionBucket;
  status: 'pending' | 'scored';
  created_at: string;
  result?: PredictionResultRecord | null;
}

export interface PredictionResultRecord {
  id: string;
  prediction_id: string;
  match_id: string;
  cycle_number: number;
  user_id: string;
  innings: number;
  over_number: number;
  predicted_bucket: PredictionBucket;
  actual_bucket: PredictionBucket;
  actual_runs: number;
  points: 0 | 3 | 10;
  scored_at: string;
}

export interface LeaderboardEntry {
  user_id: string;
  name: string;
  total_points: number;
  predictions_count: number;
  exact_hits: number;
  rank: number;
}

export interface ChatMessageRecord {
  id: string;
  match_id: string;
  user_id: string;
  user_name: string;
  text: string;
  moderation_status: 'approved' | 'blocked';
  created_at: string;
}

export type WsMessage =
  | { type: 'ball'; seq: number; data: BallRecord }
  | { type: 'commentary'; seq: number; data: { match_id: string; ball_id: string; seq: number; text: string; provider: string } }
  | { type: 'chat'; data: ChatMessageRecord }
  | { type: 'prediction_scored'; data: { innings: number; over_number: number; actual_runs: number; actual_bucket: PredictionBucket; count: number } }
  | { type: 'cycle_reset'; data: { cycle_number: number; match_id: string } }
  | { type: 'summary'; data: { innings_number: number; summary: string[]; provider?: 'gemini' | 'fallback' } }
  | { type: 'error'; message: string };

export const signupSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(80),
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(1).max(128),
});

export const predictionBucketSchema = z.enum(['0-5', '6-10', '11+']);

export const createPredictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(50),
  bucket: predictionBucketSchema,
});

export const createChatSchema = z.object({
  text: z.string().trim().min(1).max(500),
});

export const askMatchSchema = z.object({
  question: z.string().trim().min(2).max(300),
});

export const simulateActionSchema = z
  .object({
    action: z.enum(['start', 'stop', 'step', 'reset']).optional(),
  })
  .optional();
