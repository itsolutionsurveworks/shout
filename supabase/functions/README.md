# Edge Functions: payments and members

Nothing here runs by itself. Deploying and setting secrets are done by you, on a **test** Supabase project and a Stripe **sandbox** first.

## Order
1. Run `supabase/owner_role_enum.sql`, then `supabase/billing.sql` (after `organizations.sql`).
2. In Stripe (sandbox): create a Product with a recurring **per-seat** Price. Turn on the Customer portal (let customers change quantity and cancel).
3. Set the secrets (never commit these):
   ```
   supabase secrets set STRIPE_SECRET_KEY=sk_test_... STRIPE_PRICE_ID=price_... \
     STRIPE_WEBHOOK_SECRET=whsec_... INTERNAL_DOMAIN=shout.com SITE_URL=https://your-web-pages
   ```
   `INTERNAL_DOMAIN` must be the domain your existing accounts use (so `kristine@shout.com` is username `kristine`). `SITE_URL` is where `web/` is hosted (Stripe sends people there after paying), with no trailing slash. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to functions automatically.
4. Deploy:
   ```
   supabase functions deploy create-checkout --no-verify-jwt
   supabase functions deploy stripe-webhook  --no-verify-jwt
   supabase functions deploy billing-portal
   supabase functions deploy manage-members
   supabase functions deploy dev-admin
   supabase functions deploy join-org        --no-verify-jwt
   ```
   The first two are called before anyone is signed in (by the app's sign-up form) and by Stripe, and `join-org` by the sign-in page; the webhook is protected by Stripe's signature, the checkout by input checks and a per-IP limit.
5. In Stripe add a webhook endpoint `https://<project>.supabase.co/functions/v1/stripe-webhook` for: `checkout.session.completed`, `checkout.session.expired`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`. Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
6. Host `web/` anywhere static. It is only the pages Stripe returns people to; signing up happens in the app.
7. In Stripe's Customer portal settings, set the smallest quantity to 5 if it offers that (the sign-up form and Checkout already do).

## Developer tools (organizations)
`dev-admin` and the developer parts of `manage-members` are for accounts with the `developer` role only. In order:
1. Run `supabase/dev_powers.sql` (try it on a copy of the project first). Do not run the older role files afterwards.
2. Deploy `manage-members` and `dev-admin`.
3. Release the app. In **Manage > Organizations**, rename the first organization and give it a creator.
4. When everyone has updated, run `supabase/dev_own_org.sql`. It moves the developer accounts into their own organization.

What the developer does through these functions is written to `dev_actions` (**Activity** in the app). Role, name and group edits are made directly and are not listed there.

## Invite codes
The creator can send a code to the company's group chat instead of adding people from a list. Run `supabase/invite_codes.sql` (after `dev_powers.sql`), then deploy `join-org` (without the JWT check: nobody is signed in yet) and `manage-members`. `join-org` answers only the app, and after 20 wrong codes from one network it stops for an hour. Keep public sign-ups off in Supabase: the function makes the accounts itself.

## Testing with the Stripe CLI
```
stripe listen --forward-to https://<project>.supabase.co/functions/v1/stripe-webhook
```
In the app choose **Create your organization** and pay with card `4242 4242 4242 4242`. Replaying an event (`stripe events resend evt_...`) must change nothing. Decline card: `4000 0000 0000 0341` (attaches, then fails to charge).

## Things to know
- A payment with no matching sign-up logs `ORPHAN PAYMENT` in the function logs; refund it or create the organization by hand.
- Unpaid sign-ups are removed when Stripe expires the session, and by `purge_pending_signups()` if you schedule it (see `billing.sql`).
- Deactivating someone blocks new sign-ins at once and cuts their data access at once (`profiles.disabled`), but a session already open can linger up to an hour.
