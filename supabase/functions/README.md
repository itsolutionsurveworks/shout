# Edge Functions: payments and members

Nothing here runs by itself. Deploying and setting secrets are done by you, on a **test** Supabase project and a Stripe **sandbox** first.

## Order
1. Run `supabase/owner_role_enum.sql`, then `supabase/billing.sql` (after `organizations.sql`).
2. In Stripe (sandbox): create a Product with a recurring **per-seat** Price. Turn on the Customer portal (let customers change quantity and cancel).
3. Set the secrets (never commit these):
   ```
   supabase secrets set STRIPE_SECRET_KEY=sk_test_... STRIPE_PRICE_ID=price_... \
     STRIPE_WEBHOOK_SECRET=whsec_... INTERNAL_DOMAIN=shout.com SITE_URL=https://your-signup-site
   ```
   `INTERNAL_DOMAIN` must be the domain your existing accounts use (so `kristine@shout.com` is username `kristine`). `SITE_URL` has no trailing slash. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to functions automatically.
4. Deploy:
   ```
   supabase functions deploy create-checkout --no-verify-jwt
   supabase functions deploy stripe-webhook  --no-verify-jwt
   supabase functions deploy billing-portal
   supabase functions deploy manage-members
   ```
   The first two are called by visitors and by Stripe, who have no Supabase login; the webhook is protected by Stripe's signature, the checkout by input checks and a per-IP limit.
5. In Stripe add a webhook endpoint `https://<project>.supabase.co/functions/v1/stripe-webhook` for: `checkout.session.completed`, `checkout.session.expired`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`. Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
6. Put the project's functions address in `web/config.js` and host `web/` anywhere static.

## Testing with the Stripe CLI
```
stripe listen --forward-to https://<project>.supabase.co/functions/v1/stripe-webhook
```
Pay on the sign-up page with card `4242 4242 4242 4242`. Replaying an event (`stripe events resend evt_...`) must change nothing. Decline card: `4000 0000 0000 0341` (attaches, then fails to charge).

## Things to know
- A payment with no matching sign-up logs `ORPHAN PAYMENT` in the function logs; refund it or create the organization by hand.
- Unpaid sign-ups are removed when Stripe expires the session, and by `purge_pending_signups()` if you schedule it (see `billing.sql`).
- Deactivating someone blocks new sign-ins at once and cuts their data access at once (`profiles.disabled`), but a session already open can linger up to an hour.
