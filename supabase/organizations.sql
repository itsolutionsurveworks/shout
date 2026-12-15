-- Organizations and plans: the base for paid tiers. Run once in the Supabase SQL editor, AFTER every
-- other file in this folder. Safe to re-run. Try it on a copy of the project first, not on production.
--
-- What it does
--   * Adds plans, organizations, billing_accounts and org_invites.
--   * Puts every person, group and shout inside one organization (profiles/groups/notifications.org_id).
--   * Rewrites the security policies so nobody can read or shout across organizations.
--   * Enforces the plan on the server: seat limit, group limit, and no shouting once a plan has lapsed.
--   * Puts all existing data into one first organization on the unlimited 'business' plan.
--
-- Roles: 'admin' now means admin of their own organization. 'developer' stays the platform owner,
-- set only in the Supabase dashboard, and sees every organization.
--
-- A person with no organization (org_id NULL) can sign in but sees only their own profile, until a
-- developer assigns one (UPDATE profiles SET org_id = '...' WHERE email = '...' in the SQL editor).
--
-- Not included: Stripe (a webhook function will write organizations and billing_accounts with the
-- service role key), and the history-pruning job at the bottom is created but NOT scheduled.

BEGIN;

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

-- One row per tier. Limits are NULL for "no limit". Edit a row to change a tier without a release.
CREATE TABLE IF NOT EXISTS plans (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  seat_limit INT CHECK (seat_limit > 0),
  history_days INT CHECK (history_days > 0),
  max_groups INT CHECK (max_groups >= 0),
  max_upload_mb INT NOT NULL DEFAULT 5 CHECK (max_upload_mb > 0),
  features JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- Starting values only; ON CONFLICT DO NOTHING keeps any edits you make later.
INSERT INTO plans (key, name, seat_limit, history_days, max_groups, max_upload_mb, features) VALUES
  ('free',     'Free',     5,    30,   3,    5,  '{}'::jsonb),
  ('team',     'Team',     NULL, NULL, NULL, 20, '{"priority_shouts": true}'::jsonb),
  ('business', 'Business', NULL, NULL, NULL, 50, '{"priority_shouts": true, "sso": true, "audit": true}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,48}$'),
  plan_key TEXT NOT NULL DEFAULT 'free' REFERENCES plans(key),
  seat_limit_override INT CHECK (seat_limit_override > 0),   -- a negotiated seat count; beats the plan's
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'canceled')),
  grace_ends_at TIMESTAMPTZ,                                 -- past_due still works until this time
  trial_ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Stripe ids. No client may read or write it: only the webhook (service role, which skips RLS).
CREATE TABLE IF NOT EXISTS billing_accounts (
  org_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  stripe_customer_id TEXT UNIQUE,
  stripe_subscription_id TEXT UNIQUE,
  current_period_end TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT false
);

-- ---------------------------------------------------------------------------------------------
-- Columns on the existing tables (nullable first; filled below)
-- ---------------------------------------------------------------------------------------------

ALTER TABLE profiles      ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES organizations(id) ON DELETE RESTRICT;
ALTER TABLE groups        ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES organizations(id) ON DELETE CASCADE;

-- Invitations. Whoever signs up with an invited email joins that organization with that role
-- (see handle_new_user below). Admins manage their own organization's invitations.
CREATE TABLE IF NOT EXISTS org_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (email = lower(email)),
  role user_role NOT NULL DEFAULT 'receiver' CHECK (role IN ('admin', 'sender', 'receiver')),
  invited_by UUID DEFAULT auth.uid() REFERENCES profiles(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '14 days',
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, email)
);

-- ---------------------------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER, like current_role_of_user, so policies on profiles cannot recurse)
-- ---------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION current_org_id() RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT org_id FROM profiles WHERE id = auth.uid() $$;

CREATE OR REPLACE FUNCTION is_developer() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT COALESCE(current_role_of_user() = 'developer', false) $$;

