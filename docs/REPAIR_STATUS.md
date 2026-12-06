# Repair status — 2026-10-25

The production database repair, done. `docs/PROJECT_STATUS.md` records what was built before this.

## What the database turned out to be

`hyderab3_workingmodel` on `198.38.93.235` (SQL Server 2022 **Express**, collation
`SQL_Latin1_General_CP1_CI_AS`, full-text installed) holds **two unrelated applications**:

- **Another application, not this repository.** 58 PascalCase tables (`BusinessListings`,
  `ListingInfo`, `SuperAdmin`, …), 10 `usp_*` stored procedures and `__EFMigrationsHistory`. It holds
  the only pre-existing data: `BusinessListings` 3 rows, `Users_old` 2 rows. **Untouched throughout.**
- **This project.** 26 of its 33 tables, all empty except `plans` (4 reference rows) and
  `otp_challenges` (11 expired codes). There was no `dbo.SchemaVersions`, so DbUp had never run, and
  the tables were built by something else that only *approximated* the migrations.

No foreign key crosses between the two, verified from the live catalogue.

## How it was repaired, without dropping anything

Dropping and rebuilding this project's 27 tables was the first plan. It was abandoned in favour of a
purely additive repair, which turned out to be both safer and provably sufficient — the 13 scripts in
`database/sqlserver/checks/` assert *behaviour* and never reference a constraint name or `sys.*`
metadata, so the cosmetic divergences (system-generated constraint names, `datetimeoffset(7)` instead
of `(3)`, `nvarchar(100)` instead of `(120)`) affect nothing.

1. `npm run db:export` — backup and verification (SELECT only).
2. `npm run db:repair -- --apply` — created the one missing S0001 table, `category_search_terms`.
3. `npm run db:baseline -- --apply` — recorded S0001–S0007 in `dbo.SchemaVersions`.
4. `npm run db:migrate` — applied S0008, S0009, the new S0010, and all four reference seeds.
5. `npm run db:check` — **all 13 passed, 164 assertions**, against the live database.

Result: journal present, `search_trigrams` / `hl_similarity` / `hl_trigrams` present, 1 full-text
catalogue, 1 full-text index, 1 city, 103 localities, 151 categories, 125 category search terms,
12 permissions, 2 roles, 5 plans (Free and Verified active, the three old tiers deactivated).

## The five real bugs this found

**1. The login's default schema is not `dbo`.** It is `hyderab3_workingmodeluser`. Every
`CREATE TABLE` in the migrations was unqualified, so S0008's and S0009's tables would have been
built in the login's own schema while the existing 26 sat in `dbo` — a split-brain schema. It was
caught because the first repair script created `category_search_terms` in the wrong schema and
`db:baseline` went on correctly reporting it missing while the server's table count rose. Every
`CREATE` in S0008, S0009 and the repair script is now `dbo.`-qualified, as are all the seeds'
`INSERT`s, and `db:export`'s manifest now reports the login's default schema and lists any table
outside `dbo`.

**2. `permissions_code_format` was unsatisfiable.** The live CHECK contained
`NOT [code] LIKE '%._%'`. `_` is LIKE's single-character wildcard, not a literal underscore, so that
clause forbade any dot followed by a character — while another clause *required* a dot and a third
forbade a trailing one. No value could satisfy it, so `dbo.permissions` could never accept a row,
and the admin and super-admin permission system could never have worked on this database. Fixed by
**S0010**, which installs S0003's correct definition (where the underscore is inside a character
class, `'%[^a-z_.]%'`, and so is literal). Every other live CHECK was scanned for the same mistake;
this was the only one.

**3. `plans.slug` type mismatch.** S0005 declared `varchar(60)`; the live column is `nvarchar(50)`,
so S0009's foreign key was refused. S0005 and S0009 are now both `nvarchar(50)`, matching
production.

**4. The full-text index keyed on an index that did not exist.** S0008 said
`KEY INDEX listings_pkey` — the name S0002 gives that primary key. This database's `listings` was not
built by these migrations and its primary key is `PK__listings__3213E83F8FDFC6DA`. S0008 now looks
the primary key up in `sys.indexes` and builds the statement around whatever it finds, and throws
rather than skipping if there is none. S0008 is also now idempotent throughout — it is a `.notx`
script with no transaction, and the first failed run had already created the catalogue, so a re-run
would otherwise have failed on "catalogue already exists".

