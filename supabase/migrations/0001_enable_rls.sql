-- Budget Monitor Web — Row Level Security
-- Run this in your Supabase dashboard: SQL Editor > New query > paste > Run.
--
-- WHY THIS IS REQUIRED:
-- The Qt desktop app connects to Postgres directly as a privileged role
-- (DB_USER/DB_PASSWORD), so it sees every row and filters by user_id in app code.
-- The web app instead uses the *anon key* through Supabase's REST API. Without RLS,
-- the anon key would expose every user's data. With RLS enabled but no policy, the
-- web app sees nothing. These policies scope every row to the logged-in user via
-- auth.uid(), which equals the user_id UUID your tables already store.
--
-- The privileged desktop role BYPASSES RLS, so the desktop app keeps working
-- unchanged after running this.

-- 1) Enable RLS on all three tables.
ALTER TABLE categories         ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts           ENABLE ROW LEVEL SECURITY;
ALTER TABLE money_transactions ENABLE ROW LEVEL SECURITY;

-- 2) Policies: a user may read/write only their own rows.
--    USING controls which rows are visible (SELECT/UPDATE/DELETE).
--    WITH CHECK controls which rows may be written (INSERT/UPDATE).

-- categories
DROP POLICY IF EXISTS "categories_owner" ON categories;
CREATE POLICY "categories_owner" ON categories
    FOR ALL
    TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

-- accounts
DROP POLICY IF EXISTS "accounts_owner" ON accounts;
CREATE POLICY "accounts_owner" ON accounts
    FOR ALL
    TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

-- money_transactions
DROP POLICY IF EXISTS "money_transactions_owner" ON money_transactions;
CREATE POLICY "money_transactions_owner" ON money_transactions
    FOR ALL
    TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

-- 3) Sanity check (optional): after running, this should report rowsecurity = true
-- SELECT relname, relrowsecurity FROM pg_class
-- WHERE relname IN ('categories','accounts','money_transactions');
