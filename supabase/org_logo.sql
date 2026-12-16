-- Company logo banner. Run once in the Supabase SQL editor, after organizations.sql and billing.sql.
-- Safe to re-run. Try it on a copy of the project first.
--
-- The creator of an organization (and the developer) can put its logo in the top bar of everyone's app.
-- Only PNG and WebP are stored: an SVG can carry script, so the app turns it into a picture before uploading.

BEGIN;

ALTER TABLE organizations ADD COLUMN IF NOT EXISTS logo_path TEXT;       -- a file in the org-logos bucket
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS logo_dark_path TEXT;  -- optional, for dark mode

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('org-logos', 'org-logos', true, 524288, ARRAY['image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public, file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE OR REPLACE FUNCTION can_edit_org_logo(org TEXT) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT is_developer() OR (is_owner() AND org = current_org_id()::text) $$;

-- Files live at org-logos/<org id>/<light|dark>-<timestamp>.webp. Anyone can fetch one by its address
-- (public bucket); only those who may change the logo can add, list or remove files.
DROP POLICY IF EXISTS "Creator reads org logos" ON storage.objects;
CREATE POLICY "Creator reads org logos" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'org-logos' AND can_edit_org_logo((storage.foldername(name))[1]));
DROP POLICY IF EXISTS "Creator uploads org logos" ON storage.objects;
CREATE POLICY "Creator uploads org logos" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'org-logos' AND can_edit_org_logo((storage.foldername(name))[1]));
DROP POLICY IF EXISTS "Creator removes org logos" ON storage.objects;
CREATE POLICY "Creator removes org logos" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'org-logos' AND can_edit_org_logo((storage.foldername(name))[1]));

-- Creators cannot change their organization's row (only developers can), so the logo goes through here.
-- A path inside the organization's own folder is stored, never a web address.
CREATE OR REPLACE FUNCTION set_org_logo(p_org UUID, p_dark BOOLEAN, p_path TEXT) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(can_edit_org_logo(p_org::text), false) THEN
    RAISE EXCEPTION 'Only the creator can change the logo';
  END IF;
  IF p_path IS NOT NULL AND p_path !~ ('^' || p_org::text || '/[A-Za-z0-9._-]+$') THEN
    RAISE EXCEPTION 'That file is not in this organization''s folder';
  END IF;
  IF p_dark THEN
    UPDATE organizations SET logo_dark_path = p_path WHERE id = p_org;
  ELSE
    UPDATE organizations SET logo_path = p_path WHERE id = p_org;
  END IF;
END $$;
REVOKE ALL ON FUNCTION set_org_logo(UUID, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_org_logo(UUID, BOOLEAN, TEXT) TO authenticated;

COMMIT;

-- Let the API see the new columns and function at once.
NOTIFY pgrst, 'reload schema';