**5. Canonical URLs pointed at localhost on the deployed site.** `absoluteUrl()` fell back to
`http://localhost:3000` when `SITE_URL` was unset, and it was unset on the deployment —
`https://hyderabad-links-main.vercel.app/sitemap.xml` really does serve two `<loc>` entries, both
`http://localhost:3000/...`, as of this writing.

*Which site:* this is the Vercel project, **not** `hyderabadlinks.com`. That domain is attached to
none of the three Vercel projects and answers with `Microsoft-IIS/10.0` / `ASP.NET` / Plesk — it is
the other application, the one sharing this database. So the bug was not on the public domain, which
makes it less severe than it first looked, but it is still live on the deployment that will become
the public site. One function
feeds canonical tags on two page types, `LocalBusiness`/`ItemList` structured data, every
`/sitemap.xml` URL and the `Sitemap:` line in `robots.txt`. Vercel's own
`VERCEL_PROJECT_PRODUCTION_URL` now sits between `SITE_URL` and the localhost fallback, so a
deployment cannot emit a localhost URL even if `SITE_URL` is forgotten.

## Also fixed

- **The API base URL was resolved from the wrong variable first.** `api.ts`, `owner-api.ts` and
  `proxy.ts` each had their own copy of `NEXT_PUBLIC_API_URL ?? API_BASE_URL`. Both variables are
  set on the main Vercel project, `NEXT_PUBLIC_API_URL` about two days earlier than `API_BASE_URL`,
  so the older one won. The three copies are now one module, `src/lib/api-base.ts`, preferring
  `API_BASE_URL`; `NEXT_PUBLIC_API_URL` stays only as a deprecated fallback. The reason to prefer
  the server-only variable stands on its own: anything named `NEXT_PUBLIC_*` is inlined into the
  browser bundle by Next.js, and the API's address is not something the browser needs.

  **Correction, twice over.** This was first written up as the cause of the reported `ENOTFOUND`, on
  the reasoning that the older variable pointed at a host that no longer resolved. That was a
  hypothesis and it was wrong: the production site reaches the API at request time
  (`/api/localities/search?q=gachi` returns Gachibowli) and Vercel reports no runtime errors.

  **The actual cause is that no environment variable applies to a preview deployment at all.** Every
  variable on all three projects is scoped to the `production` target only, so a branch deployment
  gets none of them, `API_BASE_URL` is undefined, and the base URL falls back to the built-in
  `http://localhost:5080`. Reproduced on the preview built from this very branch:
  `/api/localities/search?q=gachi` answers **502 `lookup_failed`**, and its prerendered sitemap has
  two entries instead of 153 because the build could not reach the API either. A failed lookup of a
  localhost address is exactly the shape of the reported error, and it explains why production
  looked healthy throughout: the fault was only ever on previews.

  Fixing it means adding the `preview` target to `API_BASE_URL` on each project, which can be done
  without reading the encrypted value. It was **not** done here, for a reason worth a decision:
  there is no staging API or staging database, so a preview pointed at `API_BASE_URL` talks to the
  **production API and the production database** — an unreviewed PR preview could create real
  listings, enquiries or reviews. Enabling it makes previews reviewable; it also puts production
  data one preview away. That trade is the owner's to make.
- **`db:export` lost long exports.** ~425 round trips on one connection to shared hosting; the server
  dropped it part way and the `InvalidOperationException` was not a `SqlException`, so the per-query
  guards missed it. Queries now reopen and retry once, buffering results so a retry cannot duplicate
  or half-write a section.
- **`db:export` silently skipped all programmability.** `type_desc + ' ' + name` collided the server
  and database collations; the section came back as one "could not read" line. Fixed with
  `COLLATE DATABASE_DEFAULT`, which is how the other application's 10 procedures were found. The
  export now also writes `programmability.sql` with their full source, so the backup can restore
  them.
- **`db:baseline` printed a blank compatibility level** — `DATABASEPROPERTYEX` was asked for
  `'Compatibility'`, which is not a property name, and it returns NULL rather than erroring.

