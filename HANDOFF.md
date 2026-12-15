# Handoff: Shout (organizations, payments, live updates)

Branch `features-0.1.20`, version 0.1.20. Nothing is committed. Written for the next AI session.
The user is frustrated by jargon: keep replies short and plain.

## Rules (from the user)
- Never run SQL on production. The user runs all SQL.
- Never deploy functions, set Supabase secrets, or cut a release without the user.
- Do not start the dev server. Do not commit unless asked.
- One accent colour per mode: dark = yellow, light = green, never mixed.
- Never repeat or store keys. A Stripe sandbox secret key was pasted in chat earlier. Keys belong only in Supabase secrets, never in `.env`.
- This sandbox has no internet. The user runs `npx supabase ...` and Vercel commands.
- Many files use CRLF line endings. Multi-line edits can fail to match, so normalise line endings first.

## What exists now
- **Organizations and plans:** `supabase/organizations.sql`, `billing.sql`, `owner_role_enum.sql` (all already run by the user).
- **Payments:** Edge Functions in `supabase/functions/` (`create-checkout`, `stripe-webhook`, `billing-portal`, `manage-members`). Sign-up page in `web/`, hosted on Vercel.
- **Creator tool:** `src/views/MembersView.vue` (add people from Excel/CSV/pasted names, credentials shown once).
- **Live updates (finished this session):**
  - One shared live list of people and groups in `src/lib/directory.ts` and `directoryMerge.ts`. Tests: `npm run test:directory` (14 pass).
  - The organization and its plan are kept live in `src/lib/org.ts`. Everyone gets a top-bar notice about an overdue or canceled plan (`App.vue`).
  - A deactivated or deleted account is signed out with a message.
  - Online presence is per organization (`src/lib/presence.ts`).
- Last checks: `npx vue-tsc --noEmit` and `npm run build` pass. Realtime covers all the needed tables (user checked).

## To do (in order)
1. **Ask the user if the two function deploys worked:** `stripe-webhook` (with `--no-verify-jwt`) and `manage-members`. Commands are in `supabase/functions/README.md`.
2. **Confirm the repair SQL was run** for the first paid account (it was created as a receiver with no organization). Check that new sign-ups now become the creator (owner) with an organization.
3. **Live-updates test (the user does it):** two windows, two different people in one organization. Add people in Members and check they appear in the other window with no refresh. Also check deactivate, delete, role change and group changes.
4. **Past-due test:** on a test organization set `status = 'past_due'` with `grace_ends_at` in the past, and check everyone sees the notice.
5. **Test the Excel reader** (`src/lib/xlsx.ts`) with a real .xlsx file. It has never been tried. CSV and pasted names are tested. A sample file is at `C:\Users\Admin\Desktop\sample-members.csv`.
6. **Clean-ups the user has not approved yet:**
   - Delete the unused `STRIPE_PRICE_ID` line from `.env`.
   - Add `VITE_INTERNAL_DOMAIN` (optional, default `shout.com`) to `.env.example`.
   - Minimum 5 seats in `create-checkout` and `web/index.html`.
   - Disconnect or secure the Vercel to GitHub link. The repo contains `scripts/create-users.mjs` with employee names.
7. **Before going live with real money:**
   - The user must roll the sandbox Stripe key that was pasted in chat, and delete the Vercel token they made.
   - Switch to live Stripe keys, price and webhook (only in Supabase secrets, by the user).
   - Schedule `purge_pending_signups()` and `prune_org_history()` (not scheduled yet).
   - Add terms and privacy pages to `web/`.
8. **Later, with the user's go-ahead:**
   - An in-app "Manage billing" and sign-up button (the Tauri opener plugin; today the app only shows a URL to copy).
   - A way to recover a creator's lost password (manual today).
   - Changelog entry, version bump and release. Old and new app versions see each other as offline until everyone updates, so release at a quiet time.

## Known limits
- The developer broadcast banner is global by design.
- Realtime DELETE events cannot be filtered by organization. Only an id is exposed, never a name.
- The "overdue" notice does not flip to "paused" by itself when the grace period ends. It updates on the next change or reload.
