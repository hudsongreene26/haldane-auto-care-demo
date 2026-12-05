-- Prompt 09: two kinds of rate-limit rows (see src/worker/lib/rate-limit.js).
--   'counted'  a POST that passed validation and reached the Turnstile check or the save (5 per 10 min, 20 per day)
--   'any'      every POST, valid or not (generous cap: 60 per 10 min), so bots cannot hammer validation for free
-- Existing rows were all counted attempts. Same key_hash (salted daily IP hash) and the same 24-hour cleanup.
ALTER TABLE rate_events ADD COLUMN kind TEXT NOT NULL DEFAULT 'counted' CHECK (kind IN ('counted', 'any'));
DROP INDEX idx_rate_events_key_at;
CREATE INDEX idx_rate_events_key_kind_at ON rate_events (key_hash, kind, at);