## Verified by running it

| Check | Result |
|---|---|
| `npm run verify` | **passed** — migration check, 19 script tests, typecheck, 3 production builds, .NET build, 388 unit, 127 integration |
| `npm run db:check` | **13/13 passed, 164 assertions**, against the live database |
| `/health/ready` | **Healthy** |
| `/categories` | **200**, 17 parents + 134 children, **125 search terms** across 70 categories |
| `/cities`, `/meta`, `/sitemap`, `/listings/nearby` | **200** |
| `/listings/search?q=plumber` | **200**, 0 results (there are no listings yet) — `CONTAINSTABLE` compiles and runs, which a broken full-text index would not |
| Trigram typo tolerance | **works** — `gachibowly`→Gachibowli, `madhapoor`→Madhapur, `kukatpaly`→Kukatpally, `begumpett`→Begumpet; none of these is a prefix, so the stored trigrams, their triggers and `hl_similarity` are all live |
| `/localities/nearest` | **works** — HITEC City's own coordinates resolve to HITEC City, 0 m |
| Owner OTP sign-in | **works** end to end — request 202, bad number 400, wrong code 400, correct code 200 with access + refresh tokens |
| Owner routes with a token | **200** on `/me`, `/me/overview`, `/me/listings`, `/me/enquiries`; overview shows the correct zeros and 0/6 checklist |
| Token audience separation | **enforced** — an owner token gets **401** on `/api/v1/admin` and `/api/v1/super-admin`; anonymous gets 401 |
| Main site (3000) | `/`, `/search`, `/search?q=`, `/search?category=`, `/robots.txt`, `/sitemap.xml`, `/login` all **200**; `/account` **307** to login. Home renders the real category tree. No error banner, clean server log |
| `/sitemap.xml` | **153 URLs** (2 fixed + 151 categories) once built with the API reachable |
| Admin site (3001) | `/login` **200**; `/listings`, `/reviews`, `/reports` **307** to login when anonymous |
| Super-admin site (3002) | `/login` **200**; `/overview`, `/admins`, `/audit` **307** to login when anonymous |

**Not proven:** full-text *ranking*. The index exists and `CONTAINSTABLE` runs, but there are no
listings to rank, and `v0002_smoke` skips its full-text assertion for the same reason (it needs the
dev seed, which must never run against production). It will be proven by the first real listing.

## Left behind, needs the owner

1. **A stray empty table: `hyderab3_workingmodeluser.category_search_terms`.** Created by the first
   version of the repair script before the default-schema problem was understood. It is harmless
   now — every write and the one read that touches that table name are `dbo.`-qualified — but while
   it exists it shadows `dbo.category_search_terms` for any *unqualified* query, which is how the
   125 search terms first went into it instead. Two ways to close this for good, both needing a
   privilege this session does not have:
   - `ALTER USER [hyderab3_workingmodeluser] WITH DEFAULT_SCHEMA = [dbo];` — the better fix. It
     makes unqualified creates and reads resolve to `dbo`, so the whole class of problem goes away.
   - `DROP TABLE [hyderab3_workingmodeluser].[category_search_terms];` — removes this instance only.
2. **One test row this session created:** a `users` row for `+91 98765 00123` (id 18), from proving
   the OTP sign-in works. Say the word and it goes.
3. **The first super-admin account.** Needs an email, a display name and a password. Run it
   yourself so the password never passes through this chat:
   ```powershell
   $env:ADMIN_BOOTSTRAP_PASSWORD = "<a strong password>"
   dotnet run --project backend/BusinessDirectory.Api -- create-admin --email "<you@domain>" --name "<Your Name>" --role super_admin
   ```
   Until that exists, the admin and super-admin sites can only be checked as far as their sign-in
   screens, which is where testing stopped.
4. **Vercel:** delete `NEXT_PUBLIC_API_URL` from the main project (now that `API_BASE_URL` wins),
   and add `SITE_URL`, plus `REVALIDATE_TOKEN` on main and `MAIN_SITE_URL` + `REVALIDATE_TOKEN` on
   admin. Without the token, `/api/revalidate` stays off and an approved listing waits out the
   60-second cache.
