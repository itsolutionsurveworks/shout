-- Step 2 of 2: run AFTER owner_role_enum.sql and organizations.sql. Safe to re-run.
-- Try it on a copy of the project first, not on production.
--
-- Adds what paid organizations need on top of organizations.sql:
--   * usernames (people sign in with a username; the app turns it into a hidden email)
--   * the 'owner' (creator) role: super-admin of one organization, with its audit log
--   * pending_signups / stripe_events, used only by the Stripe Edge Functions (service role)
--   * stricter rules so admins cannot touch the creator or mint other admins
-- The Stripe webhook creates the organization and the creator's account; nothing here is called by the app
-- except taken_usernames().

BEGIN;

-- ---------------------------------------------------------------------------------------------
-- Usernames and deactivation
-- ---------------------------------------------------------------------------------------------

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS disabled BOOLEAN NOT NULL DEFAULT false;

-- Existing accounts: username = the part of the email before the @ (kristine@shout.com -> kristine),
-- so they keep signing in with the same hidden email.
UPDATE profiles SET username = lower(split_part(email, '@', 1)) WHERE username IS NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM profiles GROUP BY username HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Two accounts share the same username (the part of the email before @). Rename one, then run this again.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_key ON profiles (username);
ALTER TABLE profiles ALTER COLUMN username SET NOT NULL;

-- New usernames: 3-30 characters, lowercase letters, digits, dot, dash, underscore. NOT VALID so any
-- older, shorter username is left alone; the rule applies to every new or changed row.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_username_format') THEN
    ALTER TABLE profiles ADD CONSTRAINT profiles_username_format
      CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,29}$') NOT VALID;
  END IF;
END $$;

-- One creator per organization.
CREATE UNIQUE INDEX IF NOT EXISTS one_owner_per_org ON profiles (org_id) WHERE role = 'owner';

-- ---------------------------------------------------------------------------------------------
-- Organization and billing columns; Stripe plumbing tables
-- ---------------------------------------------------------------------------------------------

ALTER TABLE organizations ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS billing_email TEXT;
ALTER TABLE billing_accounts ADD COLUMN IF NOT EXISTS quantity INT;   -- seats bought

-- A sign-up that has not been paid yet. Holds a bcrypt hash, never the password. Service role only.
CREATE TABLE IF NOT EXISTS pending_signups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_name TEXT NOT NULL,
  org_slug TEXT NOT NULL,
  full_name TEXT NOT NULL,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  billing_email TEXT NOT NULL,
  seats INT NOT NULL CHECK (seats BETWEEN 1 AND 1000),
  ip TEXT,
  stripe_session_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS pending_signups_username_idx ON pending_signups (username);
CREATE INDEX IF NOT EXISTS pending_signups_created_idx ON pending_signups (created_at);

-- Every Stripe event handled, so a retried or replayed event does nothing twice.
CREATE TABLE IF NOT EXISTS stripe_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

ALTER TABLE pending_signups ENABLE ROW LEVEL SECURITY;   -- no policies: only the service role reads or writes
ALTER TABLE stripe_events   ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pending_signups, stripe_events FROM anon, authenticated;

-- Unpaid sign-ups are dropped after 48 hours. Not scheduled by this file; to turn it on (pg_cron, as in
-- chat_images_cleanup.sql):  SELECT cron.schedule('purge-pending-signups', '15 * * * *', $$SELECT purge_pending_signups();$$);
CREATE OR REPLACE FUNCTION purge_pending_signups() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS
$$ DELETE FROM pending_signups WHERE created_at < NOW() - INTERVAL '48 hours' $$;
REVOKE ALL ON FUNCTION purge_pending_signups() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------------------------

-- Creators count as admins everywhere (groups, people, shouting). The rules below add what only they may do.
CREATE OR REPLACE FUNCTION is_admin_role() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT COALESCE(current_role_of_user() IN ('admin', 'owner', 'developer'), false) $$;

CREATE OR REPLACE FUNCTION is_owner() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT COALESCE(current_role_of_user() = 'owner', false) $$;

-- A deactivated account belongs to no organization as far as security goes, so it loses access at once
-- (its sign-in is also banned, but an already issued token would otherwise work for up to an hour).
CREATE OR REPLACE FUNCTION current_org_id() RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT org_id FROM profiles WHERE id = auth.uid() AND NOT disabled $$;