-- True for rows of the caller's own organization. Developers see every organization.
CREATE OR REPLACE FUNCTION same_org(oid UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT is_developer() OR (oid IS NOT NULL AND oid = current_org_id()) $$;

CREATE OR REPLACE FUNCTION group_in_my_org(gid UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT EXISTS (SELECT 1 FROM groups WHERE id = gid AND same_org(org_id)) $$;

CREATE OR REPLACE FUNCTION user_in_my_org(uid UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT same_org((SELECT org_id FROM profiles WHERE id = uid)) $$;

-- is_admin_role() stays role-based (admin or developer). Policies below add the organization check.

-- ---------------------------------------------------------------------------------------------
-- First organization: everything that exists today moves into it (only when none exists yet)
-- ---------------------------------------------------------------------------------------------

INSERT INTO organizations (name, slug, plan_key)
SELECT 'Default organization', 'default', 'business'
WHERE NOT EXISTS (SELECT 1 FROM organizations);

UPDATE profiles      SET org_id = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE org_id IS NULL;
UPDATE groups        SET org_id = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE org_id IS NULL;
-- The status guard would stamp acknowledged_at = NOW() on every acknowledged row this touches,
-- so it is switched off for the backfill only (the whole file is one transaction).
ALTER TABLE notifications DISABLE TRIGGER notifications_guard;
UPDATE notifications n SET org_id = COALESCE((SELECT p.org_id FROM profiles p WHERE p.id = n.sender_id),
                                             (SELECT id FROM organizations ORDER BY created_at LIMIT 1))
WHERE n.org_id IS NULL;
ALTER TABLE notifications ENABLE TRIGGER notifications_guard;

-- Groups and shouts always belong to an organization. People may briefly have none (see the top).
ALTER TABLE groups        ALTER COLUMN org_id SET NOT NULL;
ALTER TABLE notifications ALTER COLUMN org_id SET NOT NULL;

-- Group names were unique across the whole app; now they are unique inside an organization.
ALTER TABLE groups DROP CONSTRAINT IF EXISTS groups_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS groups_org_name_key ON groups (org_id, name);

CREATE INDEX IF NOT EXISTS profiles_org_idx ON profiles (org_id);
CREATE INDEX IF NOT EXISTS notifications_org_idx ON notifications (org_id, created_at DESC);

-- ---------------------------------------------------------------------------------------------
-- Triggers: fill org_id automatically and enforce the plan
-- ---------------------------------------------------------------------------------------------

-- New accounts: join the invited organization, or the one a developer put in the account's app
-- metadata (users cannot set app metadata themselves). Otherwise no organization yet.
CREATE OR REPLACE FUNCTION handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  inv org_invites%ROWTYPE;
  new_org UUID;
  new_role user_role := 'receiver';
BEGIN
  SELECT * INTO inv FROM org_invites
  WHERE email = lower(NEW.email) AND accepted_at IS NULL AND expires_at > NOW()
  ORDER BY created_at DESC LIMIT 1;

  IF FOUND THEN
    new_org := inv.org_id;
    new_role := inv.role;
    UPDATE org_invites SET accepted_at = NOW() WHERE id = inv.id;
  ELSIF NEW.raw_app_meta_data ? 'org_id' THEN
    new_org := (NEW.raw_app_meta_data->>'org_id')::uuid;
  END IF;

  INSERT INTO profiles (id, email, full_name, department, role, org_id)
  VALUES (NEW.id, NEW.email,
          COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
          COALESCE(NEW.raw_user_meta_data->>'department', 'Unassigned'),
          new_role, new_org);
  RETURN NEW;
END $$;

-- Seat limit: a person cannot be added (or moved) into an organization that is full.
CREATE OR REPLACE FUNCTION check_seat_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE lim INT;
BEGIN
  IF NEW.org_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.org_id IS NOT DISTINCT FROM OLD.org_id THEN RETURN NEW; END IF;
  -- Lock the organization row so two people added at once cannot both take the last seat.
  PERFORM 1 FROM organizations WHERE id = NEW.org_id FOR UPDATE;
  SELECT COALESCE(o.seat_limit_override, p.seat_limit) INTO lim
  FROM organizations o JOIN plans p ON p.key = o.plan_key WHERE o.id = NEW.org_id;
  IF lim IS NOT NULL AND (SELECT count(*) FROM profiles WHERE org_id = NEW.org_id) >= lim THEN
    RAISE EXCEPTION 'Seat limit reached for this plan (% seats)', lim USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS profiles_seat_limit ON profiles;
CREATE TRIGGER profiles_seat_limit BEFORE INSERT OR UPDATE OF org_id ON profiles
  FOR EACH ROW EXECUTE FUNCTION check_seat_limit();

-- Groups take the creator's organization, and stay within the plan's group limit.
CREATE OR REPLACE FUNCTION set_group_org() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE lim INT;
BEGIN
  NEW.org_id := COALESCE(NEW.org_id, current_org_id());
  IF NEW.org_id IS NULL THEN
    RAISE EXCEPTION 'Your account is not part of an organization yet' USING ERRCODE = 'P0001';
  END IF;
  IF auth.uid() IS NOT NULL AND NOT is_developer() AND NEW.org_id <> current_org_id() THEN
    RAISE EXCEPTION 'A group must belong to your own organization' USING ERRCODE = '42501';
  END IF;
  SELECT p.max_groups INTO lim FROM organizations o JOIN plans p ON p.key = o.plan_key WHERE o.id = NEW.org_id;
  IF lim IS NOT NULL AND (SELECT count(*) FROM groups WHERE org_id = NEW.org_id) >= lim THEN
    RAISE EXCEPTION 'Group limit reached for this plan (% groups)', lim USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS groups_set_org ON groups;
CREATE TRIGGER groups_set_org BEFORE INSERT ON groups
  FOR EACH ROW EXECUTE FUNCTION set_group_org();

-- Shouts take the sender's organization. A lapsed plan can still read history but cannot shout.
-- Developers are exempt, like the rate limit, so the Dev panel's test shout keeps working.
-- Named so it runs before shout_rate_limit (BEFORE triggers fire in name order).
CREATE OR REPLACE FUNCTION set_notification_org() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  sender_org UUID;
  sender_role user_role;
  org organizations%ROWTYPE;
BEGIN
  SELECT org_id, role INTO sender_org, sender_role FROM profiles WHERE id = NEW.sender_id;
  NEW.org_id := sender_org;
  IF sender_org IS NULL THEN
    RAISE EXCEPTION 'Your account is not part of an organization yet' USING ERRCODE = 'P0001';
  END IF;
  IF sender_role <> 'developer' THEN
    SELECT * INTO org FROM organizations WHERE id = sender_org;
    IF org.status = 'canceled'
       OR (org.status = 'past_due' AND COALESCE(org.grace_ends_at, '-infinity'::timestamptz) < NOW()) THEN
      RAISE EXCEPTION 'Your organization''s plan is not active. Ask an admin to update billing.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS notifications_org ON notifications;
CREATE TRIGGER notifications_org BEFORE INSERT ON notifications
  FOR EACH ROW EXECUTE FUNCTION set_notification_org();

-- Profiles: nobody but a developer (or the SQL editor) may move a person to another organization.
-- This is the existing guard plus one rule; everything else is unchanged.
CREATE OR REPLACE FUNCTION guard_profile_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NEW.role <> OLD.role AND (OLD.role = 'developer' OR NEW.role = 'developer') THEN
      RAISE EXCEPTION 'The developer role can only be changed in the Supabase dashboard';
    END IF;
    IF NEW.org_id IS DISTINCT FROM OLD.org_id AND NOT is_developer() THEN
      RAISE EXCEPTION 'Only a developer can move a person to another organization';
    END IF;
    IF NOT is_admin_role()
       AND (NEW.role <> OLD.role OR NEW.department <> OLD.department
            OR NEW.email <> OLD.email OR NEW.full_name <> OLD.full_name) THEN
      RAISE EXCEPTION 'Only admins can change these fields';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Same rules as remove_on_my_way.sql, plus: a recipient cannot move a shout to another organization.
CREATE OR REPLACE FUNCTION guard_notification_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.sender_id <> OLD.sender_id OR NEW.recipient_id <> OLD.recipient_id
     OR NEW.message <> OLD.message OR NEW.created_at <> OLD.created_at
     OR NEW.batch_id IS DISTINCT FROM OLD.batch_id
     OR NEW.group_id IS DISTINCT FROM OLD.group_id
     OR NEW.org_id IS DISTINCT FROM OLD.org_id THEN
    RAISE EXCEPTION 'Only status fields may be updated';
  END IF;
  IF NEW.status = 'delivered' AND OLD.status = 'sent' THEN
    NEW.delivered_at := NOW();
  ELSIF NEW.status = 'acknowledged' THEN
    NEW.acknowledged_at := NOW();
    NEW.delivered_at := COALESCE(OLD.delivered_at, NOW());
  ELSIF NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'Invalid status transition';
  END IF;
  RETURN NEW;
END $$;

-- A group's photo may be changed by an admin of its organization, its creator, or a member.
CREATE OR REPLACE FUNCTION can_edit_group_photo(gid UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM groups g
    WHERE g.id = gid
      AND ((is_admin_role() AND same_org(g.org_id))
           OR g.created_by = auth.uid()
           OR EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = g.id AND m.user_id = auth.uid()))
  )
$$;

-- A reply goes only to a person in your organization who has already shouted you.
CREATE OR REPLACE FUNCTION has_shouted_me(other UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT user_in_my_org(other)
          AND EXISTS (SELECT 1 FROM notifications WHERE sender_id = other AND recipient_id = auth.uid()) $$;

-- ---------------------------------------------------------------------------------------------
-- Policies: everything is limited to the caller's organization (developers see all)
-- ---------------------------------------------------------------------------------------------

ALTER TABLE plans            ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations    ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_accounts ENABLE ROW LEVEL SECURITY;   -- no policies: clients never touch it
ALTER TABLE org_invites      ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON billing_accounts FROM anon, authenticated;
REVOKE ALL ON plans, organizations, org_invites FROM anon;
GRANT SELECT, UPDATE ON plans TO authenticated;
GRANT SELECT, UPDATE ON organizations TO authenticated;
GRANT SELECT, INSERT, DELETE ON org_invites TO authenticated;

-- Plans: everyone signed in may read the tiers; only developers edit them.
DROP POLICY IF EXISTS "Authenticated read plans" ON plans;
CREATE POLICY "Authenticated read plans" ON plans FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Developers edit plans" ON plans;
CREATE POLICY "Developers edit plans" ON plans FOR UPDATE TO authenticated
  USING (is_developer()) WITH CHECK (is_developer());

-- Organizations: read your own (with its plan and status); only developers change them.
DROP POLICY IF EXISTS "Read own organization" ON organizations;
CREATE POLICY "Read own organization" ON organizations FOR SELECT TO authenticated USING (same_org(id));
DROP POLICY IF EXISTS "Developers edit organizations" ON organizations;
CREATE POLICY "Developers edit organizations" ON organizations FOR UPDATE TO authenticated
  USING (is_developer()) WITH CHECK (is_developer());

-- Invitations: admins of the organization manage them.
DROP POLICY IF EXISTS "Admins read invites" ON org_invites;
CREATE POLICY "Admins read invites" ON org_invites FOR SELECT TO authenticated
  USING (is_admin_role() AND same_org(org_id));
DROP POLICY IF EXISTS "Admins create invites" ON org_invites;
CREATE POLICY "Admins create invites" ON org_invites FOR INSERT TO authenticated
  WITH CHECK (is_admin_role() AND same_org(org_id));
DROP POLICY IF EXISTS "Admins delete invites" ON org_invites;
CREATE POLICY "Admins delete invites" ON org_invites FOR DELETE TO authenticated
  USING (is_admin_role() AND same_org(org_id));

-- Profiles: your own row, plus the people in your organization.
DROP POLICY IF EXISTS "Authenticated read profiles" ON profiles;
DROP POLICY IF EXISTS "Read own organization profiles" ON profiles;
CREATE POLICY "Read own organization profiles" ON profiles FOR SELECT TO authenticated
  USING (id = auth.uid() OR same_org(org_id));
DROP POLICY IF EXISTS "Admins manage profiles" ON profiles;
CREATE POLICY "Admins manage profiles" ON profiles FOR ALL TO authenticated
  USING (is_admin_role() AND same_org(org_id)) WITH CHECK (is_admin_role() AND same_org(org_id));
-- "Users update own presence" is unchanged; guard_profile_update stops them changing role or org.

-- Groups and members.
DROP POLICY IF EXISTS "Authenticated read groups" ON groups;
DROP POLICY IF EXISTS "Read own organization groups" ON groups;
CREATE POLICY "Read own organization groups" ON groups FOR SELECT TO authenticated USING (same_org(org_id));
DROP POLICY IF EXISTS "Admins manage groups" ON groups;
CREATE POLICY "Admins manage groups" ON groups FOR ALL TO authenticated
  USING (is_admin_role() AND same_org(org_id)) WITH CHECK (is_admin_role() AND same_org(org_id));
-- "Group people update photo" keeps its policy; it calls can_edit_group_photo, now organization-aware.

DROP POLICY IF EXISTS "Authenticated read members" ON group_members;
DROP POLICY IF EXISTS "Read own organization members" ON group_members;
CREATE POLICY "Read own organization members" ON group_members FOR SELECT TO authenticated
  USING (group_in_my_org(group_id));
DROP POLICY IF EXISTS "Admins manage members" ON group_members;
CREATE POLICY "Admins manage members" ON group_members FOR ALL TO authenticated
  USING (is_admin_role() AND group_in_my_org(group_id))
  WITH CHECK (is_admin_role() AND group_in_my_org(group_id) AND user_in_my_org(user_id));

-- Shouts: sender and recipient (and any group) must be in the sender's organization.
-- Developers are included in the sender check, as in developer_role_admin.sql.
DROP POLICY IF EXISTS "Senders create notifications" ON notifications;
CREATE POLICY "Senders create notifications" ON notifications FOR INSERT TO authenticated
  WITH CHECK (sender_id = auth.uid() AND status = 'sent'
              AND (is_admin_role() OR current_role_of_user() = 'sender')
              AND user_in_my_org(recipient_id)
              AND (group_id IS NULL OR group_in_my_org(group_id)));
DROP POLICY IF EXISTS "Reply to a shout received" ON notifications;
CREATE POLICY "Reply to a shout received" ON notifications FOR INSERT TO authenticated
  WITH CHECK (sender_id = auth.uid() AND status = 'sent' AND group_id IS NULL
              AND has_shouted_me(recipient_id));
-- "Read own notifications" (own shouts, plus everything for developers) and
-- "Recipients update status" are unchanged.

-- Live updates for plan and status changes, so the app can react without a restart.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                 WHERE pubname = 'supabase_realtime' AND tablename = 'organizations') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE organizations;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------
-- History pruning for plans with history_days. Created but NOT scheduled: it deletes messages for good.
-- To turn it on once you have decided (needs pg_cron, as in chat_images_cleanup.sql):
--   SELECT cron.schedule('prune-org-history', '30 16 * * *', $$SELECT prune_org_history();$$);
-- ---------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION prune_org_history() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM notifications n
  USING organizations o JOIN plans p ON p.key = o.plan_key
  WHERE n.org_id = o.id AND p.history_days IS NOT NULL
    AND n.created_at < NOW() - make_interval(days => p.history_days);
$$;
REVOKE ALL ON FUNCTION prune_org_history() FROM PUBLIC, anon, authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
