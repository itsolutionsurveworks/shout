-- "Suggest a feature" in the account menu. Run once in the Supabase SQL editor. Safe to re-run.
-- Anyone signed in can send a request under their own name; only developers can read, mark or delete them.

CREATE TABLE IF NOT EXISTS feature_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES profiles(id) ON DELETE CASCADE,
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 1000),
  app_version TEXT CHECK (char_length(app_version) <= 20),
  done BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS feature_requests_newest ON feature_requests (created_at DESC);

ALTER TABLE feature_requests ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON feature_requests TO authenticated;

DROP POLICY IF EXISTS "Send own feature request" ON feature_requests;
CREATE POLICY "Send own feature request" ON feature_requests FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND done = false);
DROP POLICY IF EXISTS "Developers read feature requests" ON feature_requests;
CREATE POLICY "Developers read feature requests" ON feature_requests FOR SELECT TO authenticated
  USING (current_role_of_user() = 'developer');
DROP POLICY IF EXISTS "Developers update feature requests" ON feature_requests;
CREATE POLICY "Developers update feature requests" ON feature_requests FOR UPDATE TO authenticated
  USING (current_role_of_user() = 'developer') WITH CHECK (current_role_of_user() = 'developer');
DROP POLICY IF EXISTS "Developers delete feature requests" ON feature_requests;
CREATE POLICY "Developers delete feature requests" ON feature_requests FOR DELETE TO authenticated
  USING (current_role_of_user() = 'developer');

-- Makes the new table visible to the app at once.
NOTIFY pgrst, 'reload schema';
