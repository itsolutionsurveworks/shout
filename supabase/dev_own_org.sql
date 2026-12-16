-- Gives the developer account(s) their own organization, apart from the first people. Run AFTER
-- dev_powers.sql, and only once everyone has updated the app: older versions would simply lose sight of you.
-- Safe to re-run. The name "Shout team" can be changed in the app (Organizations).
--
-- Their shouts and history stay where they are. They leave the groups of the organization they were in.

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM organizations o JOIN billing_accounts b ON b.org_id = o.id WHERE o.slug = 'shout-team') THEN
    RAISE EXCEPTION 'A paying organization already uses the code "shout-team". Change the code in this file.';
  END IF;
END $$;

INSERT INTO organizations (name, slug, plan_key)
VALUES ('Shout team', 'shout-team', 'business')
ON CONFLICT (slug) DO NOTHING;

UPDATE profiles SET org_id = (SELECT id FROM organizations WHERE slug = 'shout-team')
WHERE role = 'developer';

COMMIT;
