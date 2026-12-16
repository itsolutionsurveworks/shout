-- Run once in the Supabase SQL editor, after organizations.sql. Safe to re-run.
-- Lets a developer aim the header message, the theme and "Push update" at one organization (Dev tab).
-- All three start empty, which means "the same as everyone", so nothing changes until one is set.
--
-- No new access rules: only developers can change organizations ("Developers edit organizations"), members can
-- read their own, and organizations is already sent live to the apps.
-- A theme added to src/lib/themes.ts must be added here and in app_theme.sql.

ALTER TABLE organizations ADD COLUMN IF NOT EXISTS header_message TEXT;   -- NULL: everyone's; '': show none
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS theme_key TEXT;        -- NULL: everyone's
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS pushed_at TIMESTAMPTZ; -- "check for an update now"

ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_header_message_length;
ALTER TABLE organizations ADD CONSTRAINT organizations_header_message_length CHECK (char_length(header_message) <= 200);
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_theme_key_known;
ALTER TABLE organizations ADD CONSTRAINT organizations_theme_key_known
  CHECK (theme_key IN ('default', 'christmas', 'halloween', 'new_year'));

-- Let the API see the new columns at once.
NOTIFY pgrst, 'reload schema';
