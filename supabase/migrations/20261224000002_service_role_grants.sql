-- Grant schema and table privileges explicitly for Supabase PostgREST roles
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- Public read-only access governed by RLS policies (users & predictions have no anon policies)
GRANT SELECT ON TABLE matches, innings, balls, commentary, chat_messages, prediction_results TO anon, authenticated;

-- Ensure future tables created in public also grant access to service_role
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
