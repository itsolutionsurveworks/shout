-- The developer as platform owner, and "Shout support". Run AFTER owner_role_enum.sql, organizations.sql
-- and billing.sql. Safe to re-run. Try it on a copy of the project first, not on production.
--
-- After this file, do NOT run the older role files again (developer_role*.sql, audit_dev_only.sql,
-- receiver_replies.sql, remove_on_my_way.sql, organizations.sql, billing.sql): they would undo parts of it.
--
-- What changes
--   * The developer can suspend an organization (shouting stops; signing in and reading still work).
--   * The developer can shout anyone; anyone can shout the developer ("Shout support").
--   * The developer reads messages directly only in their own organization. Other organizations' messages
--     are read through the dev-admin function, which records it.
--   * Only a developer edits a developer; developer accounts take no seat.
--   * Creator handover, a record of the developer's actions, and muting a person from support.

BEGIN;

ALTER TABLE organizations ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;

-- ---------------------------------------------------------------------------------------------
-- The record of what the developer did. Written only by the server; read only by developers.
-- ---------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS dev_actions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  org_id UUID,          -- no foreign key: the record outlives a deleted organization
  org_name TEXT,
  target TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE dev_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dev_actions FROM anon, authenticated;
GRANT SELECT ON dev_actions TO authenticated;
DROP POLICY IF EXISTS "Developers read their record" ON dev_actions;
CREATE POLICY "Developers read their record" ON dev_actions FOR SELECT TO authenticated USING (is_developer());

