-- Invite codes: the creator sends a code to the company's group chat and people make their own sign-in.
-- Run AFTER dev_powers.sql. Safe to re-run. Try it on a copy of the project first, not on production.
--
-- Nothing here is readable or writable from the app. The join-org and manage-members functions use these
-- tables with the service role.

BEGIN;

-- One code per organization; a new one replaces the old. expires_at NULL = no end date.
CREATE TABLE IF NOT EXISTS invite_codes (
  org_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z2-9]{8}$'),
  expires_at TIMESTAMPTZ,
  created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Who got in with a code, for the creator's "Joined with a code" list.
CREATE TABLE IF NOT EXISTS invite_joins (
  user_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS invite_joins_org_idx ON invite_joins (org_id, at DESC);

-- Wrong codes, to slow down guessing. Right codes are never counted, so a whole office can join at once.
CREATE TABLE IF NOT EXISTS join_misses (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ip TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS join_misses_ip_idx ON join_misses (ip, at);

ALTER TABLE invite_codes ENABLE ROW LEVEL SECURITY;   -- no policies: only the service role
ALTER TABLE invite_joins ENABLE ROW LEVEL SECURITY;
ALTER TABLE join_misses  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON invite_codes, invite_joins, join_misses FROM anon, authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
