-- Step 1 of 2: run FIRST and on its own, then billing.sql.
-- A new enum value must be committed before anything can use it, so this is a separate file
-- (same pattern as developer_role_enum.sql).
--
-- 'owner' is the "creator" of an organization: the person who paid for it. They are a super-admin
-- of their own organization (members, roles, audit log) but have no Dev section.
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'owner';