-- People who may no longer shout the developer.
CREATE TABLE IF NOT EXISTS dev_mutes (
  user_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE dev_mutes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dev_mutes FROM anon;
GRANT SELECT, INSERT, DELETE ON dev_mutes TO authenticated;
DROP POLICY IF EXISTS "Developers mute people" ON dev_mutes;
CREATE POLICY "Developers mute people" ON dev_mutes FOR ALL TO authenticated
  USING (is_developer()) WITH CHECK (is_developer());

-- ---------------------------------------------------------------------------------------------
-- Helpers. "Own organization" here means the real one, even for a developer (who otherwise sees all).
-- ---------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION in_own_org(uid UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT EXISTS (SELECT 1 FROM profiles WHERE id = uid AND org_id = current_org_id()) $$;

CREATE OR REPLACE FUNCTION group_in_own_org(gid UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT EXISTS (SELECT 1 FROM groups WHERE id = gid AND org_id = current_org_id()) $$;

CREATE OR REPLACE FUNCTION is_developer_account(uid UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT EXISTS (SELECT 1 FROM profiles WHERE id = uid AND role = 'developer') $$;

CREATE OR REPLACE FUNCTION same_org_as_group(gid UUID, uid UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT EXISTS (SELECT 1 FROM groups g JOIN profiles p ON p.org_id = g.org_id WHERE g.id = gid AND p.id = uid) $$;

-- The name and photo of the developers, for people in other organizations (who cannot read their
-- profiles). The first one is "Shout support". Nothing else about the account is given out.
CREATE OR REPLACE FUNCTION developer_cards() RETURNS TABLE (id UUID, full_name TEXT, avatar_url TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.full_name, p.avatar_url FROM profiles p
  WHERE p.role = 'developer' AND NOT p.disabled AND current_org_id() IS NOT NULL
  ORDER BY p.created_at, p.id
$$;
REVOKE ALL ON FUNCTION developer_cards() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION developer_cards() TO authenticated;

-- ---------------------------------------------------------------------------------------------
-- Shouting
-- ---------------------------------------------------------------------------------------------

-- Senders and up shout their own organization; the developer may also shout one person anywhere.
DROP POLICY IF EXISTS "Senders create notifications" ON notifications;
CREATE POLICY "Senders create notifications" ON notifications FOR INSERT TO authenticated
  WITH CHECK (sender_id = auth.uid() AND status = 'sent'
              AND (is_admin_role() OR current_role_of_user() = 'sender')
              AND (in_own_org(recipient_id) OR (is_developer() AND group_id IS NULL))
              AND (group_id IS NULL OR group_in_own_org(group_id)));

-- Anyone signed in (receivers too) may shout the developer, one person at a time.
DROP POLICY IF EXISTS "Shout support" ON notifications;
CREATE POLICY "Shout support" ON notifications FOR INSERT TO authenticated
  WITH CHECK (sender_id = auth.uid() AND status = 'sent' AND group_id IS NULL
              AND current_org_id() IS NOT NULL AND is_developer_account(recipient_id));

-- A shout takes its organization from the sender. One sent to a developer from another organization is
-- filed under the developer's, so that organization's creator does not see it, and it goes through even
-- when their plan has lapsed or they are suspended.
CREATE OR REPLACE FUNCTION set_notification_org() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  sender_org UUID;
  sender_role user_role;
  to_org UUID;
  to_role user_role;
  org organizations%ROWTYPE;
BEGIN
  SELECT org_id, role INTO sender_org, sender_role FROM profiles WHERE id = NEW.sender_id;
  SELECT org_id, role INTO to_org, to_role FROM profiles WHERE id = NEW.recipient_id;
  NEW.org_id := sender_org;
  IF sender_org IS NULL THEN
    RAISE EXCEPTION 'Your account is not part of an organization yet' USING ERRCODE = 'P0001';
  END IF;
  IF sender_role = 'developer' THEN
    RETURN NEW;
  END IF;

  IF to_role = 'developer' THEN
    IF to_org IS NOT NULL AND to_org <> sender_org THEN
      NEW.org_id := to_org;
      IF EXISTS (SELECT 1 FROM dev_mutes WHERE user_id = NEW.sender_id) THEN
        RAISE EXCEPTION 'Your message could not be delivered to support' USING ERRCODE = 'P0001';
      END IF;
      -- At most one a minute, unless support has written to them lately (then it is a conversation).
      IF NOT EXISTS (SELECT 1 FROM notifications WHERE sender_id = NEW.recipient_id AND recipient_id = NEW.sender_id
                       AND created_at > NOW() - INTERVAL '10 minutes')
         AND EXISTS (SELECT 1 FROM notifications WHERE sender_id = NEW.sender_id AND recipient_id = NEW.recipient_id
                       AND batch_id IS DISTINCT FROM NEW.batch_id AND created_at > NOW() - INTERVAL '1 minute') THEN
        RAISE EXCEPTION 'Spam Detected' USING ERRCODE = 'P0001';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO org FROM organizations WHERE id = sender_org;
  IF org.suspended_at IS NOT NULL THEN
    RAISE EXCEPTION 'Your organization is suspended. Contact Shout support.' USING ERRCODE = 'P0001';
  END IF;
  IF org.status = 'canceled'
     OR (org.status = 'past_due' AND COALESCE(org.grace_ends_at, '-infinity'::timestamptz) < NOW()) THEN
    RAISE EXCEPTION 'Your organization''s plan is not active. Ask an admin to update billing.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE INDEX IF NOT EXISTS notifications_pair_idx ON notifications (sender_id, recipient_id, created_at DESC);

-- Everyone reads their own conversations; creators and developers also their own organization's.
DROP POLICY IF EXISTS "Read own notifications" ON notifications;
CREATE POLICY "Read own notifications" ON notifications FOR SELECT TO authenticated
  USING (auth.uid() IN (recipient_id, sender_id)
         OR ((is_owner() OR is_developer()) AND org_id = current_org_id()));

-- ---------------------------------------------------------------------------------------------
-- People, groups and seats
-- ---------------------------------------------------------------------------------------------

-- Only people of the group's own organization can be in it.
DROP POLICY IF EXISTS "Admins manage members" ON group_members;
CREATE POLICY "Admins manage members" ON group_members FOR ALL TO authenticated
  USING (is_admin_role() AND group_in_my_org(group_id))
  WITH CHECK (is_admin_role() AND group_in_my_org(group_id) AND same_org_as_group(group_id, user_id));

-- Moving a person to another organization takes them out of the old one's groups.
CREATE OR REPLACE FUNCTION leave_old_groups() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.org_id IS DISTINCT FROM OLD.org_id THEN
    DELETE FROM group_members m USING groups g
    WHERE m.user_id = NEW.id AND g.id = m.group_id AND g.org_id IS DISTINCT FROM NEW.org_id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS profiles_leave_groups ON profiles;
CREATE TRIGGER profiles_leave_groups AFTER UPDATE OF org_id ON profiles
  FOR EACH ROW EXECUTE FUNCTION leave_old_groups();

-- Developer accounts take no seat.
CREATE OR REPLACE FUNCTION check_seat_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE lim INT;
BEGIN
  IF NEW.org_id IS NULL OR NEW.role = 'developer' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.org_id IS NOT DISTINCT FROM OLD.org_id THEN RETURN NEW; END IF;
  -- Lock the organization row so two people added at once cannot both take the last seat.
  PERFORM 1 FROM organizations WHERE id = NEW.org_id FOR UPDATE;
  SELECT COALESCE(o.seat_limit_override, p.seat_limit) INTO lim
  FROM organizations o JOIN plans p ON p.key = o.plan_key WHERE o.id = NEW.org_id;
  IF lim IS NOT NULL AND (SELECT count(*) FROM profiles WHERE org_id = NEW.org_id AND role <> 'developer') >= lim THEN
    RAISE EXCEPTION 'Seat limit reached for this plan (% seats)', lim USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

-- The same rules as billing.sql, plus: only a developer edits a developer.
CREATE OR REPLACE FUNCTION guard_profile_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF OLD.role = 'developer' AND OLD.id <> auth.uid() AND NOT is_developer() THEN
      RAISE EXCEPTION 'Only a developer can edit a developer';
    END IF;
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

-- Handing over the creator role: one step, so there is never none or two. Called by the server functions.
CREATE OR REPLACE FUNCTION set_org_owner(p_org UUID, p_user UUID) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_user AND org_id = p_org AND role <> 'developer' AND NOT disabled) THEN
    RAISE EXCEPTION 'That person is not an active member of this organization';
  END IF;
  UPDATE profiles SET role = 'admin' WHERE org_id = p_org AND role = 'owner' AND id <> p_user;
  UPDATE profiles SET role = 'owner' WHERE id = p_user;
  UPDATE organizations SET created_by = p_user WHERE id = p_org;
END $$;
REVOKE ALL ON FUNCTION set_org_owner(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION set_org_owner(UUID, UUID) TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
