# Purgō Portal

Quoting tool for Purgō exterior cleaning. Staff sign in, build quotes from the
shared price list and save them; only the admin can see costs and profit or
change prices.

- **Hosting:** Cloudflare Pages, built straight from this repository (no build step).
- **Database and logins:** Supabase. Two separate projects:
  - **Live** `purgo` (London) — used by portal.purgo-clean.com (and the old quote.purgo-clean.com) and purgo-quote.pages.dev.
  - **Dev** (Ireland) — used by dev.purgo-quote.pages.dev, preview links and local testing.
    Started as a full copy of live on 1 Nov 2026; nothing done on dev reaches live.
  `config.js` picks the database from the web address, so the two can't be mixed up.
- **Works offline:** installs as an app on phones; quotes saved without signal
  upload automatically when the phone reconnects.

## Files

| File | What it is |
|---|---|
| `index.html`, `purgo.css`, `purgo.js` | The app |
| `accounts.js` | Accounts (CRM): customer details, contacts, properties, quotes, invoices and communication log |
| `supabase/accounts.sql` | Accounts tables, auto-linking of quotes to accounts, merge function. Safe to re-run. |
| `jobs.js` | Jobs: each customer's regular or one-off work, window cleaning rounds, the diary (Jamie / Ryan / Benna) and the Jobs tab on accounts |
| `supabase/jobs.sql` | Jobs, rounds, visits and work calendars tables; done/skipped moves the next due date on. Safe to re-run. |
| `supabase/discounts.sql` | Discounts on jobs: price before discount, % or £ off and a reason; `price` stays what's charged. Safe to re-run. |
| `supabase/rounds.sql` | Window round dates: each round's next date repeats every N weeks; one Google Calendar event per round date. Safe to re-run. |
| `supabase/functions/_shared/calendar.ts` | Copies bookings to Google Calendar (a calendar each for Jamie, Ryan and Benna), run by the mail function |
| `invoices.js` | Invoices: the Invoices tab on accounts, the Invoices page, recording payments, Admin → Invoicing (terms, bank details, VAT, auto-invoicing, Sage, Stripe) |
| `i.html` | The customer's online invoice: view, pay by card (Stripe) or see bank details (no login; link sent in the invoice email) |
| `supabase/invoices.sql` | Invoices, lines, payments, invoice settings, the Sage connection (server only) and the 10-minute Sage copy. Safe to re-run. |
| `reminders.js` | Admin → Reminders: business details used in customer messages, and the editable automatic messages (appointment reminder the day before, payment reminders) |
| `supabase/messages.sql` | Business details, message templates, appointment reminders (sent by the reminders function every 10 minutes). Run after reminders.sql. |
| `supabase/functions/reminders` | Sends tomorrow's appointment reminders after the set time, and test messages from Admin → Reminders |
| `letters.js` | Marketing → Intro letters: and emails. Type in a company, contact, email and industry; it makes a one-page letter on the letterhead (PDF, signed) and an email, sends both from the connected mailbox and logs it on the account. Admin → Intro letters: each industry's wording, who letters come from (with signatures) and the letter footer |
| `supabase/intro-letters.sql` | Intro letter wording per industry, people letters come from, letters sent, letter footer details. Run after messages.sql and growth.sql. Safe to re-run. |
| `docs/white-label.md` | How to build so the Portal can be set up for any trade business, and what's still hard-coded |
| `today.js` | Today: the day's jobs on a phone, with directions, call, notes, done or skipped (with a reason) and before/after photos; works without signal |
| `supabase/today.sql` | Skip reasons on visits, and the visit photos table and private visit-photos bucket |
| `supabase/sms.sql` | Text message reminders: each account's "Reminders by" (email, text, both, none), the text sender name and the text templates. Run after messages.sql. |
| `supabase/functions/_shared/sms.ts` | Sends texts through The SMS Works (SMS_PROVIDER=smsworks, SMS_API_KEY) or Twilio (SMS_PROVIDER=twilio, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN) |
| `supabase/reminders.sql` | Payment reminders: days after the work to chase unpaid invoices (default 3 and 7), and per-invoice reminder status. Run after invoices.sql. |
| `supabase/functions/invoicing` | Emails invoices and payment reminders, Stripe card payments (Checkout + webhook), copies invoices and payments to Sage Accounting and reads back payments matched there |
| `mail.js` | Emailing quotes and messages, the notification bell, Admin → Email (Gmail connection) |
| `q.html` | The customer's online quote: view, accept, decline or ask a question (no login; link sent in the quote email) |
| `supabase/email.sql` | Online quote links, notifications, mailbox connection and the 2-minute mail check. Safe to re-run. |
| `supabase/functions/mail` | Gmail: connect, send, and file customer emails on their accounts |
| `supabase/functions/quote-public` | Serves the customer's online quote and records accept / decline / questions |
| `supabase/render-softwash.sql` | Render soft wash prices (standard properties and £/m² for measured jobs); keeps the chemical cost hidden from staff. Safe to re-run. |
| `config.js` | Live and dev Supabase details; the web address decides which is used |
| `supabase/schema.sql` | Tables, access rules and starting prices. Safe to re-run. |
| `supabase/make-admin.sql` | Makes your account the admin |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline support and phone install |
| `postcodes.json` | Postcode coordinates within ~35 miles of base (ONS/OS open data via dwyl, 2017) |
| `vendor/` | Supabase client library, pinned |

