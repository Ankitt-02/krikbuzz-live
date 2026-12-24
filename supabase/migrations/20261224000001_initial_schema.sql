-- Krikbuzz Live Initial Schema Migration
-- Persistent source of truth for users, matches, innings, balls, predictions,
-- prediction_results, chat_messages, and commentary.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (lower(email));

-- 2. Matches
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  venue TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT 'T20',
  overs_per_innings INTEGER NOT NULL DEFAULT 20 CHECK (overs_per_innings BETWEEN 1 AND 50),
  team_a TEXT NOT NULL,
  team_a_short TEXT NOT NULL,
  team_b TEXT NOT NULL,
  team_b_short TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('upcoming', 'live', 'innings_break', 'completed')),
  is_demo BOOLEAN NOT NULL DEFAULT false,
  cycle_number INTEGER NOT NULL DEFAULT 1 CHECK (cycle_number >= 1),
  current_innings INTEGER NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2)),
  last_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  winner_text TEXT,
  simulator_enabled BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Innings
CREATE TABLE IF NOT EXISTS innings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle_number INTEGER NOT NULL DEFAULT 1 CHECK (cycle_number >= 1),
  innings_number INTEGER NOT NULL CHECK (innings_number IN (1, 2)),
  batting_team TEXT NOT NULL,
  bowling_team TEXT NOT NULL,
  total_runs INTEGER NOT NULL DEFAULT 0 CHECK (total_runs >= 0),
  wickets INTEGER NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10),
  legal_balls INTEGER NOT NULL DEFAULT 0 CHECK (legal_balls >= 0),
  extras INTEGER NOT NULL DEFAULT 0 CHECK (extras >= 0),
  target_runs INTEGER CHECK (target_runs IS NULL OR target_runs >= 1),
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
  summary TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, cycle_number, innings_number)
);

CREATE INDEX IF NOT EXISTS idx_innings_match_cycle ON innings (match_id, cycle_number, innings_number);

-- 4. Balls (monotonically increasing seq within each match, never reset across demo loops)
CREATE TABLE IF NOT EXISTS balls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle_number INTEGER NOT NULL DEFAULT 1 CHECK (cycle_number >= 1),
  seq INTEGER NOT NULL CHECK (seq >= 1),
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number INTEGER NOT NULL CHECK (over_number >= 1),
  ball_number INTEGER NOT NULL CHECK (ball_number BETWEEN 0 AND 6),
  runs INTEGER NOT NULL DEFAULT 0 CHECK (runs >= 0 AND runs <= 7),
  batter_runs INTEGER NOT NULL DEFAULT 0 CHECK (batter_runs >= 0 AND batter_runs <= 6),
  extra_runs INTEGER NOT NULL DEFAULT 0 CHECK (extra_runs >= 0 AND extra_runs <= 5),
  extra_type TEXT NOT NULL DEFAULT 'none' CHECK (extra_type IN ('none', 'wide', 'noball', 'bye', 'legbye')),
  is_legal BOOLEAN NOT NULL DEFAULT true,
  is_wicket BOOLEAN NOT NULL DEFAULT false,
  wicket_type TEXT CHECK (wicket_type IS NULL OR wicket_type IN ('bowled', 'caught', 'lbw', 'run_out', 'stumped')),
  dismissed_batter TEXT,
  striker_name TEXT NOT NULL,
  non_striker_name TEXT NOT NULL,
  bowler_name TEXT NOT NULL,
  batting_team TEXT NOT NULL,
  bowling_team TEXT NOT NULL,
  event_label TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq ASC);
CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_innings_over ON balls (match_id, cycle_number, innings, over_number);