5. **MSG91** (`MSG91:AuthKey`, `MSG91:TemplateId`) — `Program.cs:106` registers `Msg91SmsSender`
   outside Development and throws without them. Never exercised: a test sends a real SMS and costs
   money.
6. **Email provider** (`Email:Provider`) — unset outside Development, so notifications are recorded
   as `failed` rather than sent. The table makes that visible, which is the design.
7. **Payment provider for the ₹399 Verified plan.** `subscription_payments.provider` defaults to
   `payu` (S0035); no credentials, and no code writes the table yet.

## Second pass — links, entitlements and the deployed sites

**The Verified plan's links are now reachable.** `OwnerLinkEndpoints` adds
`GET|POST /api/v1/me/listings/{id}/links` and `DELETE .../links/{linkId}`. The allowance is read
from `listing_entitlements`, never from `listings.plan_slug`, so a lapsed subscription loses its
links on the next request. The slot is chosen as the lowest free position rather than from a count,
because a link removed from the middle leaves a gap and `listing_links_slot_idx` would refuse a
second link at an occupied one. Ownership is a join on `business_members` in every statement, so
another owner's listing is 404 and not 403.

**`listing_links_smoke.sql`** (16 assertions) proves the paid path *without a payment*: it creates a
current subscription, an expired one and an unpaid listing inside a transaction and rolls back, so
nothing is ever a real subscription. It asserts Free → `link_limit` 0 / unverified; current period →
Verified, 5 links, 10 photos, 3 videos; **expired period → Free again with no job having run**, which
is the point of deriving expiry from the clock; the lapsed listing still remembers what it bought;
five links fit and a sixth is refused by the database; two links cannot share a slot; a
`javascript:` URL, an unknown type and a blank label are each refused; a listing cannot hold two
active subscriptions; a backwards period and an unknown plan are refused; and links die with their
listing.

**Verified against the deployed sites.** `hyderabadlinks.com` is attached to none of the three
Vercel projects and answers `Microsoft-IIS/10.0` / ASP.NET / Plesk — it is the other application.
This project is on `hyderabad-links-main.vercel.app`, `hyderabad-links-nine.vercel.app` (admin) and
`hyderabad-links-super-admin.vercel.app`. The deployed main site reaches the API at request time
(`/api/localities/search?q=gachi` returns Gachibowli) and renders the real category tree; admin and
super-admin both redirect to their own `/login`. The deployed `/sitemap.xml` still serves two
`<loc>` entries pointing at `http://localhost:3000` — the `SITE_URL` fix is in the working tree and
not yet deployed.

**Vercel environment variables set** (they take effect on the next deployment): `SITE_URL` on main
and `MAIN_SITE_URL` on admin, both `https://hyderabad-links-main.vercel.app`. `REVALIDATE_TOKEN` was
deliberately **not** set — it is a shared secret and belongs to the owner, and setting it here would
have put the value in a transcript. `NEXT_PUBLIC_API_URL` was deliberately **not** deleted: the
deployed build still prefers it, so removing it before the new build ships would be a change with no
safety net.

**MSG91 failed late.** `Msg91SmsSender` reads its credentials when it sends, not when it is
constructed, so the API started cleanly without them and the first owner to sign in got a 500, with
nothing in the deployment log to warn anyone. `Program.cs` now writes a startup warning when either
setting is missing. A warning and not a throw on purpose: OTP is only owner sign-in, and search,
categories, locality lookup and every listing page work without SMS, so refusing to start would take
the public directory down over a feature most visitors never touch.

## Third pass — the paid path (2026-10-25)

> **Superseded in part, 2026-12-06.** The provider named in this pass and the one after it is PayU,
> which is what it was on the day. The QA branch has since replaced that adapter with **Cashfree**
> (D78): `PayUHash` and `PayUGateway` are gone, `CashfreeGateway` is in their place, the result
> routes are `POST /api/v1/webhooks/cashfree` and `GET /api/v1/payments/cashfree/return`, and the
> website's CSP names Cashfree's hosts rather than PayU's. Everything *below* the `IPaymentGateway`
> seam — `Subscriptions`, the entitlement view, the receipt, the idempotency rules — is unchanged by
> that migration, which is why this record is left as written rather than rewritten.

