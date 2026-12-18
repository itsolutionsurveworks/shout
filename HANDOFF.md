# Handoff: Shout (organizations, payments, developer tools)

Version 0.1.20 is released (tag `v0.1.20`). Everything since is merged into `main` but not released; it ships as 0.1.21. Written for the next AI session.
The user is frustrated by jargon: keep replies short and plain.

## Rules (from the user)
- Never run SQL on production. The user runs all SQL.
- Never deploy functions, set Supabase secrets, or cut a release without the user.
- Do not start the dev server. Do not commit unless asked.
- One accent colour per mode: dark = yellow, light = green, never mixed.
- Never repeat or store keys. A Stripe sandbox secret key was pasted in chat earlier. Keys belong only in Supabase secrets, never in `.env`.
- The user runs `npx supabase ...` and Vercel commands. (npm and crates.io were reachable from the sandbox on 2026-12-16.)
- Many files use CRLF line endings. Multi-line edits can fail to match, so normalise line endings first.

## What exists now
- **Organizations and plans:** `supabase/organizations.sql`, `billing.sql`, `owner_role_enum.sql` (all already run by the user).
- **Sign-up is inside the app** (`src/components/SignUpForm.vue`, `src/lib/signup.ts`), at least 5 seats. The browser opens only for Stripe (`src/lib/browser.ts`, Tauri opener, limited to Stripe's two addresses). After paying, the app signs the creator in by itself. Committed state: not yet.
- **Payments:** Edge Functions in `supabase/functions/`. `web/` is now only the pages Stripe returns people to.
- **Creator tool:** `src/views/MembersView.vue` (the people) and `src/components/members/` (adding people from a list in three steps, or by invite code). The list and unsaved sign-ins are kept in `src/lib/members.ts` until Done or sign-out.
- **Live updates:** `src/lib/directory.ts`, `org.ts`, `presence.ts`. Every channel goes through `src/lib/live.ts`. Tests: `npm run test:directory`.
- **Nothing reloads on revisit:** screens stay alive and fetched data is held in `src/lib/resource.ts` or a `lib/` module (rules in `src/components/ui/README.md`). Tests: `npm run test:resource`, and the `caching` screen tests.

- **Developer tools** (not committed): `dev` manages every organization (`src/views/OrganizationsView.vue`, `supabase/functions/dev-admin`), everyone can reach the developer through "Shout support" (`src/components/SupportDialog.vue`, `src/lib/outside.ts`), and creators can hand over the role. Database: `supabase/dev_powers.sql`, then later `dev_own_org.sql`. Tested against fakes and an in-memory Postgres only, not a real project.
- **Dev tab by organization** (not committed): one picker (`src/components/dev/orgs.ts`), lists grouped under organization headings, online status of every organization (`watchPresence` in `src/lib/presence.ts`, listens without announcing), and header message, theme and push update for everyone or one organization (`supabase/org_targets.sql`).
- **One design for the new pages** (not committed): shared page toolbar (`src/components/ui/PageToolbar.vue`), empty messages centred, dropdowns kept inside the window, `.field` for text boxes, developer pages in `src/components/orgs/`, payment pages redone in `web/`.
- **Remember me** (not committed): a checkbox on sign-in; the password is kept in Windows Credential Manager (`src/lib/remember.ts`, three commands in `src-tauri/src/lib.rs`, `keyring` crate). Needs a new app build. The main window now has `dragDropEnabled: false` so a list can be dropped on it. The real Credential Manager and a real file drop in the installed app are not tried yet.
- **Invite codes** (not committed): Add people has an "Invite code" tab (`src/components/members/InviteCode.vue`); the sign-in page has "Join with a code" (`src/components/JoinForm.vue`, `src/lib/join.ts`). People are let in at once, as receivers. Server: `supabase/invite_codes.sql`, the `join-org` function, and four `invite_*` actions in `manage-members` (`_shared/invites.ts`). Tested against fakes and an in-memory Postgres only.
- **Company logo** (in main, not released): the creator or the developer adds it; it sits in the middle of the top bar (`src/components/HeaderLogo.vue`, `src/lib/orgLogo.ts`), where the developer's message shows until it is closed. **Waiting on the user:** run `supabase/org_logo.sql` (copy first, then real).

## Waiting on the user (invite codes)
1. Run `supabase/invite_codes.sql` (after `dev_powers.sql`).
2. `npx supabase functions deploy join-org --no-verify-jwt`, then `npx supabase functions deploy manage-members`.
3. Release the app before sending a code to anyone: the message they get downloads the latest release.
4. Before a big rollout, look at Supabase > Authentication > Rate Limits (many sign-ins from one office network).

## Waiting on the user (developer tools)
1. Run `supabase/dev_powers.sql` on a copy of the project, then the real one. Do not re-run the older role files after it.
2. `npx supabase functions deploy manage-members` and `npx supabase functions deploy dev-admin`.
3. Release the app, then in Manage > Organizations rename the first organization and pick its creator.
4. After everyone has updated, run `supabase/dev_own_org.sql`.
5. Check public sign-ups are off in Supabase; turn on two-step login for Supabase, Stripe and GitHub; keep a backup `dev` account.
6. Run `supabase/org_targets.sql` (copy first, then real) so the Dev tab can set a message, theme or push for one organization. Only apps on 0.1.21 or later follow those.
7. Not code: the app was built while employed, so agree in writing who owns it and that the first organization's data stays. Terms and privacy pages should say the operator can read messages.

## Waiting on the user (for the new sign-up)
1. `npx supabase functions deploy create-checkout --no-verify-jwt`
2. `npx supabase functions deploy stripe-webhook --no-verify-jwt`
3. Redeploy `web/` on Vercel. The new-look pages, font and logo are all in that folder; the live ones are still the old copy.
4. In Stripe's customer portal settings, set the minimum quantity to 5 if offered.
5. Test with card `4242 4242 4242 4242`: sign up and pay; cancel then retry; Manage billing.

## To do next (asked for by the user)
1. **Sign-in side background:** a slowly drifting wire mesh was built (`public/mesh.svg`, `.mesh-field` in `src/style.css`). The user has not said yet whether to keep it.

## Sign-up is closed for 0.1.21
The "Create an organization" button is hidden (`SIGN_UP_OPEN` in `src/lib/signup.ts`, off unless the build sets `VITE_SIGN_UP=open`). To open it, finish the live Stripe setup below, then set that in `.github/workflows/release.yml`. The screen tests build a second copy with it open for the sections that use the form.

## Tests
`npm run test:ui` runs 12 sections side by side, about a minute. While working, run only what you touched: `npm run test:ui -- --only people` (names: `-- --list`). A wait in a test should be `pause()`, which ends when the screen stops changing; `sleep()` is only for things that happen on a timer.

## Still open from before
- Not reported as tested: live updates with two people, the past-due notice (`status = 'past_due'` with `grace_ends_at` in the past), and the Excel reader (`src/lib/xlsx.ts`; sample at `C:\Users\Admin\Desktop\sample-members.csv`).
- Disconnect or secure the Vercel to GitHub link.
- The deleted `scripts/create-users.mjs` (employee names) is still in git history, and the repo appears to be public. The user should check.
- **Before real money:** the user rolls the pasted sandbox Stripe key and deletes the Vercel token; live Stripe keys, price and webhook; schedule `purge_pending_signups()` and `prune_org_history()`; terms and privacy pages.
- **Later, with the user's go-ahead:** recovering a creator's lost password (manual today); changelog, version bump and release. Until then the download link on `web/index.html` gives a version without sign-up.

## Known limits
- The Dev tab joins one presence channel per organization. Supabase allows about 100 channels a connection, so hundreds of organizations would need another way.
- The first organization's newer apps also join 0.1.20's shared "online" channel (`src/lib/presence.ts`). Remove that once everyone there has updated.
- The developer broadcast banner is global by design.
- Realtime DELETE events cannot be filtered by organization. Only an id is exposed, never a name.
- The "overdue" notice does not flip to "paused" by itself when the grace period ends. It updates on the next change or reload.