-- Which of these usernames already exist (or are reserved by an unpaid sign-up)? Lets the Members tool
-- pick free ones before creating anything. Usernames are not secret; capped at 200 per call.
CREATE OR REPLACE FUNCTION taken_usernames(names TEXT[]) RETURNS TEXT[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH wanted AS (SELECT DISTINCT lower(n) AS n FROM unnest(names[1:200]) AS n)
  SELECT COALESCE(array_agg(w.n), '{}'::text[]) FROM wanted w
  WHERE EXISTS (SELECT 1 FROM profiles p WHERE p.username = w.n)
     OR EXISTS (SELECT 1 FROM pending_signups s WHERE s.username = w.n AND s.created_at > NOW() - INTERVAL '48 hours')
$$;
REVOKE ALL ON FUNCTION taken_usernames(TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION taken_usernames(TEXT[]) TO authenticated;

-- ---------------------------------------------------------------------------------------------
-- New accounts. NOTE: Supabase Auth saves app metadata AFTER inserting the account, so this rule cannot see an
-- organization or role passed that way. The Edge Functions create the account and then place it (see
-- functions/_shared/accounts.ts). This rule covers accounts made in the dashboard and the metadata-at-insert case.
-- ---------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  new_org UUID;
  new_role user_role := 'receiver';
  role_text TEXT := NEW.raw_app_meta_data->>'role';
  new_username TEXT;
BEGIN
  IF NEW.raw_app_meta_data ? 'org_id' THEN
    new_org := (NEW.raw_app_meta_data->>'org_id')::uuid;
  END IF;
  IF role_text IN ('owner', 'admin', 'sender', 'receiver') THEN
    new_role := role_text::user_role;
  END IF;
  -- Without a username (an account made in the dashboard) it is the part of the email before the @.
  new_username := lower(COALESCE(NULLIF(NEW.raw_app_meta_data->>'username', ''), split_part(NEW.email, '@', 1)));

  INSERT INTO profiles (id, email, full_name, department, role, org_id, username)
  VALUES (NEW.id, NEW.email,
          COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
          COALESCE(NEW.raw_user_meta_data->>'department', 'Unassigned'),
          new_role, new_org, new_username);
  RETURN NEW;
END $$;

-- Invitations are replaced by the creator's Members tool.
DROP TABLE IF EXISTS org_invites;

-- ---------------------------------------------------------------------------------------------
-- Rules for changing profiles
-- ---------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION guard_profile_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NEW.username IS DISTINCT FROM OLD.username OR NEW.disabled IS DISTINCT FROM OLD.disabled THEN
      RAISE EXCEPTION 'Usernames and account status are changed with the creator tools only';
    END IF;
    IF NEW.org_id IS DISTINCT FROM OLD.org_id AND NOT is_developer() THEN
      RAISE EXCEPTION 'Only a developer can move a person to another organization';
    END IF;
    IF NEW.role <> OLD.role THEN
      IF OLD.role = 'developer' OR NEW.role = 'developer' THEN
        RAISE EXCEPTION 'The developer role can only be changed in the Supabase dashboard';
      END IF;
      IF OLD.role = 'owner' OR NEW.role = 'owner' THEN
        RAISE EXCEPTION 'The creator role cannot be changed here';
      END IF;
      IF (OLD.role = 'admin' OR NEW.role = 'admin') AND NOT (is_owner() OR is_developer()) THEN
        RAISE EXCEPTION 'Only the creator can make someone an admin or change an admin';
      END IF;
    END IF;
    -- Only the creator (or a developer) edits the creator's own details.
    IF OLD.role = 'owner' AND OLD.id <> auth.uid() AND NOT is_developer() THEN
      RAISE EXCEPTION 'Only the creator can edit the creator';
    END IF;
    IF NOT is_admin_role()
       AND (NEW.role <> OLD.role OR NEW.department <> OLD.department
            OR NEW.email <> OLD.email OR NEW.full_name <> OLD.full_name) THEN
      RAISE EXCEPTION 'Only admins can change these fields';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Admins edit profiles but can no longer insert or delete them from the app: accounts are created and
-- removed by the Edge Functions (service role), which also remove the sign-in itself.
DROP POLICY IF EXISTS "Admins manage profiles" ON profiles;
DROP POLICY IF EXISTS "Admins update profiles" ON profiles;
CREATE POLICY "Admins update profiles" ON profiles FOR UPDATE TO authenticated
  USING (is_admin_role() AND same_org(org_id)) WITH CHECK (is_admin_role() AND same_org(org_id));

-- ---------------------------------------------------------------------------------------------
-- Audit log: the creator reads every shout of their own organization (developers read all)
-- ---------------------------------------------------------------------------------------------

DROP POLICY IF EXISTS "Read own notifications" ON notifications;
CREATE POLICY "Read own notifications" ON notifications FOR SELECT TO authenticated
  USING (auth.uid() IN (recipient_id, sender_id)
         OR is_developer()
         OR (is_owner() AND org_id = current_org_id()));

COMMIT;

NOTIFY pgrst, 'reload schema';