`subscriptions`, `subscription_payments` and `listing_links` existed and **nothing in the API read
or wrote any of them**. The links half was finished in the second pass; this pass finished the other
half, so the Rs 399 plan can actually be bought.

- **`Payments/`** — `PaymentSettings` (configured under `Payments:`), `PayUHash`,
  `IPaymentGateway` / `PayUGateway` / `UnconfiguredPaymentGateway`, and `Subscriptions`, which
  is the only place a listing becomes Verified.
- **`GET|POST /api/v1/me/listings/{id}/subscription`, `/order`, `/verify`** — the owner's side.
- **`POST /api/v1/webhooks/payu`** — the path that does not need a browser, for the customer who
  closes the tab mid-payment. Signature over the raw body; redelivery is harmless.
- **`GET /api/v1/me/subscriptions`** — every listing's plan in one request, for the dashboard.
- **Owner screens** — `/account/subscription` (the sidebar item that waited for this table) and
  `/account/listings/{id}/subscription`, with the checkout in `UpgradeButton`.

**The protection that matters:** there is no method that marks a subscription paid without a
verified signature. Both callers reach `RecordVerifiedPaymentAsync` only after one, and it runs in a
single transaction with the payment row locked, so a webhook arriving at the same moment as the
browser finds the work done instead of doing it again. A renewal extends from the existing
`expires_at`; a lapsed period is closed before a new one opens; the amount is checked against the
order the webhook claims to be paying for.

**With nothing configured, every paying route answers 503 and writes nothing.** A key id without its
secret counts as unconfigured: a checkout that opens and cannot then be verified ends with a
customer charged and no subscription.

### Verified by running it (2026-10-25)

| Check | Result |
|---|---|
| `subscription_smoke.sql` | **16 assertions passed** against the live database, rolled back — an attempt is stored as an attempt; zero amounts and unknown statuses refused; the order id, payment id and webhook event id each unique per provider, while several unpaid attempts coexist because those indexes are filtered; one live period per listing; a renewal extends from the existing end date; a lapsed period can be closed and replaced; one listing's period verifies no other; a payment dies with its subscription but an unattached attempt outlives the listing; and the paid plan is still Rs 399 for 10 photos, 3 videos and 1 logo |
| `npm run db:check` | **15/15 passed, 196 assertions** |
| `npm run verify` | **passed** — 19 script tests, three production builds, 449 unit, 149 integration, no warnings |
| Payment routes with **no provider configured** | **503** on order and verify, **503** on the webhook, nothing written |
| Payment routes with deliberately fake test keys | **verify, wrong signature → 400**; **verify, correct signature for an order the database does not have → 404**; **webhook, wrong or tampered signature → 400**; **webhook, correct signature, unknown order → 200 `unknown_order`** and logged as an error; **webhook, an event we do not act on → 200 `ignored`**; **order on a draft listing → 409 before the provider is contacted** |
| `GET /api/v1/me/listings/82/subscription` | **200** — Free in force, the Verified plan at 39900 paise with 10 photos / 3 videos / 5 links read from the live `plans` row; **404** for another owner's token; **401** anonymous |
| `GET /api/v1/me/subscriptions` | **200** with the one listing; **401** anonymous |
| `/account/subscription`, `/account/listings/82/subscription` | **307** to `/login` with the right `next` |
| Rows written by any of it | **none** — `subscriptions`, `subscription_payments` and `listing_links` all still hold 0 rows |

**A bug this found, by running it rather than reading it.** Rolling the transaction back from inside
the `await using` block that holds the reader throws *"There is already an open DataReader associated
with this Connection"*, so an order the database had no record of answered **500 instead of 404**.
Neither test layer could have caught it: the integration tests run without a database and never
reach the query, the SQL checks run without the C# and never reach the rollback.

**Not proven, and will not be until the owner provides keys:** that PayU accepts a checkout, that
a real payment verifies, and that the subscription it buys appears. Nothing is
simulated and no subscription row has ever been written outside a rolled-back transaction.

## Fourth pass — expiry, the receipt, and the security header (2026-10-25)