## Who can do what

| | Admin | Staff |
|---|---|---|
| Build and save quotes | Yes | Yes |
| See every saved quote, change status | Yes | Yes |
| See costs, labour pay, profit, margins, fuel | Yes | No (never sent to their device) |
| Change prices, chemicals, fuel | Yes | No |
| Add, switch off or promote staff | Yes | No |
| Delete quotes or addresses | Yes | No |

These rules are enforced by the database, not just hidden in the app.

## First-time setup

1. **Supabase:** SQL Editor → New query → paste `supabase/schema.sql` → Run.
2. **Your login:** Authentication → Users → Add user → Create new user (your email,
   a password, tick *Auto Confirm User*).
3. **Make yourself admin:** SQL Editor → paste `supabase/make-admin.sql` (check the
   email) → Run.
4. **Password reset emails:** Authentication → URL Configuration → set *Site URL* to
   `https://quote.purgo-clean.com`.
5. **Cloudflare Pages:** Workers & Pages → Create → Pages → Connect to Git → pick
   this repo. Framework preset: *None*. Build command: *(blank)*. Output directory: `/`.
6. **Domain:** in the Pages project → Custom domains → add `quote.purgo-clean.com`,
   then at 123 Reg add the CNAME record Cloudflare shows you.

## Adding staff

Supabase → Authentication → Users → Add user → Create new user, tick
*Auto Confirm User*. They appear in the app under Admin → Staff. Switch them off
there when they leave; their quotes stay.

## Making changes

Changes are made in this repository and Cloudflare redeploys within a minute or
two. Before each commit run `python3 tools/stamp.py`: it stamps file hashes into
`index.html` and `sw.js` so every device loads matching files. Edit
`tools/sw.template.js`, not `sw.js`.

## Invoicing, Sage and Stripe

Invoices live in the Portal. Every sent invoice and every payment is copied to
**Sage Accounting** every 10 minutes (and straight away when emailed), so the
accountant works from Sage as normal. Bank transfers arrive in Sage from the Tide
bank feed; once one is matched to the invoice in Sage, the Portal marks it paid.
Card payments go through **Stripe Checkout** from the customer's invoice link and
are marked paid straight away.

Setup (do it on dev first, then live):
1. **Sage:** at developer.sage.com make an app. Callback URL = the `invoicing`
   function's URL (shown in Admin → Invoicing). Add `SAGE_CLIENT_ID` and
   `SAGE_CLIENT_SECRET` to Supabase → Edge Functions → Secrets. In the Portal:
   Admin → Invoicing → Connect Sage, then check the accounts it picked.
2. **Stripe:** add `STRIPE_SECRET_KEY` (test key `sk_test_…` on dev). Add a
   webhook endpoint = the `invoicing` function's URL, event
   `checkout.session.completed`, and put its signing secret in
   `STRIPE_WEBHOOK_SECRET`.
3. The `invoicing` function needs **Verify JWT off** (Sage's redirect, Stripe's
   webhook and customers' invoice links have no Portal login; it checks callers itself).
