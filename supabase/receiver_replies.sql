-- Let anyone reply to someone who has shouted them. Run once in the Supabase SQL editor. Safe to re-run.
--
-- Without this, only senders, admins and developers may insert notifications, so the Reply button in
-- the incoming-shout popup fails for receiver accounts.
-- A reply is a single direct shout (never a group shout) to a person who has already shouted you.

-- SECURITY DEFINER: a policy on notifications cannot query notifications itself (infinite recursion).
CREATE OR REPLACE FUNCTION has_shouted_me(other UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT EXISTS (SELECT 1 FROM notifications WHERE sender_id = other AND recipient_id = auth.uid()) $$;

DROP POLICY IF EXISTS "Reply to a shout received" ON notifications;
CREATE POLICY "Reply to a shout received" ON notifications FOR INSERT TO authenticated
  WITH CHECK (sender_id = auth.uid() AND status = 'sent' AND group_id IS NULL
              AND has_shouted_me(recipient_id));
