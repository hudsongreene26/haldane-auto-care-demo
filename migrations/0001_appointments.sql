-- D1 database: haldane-auto-care-leads (binding DB). Appointment requests (Prompt 06).
-- Apply locally:  npx wrangler d1 migrations apply haldane-auto-care-leads --local
-- Apply remotely (the user, before deploying; Claude Code never runs it):  npx wrangler d1 migrations apply haldane-auto-care-leads --remote
-- Times are ISO 8601 UTC text (lexical order = time order). `day` is the shop's calendar date (America/Chicago).
-- A request is a REQUEST, not a booking: the shop confirms by phone or text.

CREATE TABLE appointments (
  id            INTEGER PRIMARY KEY,
  reference     TEXT    NOT NULL UNIQUE,                 -- work order number "HAC-4F7K2M": crypto random, not sequential
  service       TEXT    NOT NULL,                        -- concern id from site.config.js appointment.concerns
  day           TEXT    NOT NULL,                        -- "YYYY-MM-DD" (shop calendar)
  time          TEXT    NOT NULL,                        -- slot value "07:30" ... "16:00"
  name          TEXT    NOT NULL,
  phone         TEXT    NOT NULL,                        -- 10 digits
  email         TEXT,                                    -- optional
  vehicle       TEXT    NOT NULL,
  note          TEXT,                                    -- optional, plain text, max 500 characters
  consent_at    TEXT    NOT NULL,
  created_at    TEXT    NOT NULL,
  expires_at    TEXT    NOT NULL,                        -- demo: created_at + 24 hours; live: + 12 months
  mode          TEXT    NOT NULL DEFAULT 'demo' CHECK (mode IN ('demo', 'live')),
  status        TEXT    NOT NULL DEFAULT 'new',          -- new | confirmed | cancelled (shop side, later)
  notify_status TEXT    NOT NULL DEFAULT 'pending'       -- set by the notification hook (Prompt 07 fills it in)
);

-- Live (not expired) requests hold their slot; availability and the insert check use this index.
CREATE INDEX idx_appointments_slot ON appointments (day, time, expires_at);
CREATE INDEX idx_appointments_expires_at ON appointments (expires_at);

-- Rate limiting: one row per POST that reached the limiter. key_hash = SHA-256 of (IP_HASH_SALT, shop date, IP), so
-- the key changes every day and the raw IP is never stored. Rows older than 24 hours are deleted by the cleanup cron.
CREATE TABLE rate_events (
  id       INTEGER PRIMARY KEY,
  key_hash TEXT    NOT NULL,
  at       TEXT    NOT NULL
);
CREATE INDEX idx_rate_events_key_at ON rate_events (key_hash, at);
