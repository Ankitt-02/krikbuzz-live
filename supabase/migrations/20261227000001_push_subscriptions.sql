-- Optional persistent Web Push subscription storage for multi-instance / restart-safe wicket alerts.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_match ON push_subscriptions (match_id);
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE push_subscriptions TO service_role;