**The expiry bug.** Every public read filtered media on `is_hidden = 0` and nothing else, and
nothing has ever set that flag — it was added in S0005 for a downgrade that did not exist yet. So a
listing whose Verified period ran out kept showing all ten photos, its logo and its videos
indefinitely, while its links correctly disappeared the same day. One allowance was enforced at read
time; the other was not enforced at all. It was in three places: the detail gallery (and the
`LocalBusiness` `image` array), the search cards and the homepage shelves.

**S0012** adds `dbo.listing_visible_media`, the one definition of what a listing may show *now*:
each kind capped at the plan's current allowance, oldest first, so a downgrade keeps an explainable
subset rather than an arbitrary one. All three reads go through it. Expiry stays computed from the
clock — nothing stored, no job — and renewing restores everything untouched, which is what "a
downgrade never silently deletes media" requires. `media_visibility_smoke` proves it in 12
assertions, including that a lapsed listing still holds all 17 of its rows while showing none.

**The receipt.** A customer paid ₹399 and got nothing in writing. **S0013** extends
`notifications_kind_check` with `subscription_activated`, finding the constraint by its *definition*
because this database's constraints are system-named — the same trap S0010 hit on `permissions`.
Both payment paths now send a confirmation stating the amount charged, the plan and the end date.
Only an `Activated` result sends one, so a customer whose webhook and browser both arrive gets one
email rather than two, and it can never fail a payment: the money is taken and the period committed
before it runs.

**Content-Security-Policy** on all three sites. `script-src` keeps `'unsafe-inline'` because the App
Router inlines its hydration scripts and removing that needs a per-request nonce through middleware,
which is a deliberate change rather than part of a security pass. The rest is real: no plugins, no
base-tag hijack, no framing, no cross-origin form posts, and nothing loaded from an origin the
policy does not name. PayU's checkout host is allowed as a form-action target on the public site **only**;
the two admin sites allow no third party at all.

**Admin panels.** A moderator could not tell a paying business from a free one before suspending it,
so the queue now shows a Verified badge and the detail page a "Verified until …" row, both from the
entitlement view. The super-admin overview said *"every listing is on the free plan until
subscriptions are built"*, which had stopped being true; worse, its figures were grouped by
`listings.plan_slug`, which never expires, so it would have reported a lapsed listing as Verified
for ever. It now groups by the effective plan.

| Check | Result |
|---|---|
| `npm run db:check` | **16/16 passed, 212 assertions**, against the live database |
| `npm run verify` | **passed** — 19 script tests, three production builds, 458 unit, 149 integration, no warnings |
| CSP, on both running sites | **present and correct** — the real category tree and the admin login form still render, and PayU is named on the public site only |
| `subscription_activated` notification | **accepted by the live constraint**, proved by an insert inside a rolled-back transaction |

**Not verified:** that a receipt actually sends. It runs only behind a verified signature, and
manufacturing one would mean writing a paid subscription nobody paid for.

## Still to build or decide

- **The payment provider is Cashfree** (D78; it was PayU under D60, and this repository's QA branch
  replaced that adapter). The adapter is written and refuses to run unconfigured;
  `Payments:Provider=cashfree`, `Payments:ClientId`, `Payments:ClientSecret` and
  `Payments:CallbackBaseUrl` switch it on, and the webhook URL must be registered in Cashfree's
  dashboard. QA uses the **sandbox** host only, and `Payments:LiveModeApproved` stays unset.
- **HYONWEB's template variables.** The sender posts `Param1`/`Param2`/`Param3` alongside the `otp`
  query parameter. If the DLT-approved template uses different variable names, MSG91 answers success
  and no code arrives. One real send is the only way to know.
- **The first super-admin account**, which still blocks testing the admin and super-admin sites past
  their sign-in screens.
- **Blob Storage**, without which the Verified plan's media allowance cannot be used at all.
- **A nonce-based CSP.** `'unsafe-inline'` on `script-src` is the remaining weakness; closing it
  means generating a nonce per request in middleware and threading it through, and verifying every
  page afterwards.
- **Migrations are not automated.** The deploy workflow ships the API and never migrates. S0009
  through S0013 were applied by hand.
- **No staging API or database**, which is why preview deployments are deliberately unreachable.
- **An admin who loses both authenticator and recovery codes** needs a direct database edit.