-- 5. Commentary (asynchronously populated, never blocks ball persistence/broadcast)
CREATE TABLE IF NOT EXISTS commentary (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  ball_id UUID NOT NULL UNIQUE REFERENCES balls(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  text TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'gemini',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_commentary_match_seq ON commentary (match_id, seq DESC);

-- 6. Predictions
CREATE TABLE IF NOT EXISTS predictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle_number INTEGER NOT NULL DEFAULT 1 CHECK (cycle_number >= 1),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number INTEGER NOT NULL CHECK (over_number >= 1),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scored')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, cycle_number, user_id, innings, over_number)
);

CREATE INDEX IF NOT EXISTS idx_predictions_lookup ON predictions (match_id, cycle_number, innings, over_number, status);
CREATE INDEX IF NOT EXISTS idx_predictions_user ON predictions (match_id, user_id, created_at DESC);

-- 7. Prediction Results
CREATE TABLE IF NOT EXISTS prediction_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prediction_id UUID NOT NULL UNIQUE REFERENCES predictions(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle_number INTEGER NOT NULL DEFAULT 1 CHECK (cycle_number >= 1),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number INTEGER NOT NULL CHECK (over_number >= 1),
  predicted_bucket TEXT NOT NULL CHECK (predicted_bucket IN ('0-5', '6-10', '11+')),
  actual_bucket TEXT NOT NULL CHECK (actual_bucket IN ('0-5', '6-10', '11+')),
  actual_runs INTEGER NOT NULL CHECK (actual_runs >= 0),
  points INTEGER NOT NULL CHECK (points IN (0, 3, 10)),
  scored_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_prediction_results_match_user ON prediction_results (match_id, user_id);

-- 8. Chat Messages
CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name TEXT NOT NULL,
  text TEXT NOT NULL CHECK (char_length(trim(text)) BETWEEN 1 AND 500),
  moderation_status TEXT NOT NULL DEFAULT 'approved' CHECK (moderation_status IN ('approved', 'blocked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_match_created ON chat_messages (match_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_rate_limit ON chat_messages (user_id, created_at DESC);

-- Helper: bucket classification
CREATE OR REPLACE FUNCTION run_bucket_for_runs(p_runs INTEGER)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_runs <= 5 THEN '0-5'
    WHEN p_runs <= 10 THEN '6-10'
    ELSE '11+'
  END;
$$;

-- Helper: prediction points
CREATE OR REPLACE FUNCTION prediction_points(p_predicted TEXT, p_actual TEXT)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_predicted = p_actual THEN 10
    WHEN (p_predicted = '0-5' AND p_actual = '6-10')
      OR (p_predicted = '6-10' AND p_actual IN ('0-5', '11+'))
      OR (p_predicted = '11+' AND p_actual = '6-10') THEN 3
    ELSE 0
  END;
$$;

-- Atomic RPC: submit a prediction safely with row-level locking on matches
CREATE OR REPLACE FUNCTION submit_prediction(
  p_match_id TEXT,
  p_user_id UUID,
  p_innings INTEGER,
  p_over INTEGER,
  p_bucket TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match matches%ROWTYPE;
  v_innings innings%ROWTYPE;
  v_current_over INTEGER;
  v_over_started BOOLEAN;
  v_min_open_over INTEGER;
  v_prediction predictions%ROWTYPE;
BEGIN
  IF p_bucket NOT IN ('0-5', '6-10', '11+') THEN
    RAISE EXCEPTION 'INVALID_BUCKET' USING ERRCODE = '22023';
  END IF;

  IF p_innings NOT IN (1, 2) THEN
    RAISE EXCEPTION 'INVALID_INNINGS' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_match
  FROM matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MATCH_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_over < 1 OR p_over > v_match.overs_per_innings THEN
    RAISE EXCEPTION 'INVALID_OVER' USING ERRCODE = '22023';
  END IF;

  IF p_innings < v_match.current_innings THEN
    RAISE EXCEPTION 'PREDICTION_LOCKED' USING ERRCODE = 'P0001';
  END IF;

  IF v_match.status = 'completed' THEN
    RAISE EXCEPTION 'MATCH_COMPLETED' USING ERRCODE = 'P0001';
  END IF;

  IF p_innings = v_match.current_innings THEN
    SELECT * INTO v_innings
    FROM innings
    WHERE match_id = p_match_id
      AND cycle_number = v_match.cycle_number
      AND innings_number = p_innings
    FOR SHARE;

    IF FOUND THEN
      IF v_innings.status = 'completed' THEN
        RAISE EXCEPTION 'PREDICTION_LOCKED' USING ERRCODE = 'P0001';
      END IF;
      v_current_over := (v_innings.legal_balls / 6) + 1;
      SELECT EXISTS (
        SELECT 1 FROM balls
        WHERE match_id = p_match_id
          AND cycle_number = v_match.cycle_number
          AND innings = p_innings
          AND over_number = v_current_over
      ) INTO v_over_started;

      v_min_open_over := CASE WHEN v_over_started THEN v_current_over + 1 ELSE v_current_over END;
      IF p_over < v_min_open_over THEN
        RAISE EXCEPTION 'PREDICTION_LOCKED' USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  INSERT INTO predictions (match_id, cycle_number, user_id, innings, over_number, bucket, status)
  VALUES (p_match_id, v_match.cycle_number, p_user_id, p_innings, p_over, p_bucket, 'pending')
  RETURNING * INTO v_prediction;

  RETURN to_jsonb(v_prediction);
END;
$$;

-- Atomic RPC: commit a ball, update innings/match state, and score any completed over
CREATE OR REPLACE FUNCTION commit_ball(
  p_match_id TEXT,
  p_innings INTEGER,
  p_over_number INTEGER,
  p_ball_number INTEGER,
  p_runs INTEGER,
  p_batter_runs INTEGER,
  p_extra_runs INTEGER,
  p_extra_type TEXT,
  p_is_legal BOOLEAN,
  p_is_wicket BOOLEAN,
  p_wicket_type TEXT,
  p_dismissed_batter TEXT,
  p_striker_name TEXT,
  p_non_striker_name TEXT,
  p_bowler_name TEXT,
  p_batting_team TEXT,
  p_bowling_team TEXT,
  p_event_label TEXT,
  p_innings_completed BOOLEAN DEFAULT false,
  p_match_completed BOOLEAN DEFAULT false,
  p_winner_text TEXT DEFAULT NULL,
  p_next_target_runs INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match matches%ROWTYPE;
  v_next_seq INTEGER;
  v_ball balls%ROWTYPE;
  v_over_runs INTEGER;
  v_actual_bucket TEXT;
  v_scored_results JSONB := '[]'::JSONB;
  v_over_legal_balls INTEGER;
BEGIN
  SELECT * INTO v_match
  FROM matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MATCH_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_next_seq := v_match.last_seq + 1;

  INSERT INTO balls (
    match_id, cycle_number, seq, innings, over_number, ball_number,
    runs, batter_runs, extra_runs, extra_type, is_legal, is_wicket,
    wicket_type, dismissed_batter, striker_name, non_striker_name,
    bowler_name, batting_team, bowling_team, event_label
  )
  VALUES (
    p_match_id, v_match.cycle_number, v_next_seq, p_innings, p_over_number, p_ball_number,
    p_runs, p_batter_runs, p_extra_runs, p_extra_type, p_is_legal, p_is_wicket,
    p_wicket_type, p_dismissed_batter, p_striker_name, p_non_striker_name,
    p_bowler_name, p_batting_team, p_bowling_team, p_event_label
  )
  RETURNING * INTO v_ball;

  -- Upsert & update innings counters
  INSERT INTO innings (
    match_id, cycle_number, innings_number, batting_team, bowling_team,
    total_runs, wickets, legal_balls, extras, status
  )
  VALUES (
    p_match_id, v_match.cycle_number, p_innings, p_batting_team, p_bowling_team,
    p_runs,
    CASE WHEN p_is_wicket THEN 1 ELSE 0 END,
    CASE WHEN p_is_legal THEN 1 ELSE 0 END,
    p_extra_runs,
    CASE WHEN p_innings_completed THEN 'completed' ELSE 'in_progress' END
  )
  ON CONFLICT (match_id, cycle_number, innings_number)
  DO UPDATE SET
    total_runs = innings.total_runs + p_runs,
    wickets = LEAST(10, innings.wickets + CASE WHEN p_is_wicket THEN 1 ELSE 0 END),
    legal_balls = innings.legal_balls + CASE WHEN p_is_legal THEN 1 ELSE 0 END,
    extras = innings.extras + p_extra_runs,
    status = CASE WHEN p_innings_completed THEN 'completed' ELSE innings.status END,
    updated_at = now();

  -- If innings 1 completed, ensure innings 2 row exists with target
  IF p_innings_completed AND p_innings = 1 AND p_next_target_runs IS NOT NULL THEN
    INSERT INTO innings (
      match_id, cycle_number, innings_number, batting_team, bowling_team, target_runs, status
    )
    VALUES (
      p_match_id, v_match.cycle_number, 2, p_bowling_team, p_batting_team, p_next_target_runs, 'in_progress'
    )
    ON CONFLICT (match_id, cycle_number, innings_number)
    DO UPDATE SET target_runs = EXCLUDED.target_runs, updated_at = now();
  END IF;

  -- Advance match metadata
  UPDATE matches
  SET
    last_seq = v_next_seq,
    current_innings = CASE
      WHEN p_innings_completed AND p_innings = 1 AND NOT p_match_completed THEN 2
      ELSE current_innings
    END,
    status = CASE
      WHEN p_match_completed THEN 'completed'
      ELSE 'live'
    END,
    winner_text = CASE WHEN p_match_completed THEN p_winner_text ELSE winner_text END,
    updated_at = now()
  WHERE id = p_match_id;

  -- Check whether this over is completed (6 legal deliveries OR innings ended during this over)
  SELECT COALESCE(COUNT(*) FILTER (WHERE is_legal), 0), COALESCE(SUM(runs), 0)
  INTO v_over_legal_balls, v_over_runs
  FROM balls
  WHERE match_id = p_match_id
    AND cycle_number = v_match.cycle_number
    AND innings = p_innings
    AND over_number = p_over_number;

  IF (p_is_legal AND v_over_legal_balls >= 6) OR p_innings_completed THEN
    v_actual_bucket := run_bucket_for_runs(v_over_runs);

    WITH scored AS (
      UPDATE predictions pr
      SET status = 'scored'
      WHERE pr.match_id = p_match_id
        AND pr.cycle_number = v_match.cycle_number
        AND pr.innings = p_innings
        AND pr.over_number = p_over_number
        AND pr.status = 'pending'
      RETURNING pr.*
    ),
    inserted AS (
      INSERT INTO prediction_results (
        prediction_id, match_id, cycle_number, user_id, innings, over_number,
        predicted_bucket, actual_bucket, actual_runs, points
      )
      SELECT
        s.id, s.match_id, s.cycle_number, s.user_id, s.innings, s.over_number,
        s.bucket, v_actual_bucket, v_over_runs, prediction_points(s.bucket, v_actual_bucket)
      FROM scored s
      ON CONFLICT (prediction_id) DO NOTHING
      RETURNING *
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(inserted)), '[]'::JSONB)
    INTO v_scored_results
    FROM inserted;
  END IF;

  RETURN jsonb_build_object(
    'ball', to_jsonb(v_ball),
    'scored_predictions', v_scored_results,
    'over_completed', (p_is_legal AND v_over_legal_balls >= 6) OR p_innings_completed,
    'over_runs', v_over_runs
  );
END;
$$;

-- Atomic RPC: advance demo match to a fresh cycle while preserving monotonic seq
CREATE OR REPLACE FUNCTION start_new_match_cycle(p_match_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match matches%ROWTYPE;
BEGIN
  SELECT * INTO v_match
  FROM matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MATCH_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  UPDATE matches
  SET
    cycle_number = cycle_number + 1,
    current_innings = 1,
    status = 'live',
    winner_text = NULL,
    updated_at = now()
  WHERE id = p_match_id
  RETURNING * INTO v_match;

  INSERT INTO innings (
    match_id, cycle_number, innings_number, batting_team, bowling_team, status
  )
  VALUES (
    p_match_id, v_match.cycle_number, 1, v_match.team_a, v_match.team_b, 'in_progress'
  )
  ON CONFLICT (match_id, cycle_number, innings_number) DO NOTHING;

  RETURN to_jsonb(v_match);
END;
$$;

-- RPC: Leaderboard per match
CREATE OR REPLACE FUNCTION get_match_leaderboard(p_match_id TEXT)
RETURNS TABLE (
  user_id UUID,
  name TEXT,
  total_points BIGINT,
  predictions_count BIGINT,
  exact_hits BIGINT,
  rank BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    u.id AS user_id,
    u.name,
    COALESCE(SUM(pr.points), 0)::BIGINT AS total_points,
    COUNT(pr.id)::BIGINT AS predictions_count,
    COUNT(pr.id) FILTER (WHERE pr.points = 10)::BIGINT AS exact_hits,
    RANK() OVER (ORDER BY COALESCE(SUM(pr.points), 0) DESC, COUNT(pr.id) FILTER (WHERE pr.points = 10) DESC, u.created_at ASC)::BIGINT AS rank
  FROM users u
  INNER JOIN prediction_results pr ON pr.user_id = u.id AND pr.match_id = p_match_id
  GROUP BY u.id, u.name, u.created_at
  ORDER BY total_points DESC, exact_hits DESC, u.created_at ASC
  LIMIT 50;
$$;

-- Enable Row Level Security across all tables
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE innings ENABLE ROW LEVEL SECURITY;
ALTER TABLE balls ENABLE ROW LEVEL SECURITY;
ALTER TABLE commentary ENABLE ROW LEVEL SECURITY;
ALTER TABLE predictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE prediction_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;

-- Public read-only policies for non-sensitive live match data
DROP POLICY IF EXISTS matches_public_read ON matches;
CREATE POLICY matches_public_read ON matches FOR SELECT USING (true);

DROP POLICY IF EXISTS innings_public_read ON innings;
CREATE POLICY innings_public_read ON innings FOR SELECT USING (true);

DROP POLICY IF EXISTS balls_public_read ON balls;
CREATE POLICY balls_public_read ON balls FOR SELECT USING (true);

DROP POLICY IF EXISTS commentary_public_read ON commentary;
CREATE POLICY commentary_public_read ON commentary FOR SELECT USING (true);

DROP POLICY IF EXISTS chat_public_read ON chat_messages;
CREATE POLICY chat_public_read ON chat_messages FOR SELECT USING (moderation_status = 'approved');

DROP POLICY IF EXISTS prediction_results_public_read ON prediction_results;
CREATE POLICY prediction_results_public_read ON prediction_results FOR SELECT USING (true);

-- users and predictions intentionally have no anon policies; backend accesses them with service_role only.

-- Revoke public execution on mutating SECURITY DEFINER functions; keep executable by service_role only.
REVOKE ALL ON FUNCTION submit_prediction(TEXT, UUID, INTEGER, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION submit_prediction(TEXT, UUID, INTEGER, INTEGER, TEXT) TO service_role;

REVOKE ALL ON FUNCTION commit_ball(TEXT, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT, BOOLEAN, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION commit_ball(TEXT, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT, BOOLEAN, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION start_new_match_cycle(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION start_new_match_cycle(TEXT) TO service_role;

REVOKE ALL ON FUNCTION get_match_leaderboard(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION get_match_leaderboard(TEXT) TO service_role;

-- Seed the always-live demo match (idempotent)
INSERT INTO matches (
  id, title, venue, format, overs_per_innings,
  team_a, team_a_short, team_b, team_b_short,
  status, is_demo, cycle_number, current_innings, last_seq, simulator_enabled
)
VALUES (
  'demo',
  'Mumbai Mavericks vs Bengaluru Strikers',
  'Wankhede Stadium, Mumbai',
  'T20',
  20,
  'Mumbai Mavericks',
  'MUM',
  'Bengaluru Strikers',
  'BLR',
  'live',
  true,
  1,
  1,
  0,
  true
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO innings (match_id, cycle_number, innings_number, batting_team, bowling_team, status)
VALUES ('demo', 1, 1, 'Mumbai Mavericks', 'Bengaluru Strikers', 'in_progress')
ON CONFLICT (match_id, cycle_number, innings_number) DO NOTHING;
