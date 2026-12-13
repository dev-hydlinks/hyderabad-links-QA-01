# HyderabadLinks QA — Project Status

**Updated:** 2026-12-14 — the **business URL slug fix**: section 32. "Anuraagam" was served at
`/event-organisers/beeramguda/new-97-219347101`; it is now at
`/event-organisers/beeramguda/anuraagam`, and the old address 308s to it in one hop. The point of
this release is the **cause**, which section 22a left in place on 2026-12-08 when it corrected
"Rithik automotives" one row at a time: a listing created by *Add your business* is minted a
`new-<user>-<seconds>` slug before it has a name, and nothing ever replaced it, because an owner's
save may not move a slug (D63) and no other path minted one.
`StagedListings.ClearPlaceholderAsync` now mints the real slug from the business name before it
clears the placeholder flag — a first slug, not a rename, so no `slug_history` row and no breach of
D63. The `db:reslug` audit was widened from `active` only to every listing that is or could become
public, and over the whole QA database it found **one** affected listing and no others. Slug
generation, routing, redirects and canonical metadata were already correct and are unchanged; the
redirect stays a **308** rather than the 301 asked for, deliberately (section 32d).
`npm run verify` is exit 0 and all **44** database checks pass, including the new
`placeholder_slug.sql`. The QA database was written to: one slug and one `slug_history` row, by
`db:reslug --apply`. No migration and no schema change. Previously 2026-12-12 — the **QA improvement release**: section 28. Ten commits, four of them this
session, covering the Verified plan's allowance table, the listing editor, selectable Popular
Category icons (`S0042`), custom admin roles with revocations that survive a re-seed (`S0043`), the
owner Services section (`S0044`), listing management on the admin surface behind a new
`listings.edit.moderated` permission, staff editing of a listing's opening hours and offerings, and
the removal of the last dead navigation mechanism. **`S0042`, `S0043` and `S0044` are applied to
`hyderab3_qa2_hl_db`**; `SchemaContract.MinimumSchemaVersion` is 44. All **37** database checks pass
against it, and `npm run verify` is exit 0 — 574 script tests, 80 web tests, 1,196 unit tests, 380
integration tests, two production builds, 0 warnings. (The script figure read 653 until 2026-12-12;
`npm run test:scripts` on that commit reports 574. Corrected in section 30.) Every commit is **pushed to
`origin checkpoint/db-target-guard-enforcement`**; four GitHub Actions runs deployed the QA API
(`48921654851`, `48923289228`, `48926270259`, `48946776268`, `48947747062`) and every one succeeded,
and both QA Vercel projects redeployed Ready from the same pushes. The deployed API was probed after
each container recycle. **Not tested, and stated as such: the Cashfree sandbox payment lifecycle**
(see section 29, which corrects this: QA *is* configured for sandbox, but a checkout still needs an
owner session), and **page-level
browsing of either QA site**, which needs a signed-in browser because Vercel Deployment Protection
answers an unauthenticated fetch with a redirect to its own sign-in. No real email, SMS, enquiry or
payment was sent, no Playwright was used, and no customer row was deleted or rewritten.
Previously 2026-12-08 — **enquiries now follow verification**: section 26. The enquiry channel is
a verified listing's. The public contact form is hidden on an unverified listing, the owner's
dashboard shows it locked per listing and account-wide, and the API refuses a post to an unverified
listing with 403 — so a direct request cannot get round either. One source of truth,
`dbo.listing_entitlements.is_verified`, which the Verified badge already reads, so verification
arriving or being revoked moves the gate with nothing to run. **No migration and no schema change.**
Existing enquiry rows, the owner's inbox and the email notification are untouched. `npm run verify`
exit 0 (80 web tests, 1,562 .NET tests, 0 warnings). **Committed as `66fdb4e`, pushed, and deployed
to the QA API and the QA main website**, with both deployed surfaces probed: the API answers 403 to
a valid enquiry on an unverified listing and the website serves no form on one. The staff site was
not deployed and did not need to be. Two test enquiries were stored by a probe that caught the old
build mid-swap; they were **deleted on instruction** afterwards, verified gone, with the two
notification rows kept — sections 26c and 26d, which also record that exactly **one** real email
reached the QA owner's own inbox. No Playwright and no database check.
Previously 2026-12-08 — the **business URL structure** changed to `/{category}/{area}/{business}`: section 25, committed as `56ba122`, **pushed** and **deployed to all three QA targets**, with the deployed redirects probed. Every city-first business URL permanently redirects to it in one hop, deleted listings are now tombstoned at both addresses, and the sitemap, canonicals, social metadata and structured data all follow the API's one builder. `npm run verify` exit 0. No migration, no schema change and no Playwright suite. Previously 2026-12-08 — the **home page search row** corrected: section 24f, `02a29ba`, redeployed to the QA main website only, **not pushed**. Previously 2026-12-07 — the **All Listings page and distance filters**: section 24, committed as `a3a7532` and **deployed to the QA main website** from the working tree; **not pushed**, and the QA API and staff site were not deployed. `npm run verify` exit 0, and the deployed pages were probed. **No Playwright suite was run.** Previously 2026-12-07 — the **search autocomplete**: section 23, **committed as `d32bd0a`, pushed
and deployed to QA Vercel** (sections 23h–23i). The search box no longer opens a
list of every category on click; from two characters it suggests matching businesses, categories and
areas from one debounced lookup over the reads that already existed. `npm run verify` exit 0, and the
deployed site was probed with real QA rows. The QA API was **not** deployed and did not need to be.
Previously 2026-12-06 — the **QA completion release**: section 21. Deployed to all three QA
targets, walked with a real owner OTP, and **the first real emails this project has ever sent were
accepted by Resend** (section 21j) — including both new S0039 kinds. One further gap was found by
the walk-through and fixed: a listing created straight into the review queue told the owner nothing
(section 21l). Three sessions' uncommitted
work was reconciled and reviewed, two comments that named non-existent tests were corrected, one new
defect was found and fixed (a check-then-insert race in the taxonomy-suggestion duplicate rule,
section 21b), **`S0039` was applied to `hyderab3_qa2_hl_db`** and all 35 database checks passed
against it, and `npm run verify` passed end to end from a clean `npm ci` — 345 script tests, 47 web
tests, both production builds, 0 .NET warnings, 1,535 .NET tests, 0 failures, exit 0. Previously
2026-12-06 — the **Resend email system** was implemented locally: section 20. A branded responsive template set, three new notification events (registration, listing submitted, staff notified), an allow-list that fails closed so delivery cannot reach a real customer by accident, three-layer duplicate-send protection, and `S0039`. Nothing was sent, committed, pushed, deployed or migrated by that work, and the QA database was not touched. `npm run verify` passed, exit 0. Also 2026-12-06 — **QA is deployed and Cashfree is live in sandbox**: section 19. The API
and both websites were deployed from the working tree (no push); the deployed API serves the
Cashfree routes and 404s both PayU routes, and the website's CSP no longer names PayU. The sandbox
credentials authenticate, Cashfree accepts the order body, and webhook signature verification is
proven on the deployed endpoint — including that a correctly signed "SUCCESS" for an unpaid order
grants nothing. **No payment was completed**: that needs a browser and one real SMS. Section 19a
also resolves section 17 — **the live database is correct**; a migration this repository does not
have (`S0035__entitlements_contract_and_staged_media_keys.sql`) fixed it on 2026-11-25, and the
defect is repository-only. Also 2026-12-06 — the **PayU removal was finished** and the QA Azure App Service moved to
**Cashfree sandbox**: section 18. The deployed QA API is still the PayU build, so every paying route
there now answers 503 until the Cashfree build is deployed with approval. `npm run verify` passed in
full. Cashfree is locally implemented and QA-configured; it is **not sandbox-tested**. Also
2026-12-06 — a defect in `dbo.listing_entitlements` was found by reading the
migrations: **S0034 re-stated the view from S0009 and dropped two columns S0020 added**, which six
places still read. Documented in **section 17**, with the evidence separated from what is still
unverified: nothing was executed against a database, no migration was written or run, and no
application file was changed. Previously 2026-12-05 — the **PayU-to-Cashfree migration** was completed locally and verified by
build and test only: see section 16. Nothing was committed, pushed, deployed or migrated by that
work, no payment was attempted and no credential was read or set. Also 2026-12-05 — the
**city-first URL and SEO architecture** was implemented locally: see
section 14. Nothing was committed, pushed, deployed or migrated, and the QA database was not written
to or read from by that work. Previously 2026-12-02 — the owner **account deletion** release: committed, pushed, migrated and
deployed, with sections 5, 6, 8, 10.2, 11 and 12 re-measured against the live environment. Release
commit **`23e90ed`** (`feat: secure owner account deletion lifecycle`). Previously 2026-12-01 —
section 5 re-measured and corrected (migration state, connection state), section 12 item 1 closed.
Commissioned 2026-11-30. Branch `checkpoint/db-target-guard-enforcement`.

## 1. Purpose

This document is the QA environment's dedicated status and work-tracking source of truth.

The QA environment is independent of DEV and must only use explicitly approved QA resources.

## 2. Environment Isolation

- This repository is the QA project only.
- DEV repository, resources, credentials, secrets, configurations, and infrastructure are strictly
  off-limits.
- Do not inspect or compare against DEV.
- QA and DEV must be treated as completely independent environments.

**How the QA target was established.** The owner verified it in VS Code and supplied it directly.
Their VS Code profile was never read by this work: it may also hold DEV connections, and reading it
would be inspecting DEV configuration. See section 5.

## 3. Project Architecture

Refer to `CLAUDE.md` for the project's architecture, technology stack, coding rules, and shared
technical constraints.

## 4. QA Objective

**Status: still not defined.**

The commissioning run below prepares the environment for *any* objective; it does not choose one.
The scope and acceptance criteria for what QA is meant to prove must still be confirmed.

## 5. The QA database target

| | |
|---|---|
| **Server** | `198.38.93.235`, port 1433 — verified by the owner, shared with production and an unrelated application |
| **Catalogue** | `hyderab3_qa2_hl_db` |
| **Connection string** | **set, in user-secrets** (not in any file). Its value has never been read or printed by this work |
| **Guard verdict** | `npm run qa:preflight` → **`db target: approved QA server`**, catalogue `hyderab3_qa2_hl_db`, resolved from user-secrets, exit 0 |
| **Connected?** | **Yes, and written to, 2026-12-02.** `S0037` was applied by `npm run db:migrate` with the owner's approval — the first write this repository has made to the QA database. `npm run db:check` and the API's `db-verify` have also connected since; both leave nothing behind, the checks because each one rolls back. Read-only connections before that, from 2026-12-01 |
| **Migration state** | **Verified, 2026-12-02.** `S0037__account_deletion.sql` is **applied**, and `db-verify` answers `schema: OK - All 36 migration(s) up to schema version 37 are recorded as applied` with 37 scripts in the journal. The QA database is at **schema version 37**, and nothing is pending |

**Every migration in the repository is applied on QA, through `S0037`.** This is worth stating
because `docs/PROJECT_STATUS.md` says S0030–S0034 "have not been run anywhere" — that statement is
about the *original* environment and is not true of this database. The consequence that matters:
`SchemaContract.MinimumSchemaVersion` is **37** (raised from 36 by the account deletion work in
`23e90ed`, and from 34 before that by the multiple-SEO-configuration work in `3dbc55c`) and it is
satisfied — `db-verify` was **run** against QA on 2026-12-02 rather than reasoned about, and
answered OK, so the deployed API is not running ahead of its schema.

> **Correction, 2026-12-01.** This section previously recorded the database at **S0034** with
> `S0035` pending, and that stale line was taken at face value during a later investigation into QA
> latency — it produced a confident and wrong diagnosis (missing SEO columns causing 500s on
> `/api/v1/public/page-meta`). The migration state above is now measured rather than remembered. The
> lesson is worth keeping: a status file that is read as evidence has to carry the date it was
> measured, which is why every row in this section now does.

**What `npm run db:migrate` would do now that nothing is pending** — still not nothing, which is the
part worth keeping:

1. apply **no migrations**, because there are none left to apply;
2. **re-apply the four reference seeds** `R001_hyderabad_localities`, `R002_categories`,
   `R003_roles_permissions`, `R004_plans`, which DbUp re-runs on every migrate by design. They are
   idempotent — proved by repeated runs on 2026-10-21, and `R004_plans` updates only name, price and
   sort order, leaving `media_limits_confirmed` alone — but they are still **writes to the QA
   database**, so a migrate is never a read-only operation, even with an empty queue.

`--what-if` lists those seeds for exactly that reason: "no migrations pending" does not mean "nothing
would run".

**No migration and no seed was executed by the 2026-12-01 verification.** That is a property of the
code, not a promise: `--what-if` returns from `MigrationRunner.Run` before both `PerformUpgrade`
calls and before `ApplySeedFiles`, `ReportPending` only reads the journal and lists seed *filenames*,
and there is no `EnsureDatabase` call anywhere in `backend/`, so it cannot create a database either.

**The 2026-12-02 migrate did write**, because it was an approved write: one migration, `S0037`,
inside a per-script transaction (DbUp is configured `WithTransactionPerScript`, and the script is not
named `.notx.sql`), followed by the four reference seeds exactly as described above. `--what-if` was
run first and listed `S0037` as the **only** pending script, and the target guard printed
`db target: approved QA server`, catalogue `hyderab3_qa2_hl_db`, before the command was spawned.
`S0037` also asserts its own post-conditions at the end and throws — rolling itself back — if the
columns, the widened status constraint and the filtered index are not all present. It did not throw.


## 6. VERIFIED

Each line here was executed in this repository on 2026-11-30 and observed, not inferred.

| Area | Result |
|---|---|
| `npm install` | **passed**, exit 0, 0 vulnerabilities |
| `npm run verify` | **passed end to end, exit 0** — every step executed, nothing skipped or blocked |
| `npm run check:migrations` | **passed** |
| `npm run test:scripts` | **passed — 182 of 182**, 0 failed (174 before the guard work, 8 added by it) |
| `npm run typecheck` | **passed**, both workspaces |
| `npm run build` | **passed**, both production builds compiled |
| `dotnet build BusinessDirectory.sln` | **passed — 0 errors, 0 warnings** |
| `dotnet test BusinessDirectory.sln` | **passed — 1,275 of 1,275** (916 unit + 359 integration), 0 failed, 0 skipped |
| Toolchain | .NET SDK `10.0.404` present and pinned by `global.json`; Node `v26.13.1` |
| Git identity and remote | `origin` = `dev-hydlinks/hyderabad-links-QA-01`, git user `dev-hydlinks` — correct per the isolation rules |
| Database target guard | **enforcing.** `node scripts/check-db-target.mjs` reports `NOT FOUND` (no connection string anywhere), exit 2. Nothing can reach a database by accident. Extended on 2026-11-30 to admit an approved remote QA server (section 10.1); **18 of 18** of its own tests pass, and `npm run verify` is still green after the change |
| API startup (Development) | **passed, 2026-11-30** — the API starts, listens on `:5080`, and announces `WARNING: Payments:Provider is 'payu' but Payments:MerchantKey, Payments:MerchantSalt and/or Payments:CallbackBaseUrl are not configured.` That warning is the designed state, not a fault. No database connection is made at boot: `db-verify` and `create-admin` are CLI-only paths, and `/health/live` runs no checks |
| PayU routes registered | **passed** — `/openapi/v1.json` lists `POST,GET /api/v1/payments/payu/callback` (tag `Payments`) and `POST /api/v1/webhooks/payu` (tag `Webhooks`). There is **no** `/subscription/verify` route, which is the point |
| PayU refusals, exercised against the running API | **passed** — `POST /api/v1/webhooks/payu` answers **503** with no salt configured (retriable, correct); `POST /api/v1/payments/payu/callback` answers **302** to `…/account/listings?payment=unavailable` rather than claiming success; the owner order route answers **401** anonymously. No database was touched by any of the three |
| Secret hygiene | No user-secrets exist for this project. All three local config files written by this run are confirmed git-ignored by `git check-ignore` |

**Two of these deserve naming, because they close long-standing unknowns in
`docs/PROJECT_STATUS.md`:**

1. **The backend suite passes.** It had not been executed since 2026-11-11 — a Windows Application
   Control policy blocked the test host on the original machine, so its state was *unknown*. On this
   machine it runs clean: 1,275 tests, 0 failures, and the six `CS8034` analyzer warnings that
   policy caused are absent.
2. **`npm run verify` exits 0.** It exited non-zero on 2026-11-20 for that same reason.

The counts are higher than `PROJECT_STATUS.md`'s historical 961 because this branch carries more
tests, not because anything was relaxed. No test was modified by this run.

### Account deletion release — executed and observed 2026-12-02

Commit **`23e90ed`** `feat: secure owner account deletion lifecycle`, 29 files, +2,521/−9, on
`checkpoint/db-target-guard-enforcement`. Everything below was run, not inferred.

| Area | Result |
|---|---|
| `npm run verify` | **passed end to end, exit 0** — migration check, script tests, both typechecks, both production builds, .NET build and the full .NET suite |
| `npm run check:migrations` | **passed**, including `S0037` |
| `npm run test:scripts` | **passed — 286 of 286**, 0 failed (21 of them the new `check-account-deletion.test.mjs`) |
| `dotnet test BusinessDirectory.sln` | **passed — 1,383 of 1,383** (1,014 unit + 369 integration), 0 failed, 0 skipped |
| `npm run db:migrate -- --what-if` | **`S0037` the only pending script**, against catalogue `hyderab3_qa2_hl_db` |
| `npm run db:migrate` | **`S0037` applied**, `Upgrade successful`, four reference seeds re-applied |
| `db-verify` | **`schema: OK`** — schema version **37**, all 36 required migrations recorded |
| `npm run db:check` | **all 34 database checks passed**, including the new `account_deletion.sql` (6 assertions). Transactional: every one rolls back, so nothing persisted |
| QA API deployment | **success** — Actions run `46753789941`, SHA `23e90ed3eff7452dc38b5a520aad71e3f2fa1a16`, jobs `test`, `build`, `deploy` all green, to `hyderabad-links-qa-api-01` |
| Vercel deployments | **both READY** — `hyderabad-links-qa-01-main-website` and `…-staff-website`, same commit |
| Live API probes | `/api/v1/public/plans` **200**; `POST /api/v1/me/deletion/otp/request` and `POST /api/v1/me/deletion` **401** anonymously; `POST /api/v1/auth/owner/deletion/revoke/otp/request` and `…/revoke` **400** (reachable without a token, refused at validation); `POST /api/v1/customer/deletion` **404** (not on the customer surface) |
| Live website probes | `/account/delete` **307** → `/login?tab=business&next=…`; `/login/deletion-requested?until=…` **200**; `/login/deletion-pending` **200** with proof parameters and **307** → `/login?tab=business` without them; the pending page renders the server's deadline and the cancel action |

**What the security work was.** The audit's Critical finding — that a 24-hour access token would
survive into `deletion_pending` — was **a false positive, and is recorded as one**:
`ActiveAccount.RequireActiveAccount(ActiveAccount.Owner)` is an endpoint filter on the whole
`/api/v1/me` group whose statement is `… WHERE id = @id AND status = 'active'`, so a pending or
deleted account was already refused 401 before any handler ran. Nothing needed fixing; what was
missing were the tests that would have said so, and they are now there. Three real findings were
remediated: the finaliser now refuses a database nobody named (`DeletionTargetGuard`, fail-closed on
a missing `--expect`, an unreadable connection string, or a mismatch); the per-phone hourly OTP
allowance is counted within the purpose's family, so codes spent signing in can no longer make the
code that *cancels* a deletion unobtainable, with the per-IP cap and the resend cooldown left
global; and an unreachable duplicate-request branch was removed.

**What has not been tested — see section 12.** No account has been requested for deletion,
cancelled or finalised anywhere, and **the end-to-end OTP lifecycle has not been exercised at all**.
The evidence above is per-layer: SQL against real QA rows, routes against the live deployment, and
gate logic in tests. It is not a test of the flow a person would actually walk.

## 7. CONFIGURED BUT NOT VERIFIED

Written and correct as far as static inspection goes; nothing has exercised them at runtime, because
running the API needs a database.

| Item | State |
|---|---|
| `backend/BusinessDirectory.Api/appsettings.Development.json` | **created** from the example (git-ignored). `Sms:Provider=console`, `Email:Provider=console`, `Auth:DummyOtpEnabled=false`, CORS `localhost:3000` + `3001`, payments and media left unset. **No `ConnectionStrings:Default`** — deliberately, so the guard reports the honest `NOT FOUND` rather than a verdict about a placeholder |
| `apps/main-website/.env.local` | **created** (git-ignored): `API_BASE_URL=http://localhost:5080`, `APP_ENV=LOCAL`, `SITE_URL=http://localhost:3000`, `REVALIDATE_TOKEN` empty |
| `apps/staff-website/.env.local` | **created** (git-ignored). The staff site ships no `.env.example`; keys were taken from the source that reads them (`lib/admin-api.ts`, `lib/super-admin-api.ts`, `proxy.ts`, `lib/revalidate.ts`, both Chrome components) |
| Local ports | API `:5080`, main `:3000`, staff `:3001` — matches `README.md` and `.claude/launch.json`. Port 3002 was the pre-2026-11-10 super-admin site and is correctly absent from CORS |
| Both websites' API target | Both default to `http://localhost:5080` in code *and* are pinned there explicitly. Neither can reach a DEV or production API |
| `CLAUDE.md` | **extended** with a new section: deployment approval, no real SMS/email/payment sends, secret handling, and never weakening the database guard. These were the real gaps — SMS, email and payment were not mentioned anywhere in the file before |

## 8. MISSING — the user must supply these

Nothing in the repository can produce them.

| What | Why it is needed | Keys |
|---|---|---|
| ~~QA database host + catalogue~~ | **Supplied and configured on 2026-11-30** — see sections 5 and 10.1 | — |
| **QA database connection string** | Set by the user via `dotnet user-secrets set "ConnectionStrings:Default" … --project backend/BusinessDirectory.Api`. Never in a file | `ConnectionStrings:Default` |
| ~~Azure CLI QA login~~ | **Authenticated** — confirmed again 2026-12-02: subscription `1aac81fb-…`, `hyderabad-links-qa-api-01` Running in `hyderabad-links-qa-rg` | — |
| ~~GitHub CLI QA login~~ | **Authenticated** as `dev-hydlinks` — confirmed again 2026-12-02; the deploy workflow's runs are readable, and `AZURE_WEBAPP_PUBLISH_PROFILE_QA` is present (section 11) | — |
| HYONWEB SMS credentials | Only if a real SMS test is ever approved. Console provider covers all local work | `Hyonweb:Username`, `Hyonweb:ApiKey`, `Hyonweb:SenderId`, `Hyonweb:TemplateId`, `Hyonweb:MessageTemplate` (optional) |
| Email provider | **Half-supplied, 2026-12-06.** `Resend__ApiKey` and `Resend__FromEmail=onboarding@resend.dev` are on the QA App Service and are now read by the code. Still needed before anything sends: `Email__Provider=resend`, and `Email__AllowedRecipients` set to the Resend account's own address — with `onboarding@resend.dev` as the sender, Resend accepts no other recipient, and an empty allow-list sends nothing at all (section 20) | `Email:Provider`, `Email:AllowedRecipients`; optionally `Email:SiteBaseUrl`, `Email:StaffBaseUrl`, `Email:AdminAddress`. A DNS-verified domain is needed only to send to anybody beyond the account owner |
| **Cashfree sandbox client id** | Only if payments are to be exercised. The adapter refuses to run without it | `Payments:ClientId` |
| **Cashfree sandbox client secret** | As above. **A secret** — user-secrets or an App Service setting, never a file. It is also the key the webhook signature is verified with | `Payments:ClientSecret` |
| **A Cashfree sandbox app** | Sandbox credentials are a separate pair from production ones, created under *Developers → API Keys* in the Cashfree sandbox dashboard. Without one, the only way to exercise a real payment is to take real money | `Payments:Environment=sandbox` |
| **The QA website domain whitelisted** | Cashfree's hosted checkout refuses to open from a domain that is not whitelisted in the merchant dashboard, and only `https://` is accepted — so this is needed as soon as checkout is opened from a deployed QA website rather than `localhost` | — |
| Media bucket (R2 or Azure) | Optional. Unconfigured storage answers 503, which is the correct QA state | R2: `Media:R2AccountId`, `Media:R2AccessKeyId`, `Media:R2SecretAccessKey`, `Media:BucketName`, `Media:PublicBaseUrl` |
| QA Vercel projects | Not identified. The two websites have no confirmed QA hosting target | — |

## 9. Integration status (code audited 2026-11-30)

Every integration refuses honestly when unconfigured. None can send anything today.

- **SMS — HYONWEB, not MSG91.** `Auth/HyonwebSmsSender.cs`. `GET https://smslogin.co/v3/api.php`
  with `username`, `apikey`, `senderid`, `mobile`, `message`, `templateid` in the query. Success is
  the presence of `campid` in the body — not the absence of the word "Error", which is a bug the
  adapter's comments record having fixed. The sender id must match a DLT-registered header and the
  message must match the DLT-approved template **exactly**, or the operator accepts the request and
  silently drops the message. All four credentials are required and are named individually when
  missing. The logged response body is capped at 500 characters and has the OTP redacted.
  `Sms:Provider` is `console` | `hyonweb` | `none`; unset means console in Development and *send
  nothing* everywhere else. **`PROJECT_STATUS.md` still documents MSG91 throughout and is stale.**
- **Email — written, allow-listed, and still unsent.** `Notifications/EmailSender.cs`,
  `ResendEmailSender.cs`, `AllowListedEmailSender.cs`, `EmailLayout.cs`, `EmailTemplates.cs`.
  `console` prints the whole message to the API console; anything unconfigured throws
  `"No email provider is configured (Email:Provider)."` and the attempt is recorded as a `failed`
  notification rather than reported as sent. A `resend` provider with no key is caught at startup
  with a warning. A Resend adapter **does** exist here — `PROJECT_STATUS.md` says no adapter was
  written, and is stale on that too. **Rebuilt and extended on 2026-12-06: see section 20.** Eight
  notification kinds now, a branded responsive template set, and delivery restricted to an
  allow-list that fails closed. **No real email has ever been sent from this repository**, so the
  integration remains unproven whatever the code says.
- **Payments — PayU, and nothing else (D60, 2026-11-30).** `Payments/PaymentGateway.cs`,
  `PaymentSettings.cs`, `PayUHash.cs`. The previous gateway was removed entirely: adapter, settings,
  routes, UI, tests and documentation. Unconfigured, every paying route answers 503 and writes
  nothing. `IsLive` reads `Payments:Environment` and `LiveModeBlocked` refuses the live environment
  unless `Payments:LiveModeApproved` is true.

  **How a payment is proved, which is the part worth knowing.** The owner's browser posts a
  hash-signed form to PayU's hosted page; PayU posts the result back to the **API**, not to a
  website; the API checks PayU's response hash, checks the merchant key, and then asks PayU directly
  with `verify_payment` before anything is granted. A hash proves who composed the message and not
  that money moved — a genuine PayU message can say `pending`, and a success can be replayed by the
  customer's own browser — so the server-to-server answer is the only one acted on. There is
  deliberately **no route a browser can call to claim a payment succeeded**, and an integration test
  asserts the old one is gone.

  Handled: success, failure, cancellation, pending, duplicate callbacks, replays, amount mismatch,
  and a result for a transaction this database never opened. A failure can only move an attempt that
  is still `created`, so a late failure cannot take away a year that was genuinely paid for.
- **Media.** `Media/MediaStorage.cs`, `R2MediaStorage.cs`. R2 or Azure Blob; `UnconfiguredMediaStorage`
  throws and uploads answer **503 while writing no database row**, so no file is ever recorded as
  stored when it is not. `Media:PublicBaseUrl` is mandatory for R2. Local development works fully
  without storage — only photo, logo and video features are unavailable.

## 10. BLOCKED / REQUIRES APPROVAL

### 10.1 The QA database target — configured, and what now protects you

**Resolved on 2026-11-30.** The owner verified the QA target in VS Code and approved it; the guard
is configured for it. Nothing has connected to it.

| | |
|---|---|
| **Approved QA server** | `198.38.93.235` (port 1433) — exact address, in `APPROVED_QA_SERVERS` |
| **Approved QA catalogue** | `hyderab3_qa2_hl_db` — passed as `--expect` by every `db:` script |

**The server is shared, and that is the whole point of the design.** `198.38.93.235` also hosts the
production catalogue `hyderab3_workingmodel` and an unrelated application — one SQL Server 2022
Express instance. The address therefore remains in `PRODUCTION_HOSTS` as well, and approving it
*moved* the protection rather than removing it:

| | Before | After |
|---|---|---|
| That address | refused outright; no `db:` command could reach the server | reachable |
| What separates QA from production | the host | **the catalogue** |

Four things carry that, and none may be weakened:

1. **`--expect` is mandatory for a remote target.** A connection string naming
   `hyderab3_workingmodel` is refused — right host, wrong catalogue. Tested.
2. **The destructive verbs cannot reach it at all.** `db:reset`, `db:seed-dev` and `db:repair` pass
   `--local-only`, which refuses every remote target. Nothing can reset or re-seed anything on the
   shared host. Tested.
3. **The entry is an exact address, never a pattern.** `198.38.93.236`, `198.38.93.2`,
   `1198.38.93.235` and `198.38.93.235.evil.example` are all refused. Tested.
4. **A second entry cannot appear quietly.** A test asserts the allow-list's exact contents and
   fails if anything is added. It was mutation-checked: adding a host makes it fail.

Every other production host — `hyderabadlinks.com`, `vercel.app`, `azurewebsites.net`,
`database.windows.net` — is refused exactly as before.

`db:migrate`, `db:check`, `db:export` and `db:baseline` may now use the QA server, each only against
`hyderab3_qa2_hl_db`. The guard still reports `NOT FOUND` until a connection string exists, which is
the owner's to set in user-secrets.

**Related, and deliberately not changed:** `backend/BusinessDirectory.IntegrationTests/TestDatabase.cs`
is a separate opt-in guard for the .NET positive-path *write* tests (`HL_TEST_DATABASE`). It requires
a catalogue whose name contains `test` or `_tst`, so it would refuse `hyderab3_qa2_hl_db`. Those
tests skip when the variable is unset, which is the normal state, and loosening a production
protection was not in scope. Raise it if those write tests are ever wanted against QA.

### 10.2 Everything else awaiting approval

- ~~**Azure CLI and GitHub CLI logins.**~~ Both authenticated by the owner; see sections 8 and 11.
- **Database writes** remain per-approval, one at a time. Two have been approved and made: the
  `S0037` migration on 2026-12-02 (section 5) and the reference seeds that every migrate re-runs.
  Everything else — a seed, a reset, a repair, an export — is still unapproved and untried, and the
  destructive verbs cannot reach a remote target at all (section 10.1).
- **Deployments** remain per-approval, one at a time. Several have been approved and made; the most
  recent is `23e90ed` on 2026-12-02 (section 11). **The trap is unchanged and still the thing to
  remember: `.github/workflows/deploy-qa-api.yml` deploys to `hyderabad-links-qa-api-01` on every
  push to `checkpoint/db-target-guard-enforcement` touching `backend/**` — on this branch a push
  *is* a deployment, and the four `ci-*.yml` workflows only run on `main`, so the only thing in
  front of it is the deploy workflow's own `test` job.**
- **The scheduled account deletion finaliser is deliberately disabled, and its gate has now been
  observed holding.** `.github/workflows/finalise-account-deletions.yml` is committed, so its hourly
  `schedule` trigger is live — but every step is gated on `vars.RUN_ACCOUNT_DELETIONS == 'true'` and
  the repository has **no variables set at all**, so the job does nothing and says so.

  **Corrected 2026-12-02.** This said the workflow *had never run*, which was true when written and
  is no longer. It has run **three times**, all on the `schedule` event, all **successful**:

  | Run | When | Outcome |
  |---|---|---|
  | `46773876708` | 2026-12-01 23:52Z | success |
  | `46794185249` | 2026-12-02 02:19Z | success |
  | `46815738476` | 2026-12-02 05:15Z | success |

  All three did the same thing, and it is the right thing. From the step outcomes of each run:
  `Explain and stop when the job is not switched on` **ran**, and `Checkout QA repository`,
  `Setup .NET 10` and `Finalise the deletions that are due` were all **skipped**. The log of each
  says only `RUN_ACCOUNT_DELETIONS is not 'true', so no account was finalised.` **No account was
  finalised, and no database connection was made** — the step that would have opened one never
  executed, and nor did the checkout, so neither the command nor the repository was ever present on
  the runner, and `ConnectionStrings__Default` was never placed in an environment.

  Note the schedule's real behaviour: the cron is `17 * * * *`, but GitHub ran these late and not
  every hour. That is ordinary for scheduled workflows and is why the command is written to be
  idempotent and retry-safe — a missed hour is caught by the next run.

  Turning it on is an explicit approval of its own. The command it would call also refuses to run
  without `--expect hyderab3_qa2_hl_db` matching the connection string's catalogue.
- **Any real SMS, email or payment.** Not attempted — but note what is now configured on the
  deployed API, in section 11: this is no longer a case where an accidental send would fail.

## 11. Deployment readiness

Connectivity audited 2026-11-30, read-only. Rows carrying a 2026-12-02 date were re-measured
during the account deletion release; the rest are as audited.

| Piece | State |
|---|---|
| QA API workflow | **exists and has run successfully 9 times, 0 failures** (counted 2026-12-02; latest is the account deletion release `23e90ed`) — `deploy-qa-api.yml`, target `hyderabad-links-qa-api-01`, triggered by pushes to `checkpoint/db-target-guard-enforcement` touching `backend/**` |
| `AZURE_WEBAPP_PUBLISH_PROFILE_QA` | **present**, created 2026-11-24T23:23Z — five minutes before the first deployment, which is what made it work |
| GitHub CLI | **connected** as `dev-hydlinks`, scopes `gist, read:org, repo, workflow`; `dev-hydlinks/hyderabad-links-QA-01` readable |
| Remote branches | **one**: `checkpoint/db-target-guard-enforcement`. There is no `main` on the QA remote, so the four `ci-*.yml` workflows (which trigger on `main`) have never run here — the deploy workflow is the only CI this repository has |
| Azure QA | **connected** via `azqa`: subscription `1aac81fb-…`, `hyderabad-links-qa-api-01` Running on `DOTNETCORE|10.0` in `hyderabad-links-qa-rg` |
| QA Vercel projects | **verified 2026-11-30** via the Vercel CLI as `devhydlinks-7658`, team `hyderabad-links` (Pro). Both exist, both linked to `dev-hydlinks/hyderabad-links-QA-01`, both with the correct root directory and production branch, both **READY**. See the configuration gap below |
| App Service `Payments__*` | **present now** (read 2026-12-02, names and non-secret values only): `Payments__Provider=payu`, `Payments__Environment=test`, `Payments__CallbackBaseUrl`, `Payments__ReturnBaseUrl`, and `Payments__MerchantKey` / `Payments__MerchantSalt` both **set**. `Payments__LiveModeApproved` is **absent**, so the live environment stays refused |
| App Service SMS | **`Sms__Provider=hyonweb`, and all four `Hyonweb__*` credentials are set** (read 2026-12-02). **The deployed QA API can send real, paid SMS to real phones.** Console-only is the *local* state, not the deployed one. This is why the account deletion lifecycle has not been walked end to end (section 12), and why the only OTP probes made against the deployment used malformed numbers, which `PhoneNumber.TryNormalizeIndia` refuses with 400 before `OtpFlow.SendCode` is reached |
| App Service `Auth__DummyOtpEnabled` | **absent**, so dummy OTP is off on QA and every code is a real SMS |

### The QA websites, and the one thing that was actually broken

| | main-website | staff-website |
|---|---|---|
| Linked repo | `dev-hydlinks/hyderabad-links-QA-01` ✓ | same ✓ |
| Production branch | `checkpoint/db-target-guard-enforcement` ✓ | same ✓ |
| Root directory | `apps/main-website` ✓ | `apps/staff-website` ✓ |
| Latest production deploy | READY ✓ | READY ✓ |
| Serves | **200**, with **33 category links from the live QA API** ✓ | `/` → 307 → `/login` → **200** ✓ |
| Environment variables | `API_BASE_URL`, `REVALIDATE_TOKEN` | `API_BASE_URL`, `REVALIDATE_TOKEN`, `MAIN_SITE_URL` |

All set on the **production** target, 2026-11-30, and both projects redeployed to pick them up.
`REVALIDATE_TOKEN` is one generated value shared by the two projects; it was written straight to
Vercel and never printed anywhere.

**What that fixed: staff changes now reach the public site at once.** `revalidatePublicPages` returns
silently when `MAIN_SITE_URL` or `REVALIDATE_TOKEN` is missing, and `/api/revalidate` answers 503
without a token — both by design, so a misconfigured deployment is *slower* rather than broken. With
all three unset, every staff change (SEO overrides, approvals, blog edits, taxonomy changes) waited
out the public site's 60-second cache, and an admin who saved an SEO title and reloaded the page
reasonably concluded it had not worked. Confirmed by the endpoint moving from **503** to **401**.

**The gap this used to leave is closed.** Refreshing pages was never enough on its own: every page
reads its override from one shared fetch, so a re-rendered page read the same cached list and showed
the old title again for up to five minutes. That fetch is tagged `page-meta` now, `/api/revalidate`
accepts an allow-listed set of tags, and every SEO action sends it — so a save, an edit, a publish
and a delete all invalidate the data as well as the pages that display it. It also fixes the case a
path could never cover: a configuration addressed by numeric entity id, where no public path can be
built at all.


> **Closed, and re-measured 2026-12-02.** This section used to say that
> `hyderabad-links-qa-01-staff-website` had **no** environment variables, which broke staff sign-in
> on the deployed site: `API_BASE_URL` falls back to `http://localhost:5080` in
> `apps/staff-website/src/lib/admin-api.ts`, `super-admin-api.ts` and `proxy.ts`, and that fallback
> is evaluated **on Vercel's server**, where nothing listens on 5080. The `/login` page rendered
> because it needs no API; the moment credentials were submitted, every call failed. That is fixed
> — the variable is set — and the diagnosis is kept because the failure mode is worth recognising
> again.

**What each project actually has**, read from Vercel on 2026-12-02 (names and targets only, no
values):

| Project | Production environment variables |
|---|---|
| `…-main-website` | `API_BASE_URL` (production, preview, development), `REVALIDATE_TOKEN` |
| `…-staff-website` | `API_BASE_URL`, `APP_ENV`, `MAIN_SITE_URL`, `REVALIDATE_TOKEN` |

Still absent, in order of how much it matters:

- **`APP_ENV` on main-website.** The code reads `process.env.APP_ENV ?? "LOCAL"`, so the deployed
  main site still reports itself as `LOCAL` and shows the sign-in page's development hint. The staff
  site has it, so its environment badge is right.
- **`SITE_URL` on main-website.** Not urgent: `format.ts` falls back to Vercel's own
  `VERCEL_PROJECT_PRODUCTION_URL`, so canonicals resolve to the `.vercel.app` host rather than to
  localhost — the failure that bit this project before cannot recur here. Setting it is still the
  honest thing once QA has a chosen origin.
- **`MAIN_SITE_URL` on main-website** is not needed (it is the staff site that calls the main site's
  revalidation route), and both projects hold `REVALIDATE_TOKEN`, so staff changes do reach the
  public site at once.

**One mismatch worth a decision, not a fix:** both projects build on **Node 26.x**, while the
repository pins `engines.node` to `24.x` and the CI workflows use Node 24 — and `README.md` states
the Vercel projects build on 24.x. Builds are succeeding, so this is drift rather than breakage, but
the repository and the deployment currently disagree about the runtime.


### What is actually running on the QA API, and why it matters

**This is no longer the awkward situation it describes below.** As of 2026-12-02 the running build
is Actions-deployed from a commit on the remote: **`23e90ed`**, SHA
`23e90ed3eff7452dc38b5a520aad71e3f2fa1a16`, Actions run `46753789941`, all three jobs green. It
therefore contains the PayU work, the SEO work, the Add Listing fixes and account deletion. The API
answers `/api/v1/public/plans` with 200, so it is serving and reading the QA database.

Kept for the history, and for the lesson in it:

> The active deployment used **not** to be the PayU work. Timeline from the Azure deployment history
> and the GitHub Actions runs together:
>
> | When | How | What |
> |---|---|---|
> | 2026-11-24 23:28Z | GitHub Actions | first deploy |
> | 2026-11-25 18:28Z | GitHub Actions | commit *"Replace MSG91 SMS provider with HYONWEB"* |
> | 2026-11-25 19:52Z | **by hand** (not Actions) | the deployment that served traffic until 2026-12-01 |
>
> The newest deployment having been pushed by hand meant what was running did not necessarily
> correspond to any commit on the remote — so the running build was not a reliable record of
> anything. A later deployment replaced it, which is what fixed it.

## 12. Exact remaining tasks

**Awaiting the owner's approval (each is a write, or costs money):**

1. ~~**Apply `S0035`**~~ — **done.** Verified applied on 2026-12-01, along with `S0036`; nothing is
   pending (section 5). A `npm run db:migrate` would now apply no migration and only re-run the four
   idempotent reference seeds, so it is a write with nothing to gain and is **not** a next step.
2. ~~**Run `npm run db:check`**~~ — **done, 2026-12-02: all 34 passed** against QA, including the
   new `account_deletion.sql`. They insert, assert and roll back, so nothing persisted.
   `payu_payment_verify` reports a SKIP, honestly, because no payment has ever been recorded.
3. **Cashfree sandbox credentials** into user-secrets (`Payments:ClientId`,
   `Payments:ClientSecret`), with `Payments:Provider=cashfree` and `Payments:Environment=sandbox`.
   The production dashboard pair does **not** authenticate against `sandbox.cashfree.com`.
4. **`create-admin`** to make the first QA super admin — still the only way to make the first one.

**The account deletion lifecycle has not been tested end to end, and that is the next real gap.**
Nothing below should be read as a claim that it has. What exists is per-layer evidence (section 6):
the SQL against real QA rows, the routes against the live deployment, the gate logic in tests. No
account has been requested for deletion, no deletion has been cancelled, and no deletion has been
finalised — not in QA, not anywhere.

Two things block the walk-through, and each needs the owner's decision, not a workaround:

- **A code cannot be received without a real SMS.** The deployed QA API has
  `Sms__Provider=hyonweb` with all four credentials set (section 11), so an OTP request with a valid
  Indian mobile number sends a real, paid message to a real phone. That needs approval for the one
  test, and a number that is not the owner's personal account.
- **Or `Auth:DummyOtpEnabled` on the QA App Service**, which would make every code a known constant
  for as long as it is set. That is a deliberate weakening of authentication on a deployed
  environment: approval first, scoped to the test, and switched off afterwards.

The finaliser half (what happens when the seven days run out) is separately gated: see section 10.2.
Testing it means either waiting out a real deadline or dispatching the workflow by hand against an
account created for the purpose — and the workflow is off, by design, until somebody sets
`RUN_ACCOUNT_DELETIONS`.

**Then, in order:**

5. Start the API and both websites; walk all four sign-ins. None has been run end to end since
   2026-11-10, and none has ever run against this database.
6. Exercise a Cashfree **sandbox** payment from the owner dashboard. The browser-return half is
   testable locally; Cashfree's server-to-server webhook cannot reach `localhost` and needs the
   deployed API.
7. ~~**Replace** `Payments__*` on `hyderabad-links-qa-api-01`~~ — **done 2026-12-06, section 18.**
   `Payments__Provider=cashfree`, `Payments__Environment=sandbox`, `Payments__ApiVersion`,
   `Payments__ClientId` and `Payments__ClientSecret` are set; `Payments__MerchantKey` and
   `Payments__MerchantSalt` are deleted; `Payments__LiveModeApproved` stays absent. **Still open:**
   registering `POST <api-host>/api/v1/webhooks/cashfree` in the Cashfree **sandbox** dashboard —
   the MCP connector answers 403 on webhook configuration, and the route 404s on the deployed build
   anyway, so it has to wait for the deployment.
8. ~~Identify or create the QA website deployment, so `Payments:ReturnBaseUrl` points somewhere
   real.~~ — **done 2026-12-06:** `https://hyderabad-links-qa-01-main-website.vercel.app`, confirmed
   against the Vercel QA project's production URL and already the value on the App Service.
9. `gh auth login` as `dev-hydlinks`, to confirm `AZURE_WEBAPP_PUBLISH_PROFILE_QA` exists.
10. Define the QA objective and acceptance criteria (section 4) — still open, and it decides how much
    of the above is actually wanted.

## 13. Instructions for Status and Next Steps

- `CLAUDE.md` is the mandatory rules file.
- `docs/PROJECT_STATUS.md` provides shared project architecture and historical context. **It is
  stale on SMS (says MSG91; the code is HYONWEB), on email (says no adapter; one exists, and
  section 20 extended it), and its
  "next step" section describes the original environment, not QA.** Treat its migration table as
  evidence about the *original* production database and about nothing in QA.
- This file (`docs/QA_STATUS.md`) governs QA-specific status, blockers, scope, and next steps.
- Never blindly follow DEV, production, or original-environment next-step instructions from
  `PROJECT_STATUS.md`.
- When instructions conflict or the target environment is unclear, stop and ask the user.
- Do not make assumptions about the QA database or infrastructure.

## 14. City-first URL and SEO architecture (2026-12-05)

Implemented and committed locally as **`7ffde85`** on `checkpoint/db-target-guard-enforcement`,
**not pushed**. 85 files, +7,150 −1,514. The scheme and its reasoning are in
`docs/seo-architecture.md`; the decisions are **D61–D77** in `docs/decisions.md`.

Four changed files were deliberately left out of that commit, and are still uncommitted in the
working tree: `global.json` (its only change adds a machine-specific absolute SDK path),
`LoginTabs.tsx` and `scripts/check-login-auth-state.test.mjs` (unrelated sign-in work, and a pair
— the test reads the component's source, so splitting them would commit a failing test), and one
hunk of `package.json` (a `view-source` script pointing at an untracked file). `package.json`'s
other hunk — the two read-only `db:` scripts this work needs — is in the commit.

### What changed

Every public page moved under the city: `/hyderabad`, `/hyderabad/food`, `/hyderabad/beeramguda`,
`/hyderabad/beeramguda/restaurants`, `/hyderabad/beeramguda/restaurants/sri-krishna`. The old
category-first and `/areas/**` shapes permanently redirect (308), in one hop. `/areas` itself, the
A–Z locality index, is untouched and must never redirect. `/categories` and `/search` are unchanged.

The website now has one dynamic route, `app/[...path]/page.tsx`, which asks
`GET /api/v1/public/resolve` what a path means and does as it is told. Indexability became one
decision in the API (`IndexEligibility`) read by both the sitemap and each page's own `robots`
directive — the fix for 139 of the 167 URLs in the QA sitemap pointing at a page that asked crawlers
to stay away.

### Verified by running it

| Command | Result |
|---|---|
| `node scripts/check-migrations.mjs` | passed |
| `npm run test:scripts` | **313 passed, 0 failed** |
| `npm run test:web` | **33 passed, 0 failed** |
| `npm run typecheck` | passed, both websites |
| `npm run build` | passed, both production builds, exit 0 |
| `dotnet build backend/BusinessDirectory.sln` | succeeded, **0 warnings** |
| `dotnet test backend/BusinessDirectory.sln` | **1,083 unit + 369 integration = 1,452 passed, 0 failed** |
| `npm run verify` (all of the above in one run) | **exit 0** |

The builds log `ECONNREFUSED` because no API is running locally; that is the documented
degrade-gracefully path (`getCategories`, `getLocalities` and the sitemap each fall back), and both
builds still exit 0.

### The first migration attempt, and why it failed

`npm run db:slug-collisions` was run first, read-only, against the QA database
(`hyderab3_qa2_hl_db`, on the approved QA server; the guard printed its verdict before connecting).
It reported **no collisions**: no locality/category clash, no duplicate slug, no reserved word.

`npm run db:migrate` was then run **by the owner** and **failed**. S0038 was refused by its own
CHECK constraint:

> Number 547 — The INSERT statement conflicted with the CHECK constraint `url_slugs_slug_format`
> … table `dbo.url_slugs`, column 'slug'.

Three of the script's four backfills were terminated. DbUp uses `TransactionPerScriptStrategy`, so
**the whole script rolled back, journal row included**: `dbo.url_slugs` does not exist, the QA
database is exactly as it was before the attempt, and nothing needs undoing. That was confirmed
afterwards by a new existence line in `npm run db:slug-collisions`, which prints
`dbo.url_slugs does not exist yet, so S0038 has not been applied.`

**The data was never wrong. The constraint was.** The character class was written
`'%[^a-z0-9._-]%'` — hyphen last, which reads naturally and is how S0001 spells its narrower rule.
SQL Server's `LIKE` parses the trailing `_-]` as a *range* starting at `_` rather than as two
literals, so the hyphen falls outside the permitted set and the constraint rejects **every
hyphenated slug**. That is why 12 of 103 localities (`banjara-hills`, `lb-nagar`, `sr-nagar`, …) and
120 of 158 categories (`real-estate`, `restaurants-and-food`, …) were refused, and why the cities
backfill was the one that passed: `hyderabad` has no hyphen. S0001 gets away with `[^a-z0-9-]`
only because there its `-` follows the completed `0-9` range.

Hex dumps of the rejected slugs were read before changing anything, to rule out the other
explanation — an invisible character or a non-ASCII dash in the data. `real-estate` dumped as
`7200650061006C002D00650073007400610074006500`: plain ASCII, `2D` for the hyphen, nothing hidden.

The fix is the hyphen **first** in the class — `'%[^-a-z0-9._]%'`, which cannot be read as a range —
applied in three places, with the reason written out at each:

- `database/sqlserver/migrations/S0038__url_slug_registry.sql`
- `backend/BusinessDirectory.Api/Data/UrlReports.cs` (both occurrences)
- `database/sqlserver/checks/url_slugs.sql`

**The gate was also wrong, and has been fixed.** `db:slug-collisions` checked collisions and
reserved words but not the format rule, so it passed a database that the migration then refused —
exactly the late failure it exists to prevent. It now runs S0038's format predicate verbatim and
reports each offending slug with the sub-rule it broke, its byte length and a hex dump. Re-run after
the fix, it reports **"No collisions and no malformed slugs. S0038's backfill has nothing to
refuse."**

`npm run verify` was re-run after the fix: **exit 0** (313 script tests, 33 web tests, both
production builds, 0 .NET warnings, 1,452 .NET tests, 0 failures).

### S0038 applied to the QA database — 2026-12-05

After the corrected CHECK, the owner ran the remaining steps against
`hyderab3_qa2_hl_db`. All three succeeded:

| Command | Result |
|---|---|
| `npm run db:migrate` | **Upgrade successful.** `dbo.url_slugs` created, all four backfills inserted, database up to date. |
| `npm run db:check -- url_slugs` | **15 assertions passed.** First time the file had been parsed by SQL Server, and it parsed and passed. |
| `npm run db:url-map` | **264 addresses mapped, zero without a public page.** |

So the slug registry exists, S0038 is in `dbo.SchemaVersions`, and
`SchemaContract.MinimumSchemaVersion = 38` is now satisfied by the QA database:
`db-verify` will no longer refuse it, and the API may be deployed without
stranding itself.

`db:url-map` finding **zero addresses without a public page** is the one that matters most. It is
the check that the registry and the resolver agree: every row the registry holds resolves to a page
the website will actually serve, so no redirect points at a 404 and no canonical names a URL that
does not exist.

The three steps above were the last unverified part of this work against a real database. What
remains unexecuted is listed below.

### Still not run, and why

- **The hand-run rollback `database/sqlserver/manual/S0038_down.sql` has not been executed**, and
  should not be unless S0038 has to be withdrawn. DbUp must never run it; see that folder's README.
- **Nothing has been committed beyond the local implementation commit, and nothing has been
  pushed.** See the deployment trap below.

### The deployment trap, restated

`.github/workflows/deploy-qa-api.yml` fires on any push to `checkpoint/db-target-guard-enforcement`
touching `backend/**`, with no CI in front of it. This work touches 32 backend files, so **a push
is a deployment** to `hyderabad-links-qa-api-01`. It also raises the schema contract to 38 — which
the QA database now satisfies, so that ordering hazard is cleared and a deployment would no longer
strand the API against its own database. The approval requirement is unchanged: nothing has been
pushed, and a push needs explicit approval for the deployment it causes.

### Known gaps carried forward

- The sitemap is one file capped at 50,000 URLs. `truncated` is logged as an error when the cap is
  hit; splitting into a sitemap index is not done and is not needed at today's size.
- After a staff rename that changes a slug, the renamed page catches up within its ordinary
  300-second window rather than at once. The staff website is frozen for this release and sends the
  pre-edit slug; see D74, where the limit is stated rather than claimed away.
- `/hyderabad` has no staff SEO override, because `page_meta`'s CHECK cannot hold one. Giving it one
  needs a migration and a staff-website change (D75).
- A locality-plus-subcategory page has no SEO override either: `page_meta` is keyed by one entity
  and there is no such entity.
- Two of the three indexing gates are configured off (`Seo:Indexing`). Turning one on is a setting,
  not a code change.

## 15. The QA payment failure — root cause found 2026-12-05

**It is not a PayU problem.** PayU is configured correctly on the deployed QA API and was never
reached. The subscription screen answers **500** before a checkout can be prepared.

### What the QA API logged

From the QA API's own application log (`az webapp log download`, read-only), four times in
seventy-one seconds on **2026-12-04 at 16:53:45, 16:53:56, 16:54:07 and 16:54:16 UTC** — someone
pressing the page again:

```
fail: Microsoft.AspNetCore.Diagnostics.ExceptionHandlerMiddleware[1]
      An unhandled exception has occurred while executing the request.
      Microsoft.Data.SqlClient.SqlException (0x80131904): Invalid column name 'phone'.
         at ...OwnerSubscriptionEndpoints.ReadEntitlement(...) line 337
         at ...OwnerSubscriptionEndpoints.Get(...) line 180
```

### The cause, exactly

`backend/BusinessDirectory.Api/Endpoints/OwnerSubscriptionEndpoints.cs:327` selects `u.phone`:

```sql
SELECT e.effective_plan_slug, e.effective_plan_name, e.is_verified, e.paid_until,
       e.subscribed_plan_slug, li.status, b.name, u.name, u.email, u.phone
  FROM dbo.listings li
  ...
  JOIN dbo.users u ON u.id = bm.user_id
```

`dbo.users` has no `phone` column. It has **`phone_e164`** (S0002), and every other query in the
API — 29 of them — spells it that way. This one does not, so SQL Server refuses the batch and the
request becomes a 500.

The fix is one identifier: `u.phone` → `u.phone_e164`. Nothing else in the file needs to change;
the reader already treats ordinal 9 as a nullable string, and `PaymentCustomer`'s phone is optional.

### Why it blocks the whole payment, and why no test caught it

`ReadEntitlement` is called by **both** paying routes — `GET /api/v1/me/listings/{id}/subscription`
(the screen) and `POST .../subscription/order` (which prepares the checkout). So the owner cannot
see the price and cannot start a payment; the failure is upstream of the gateway entirely.

Nothing caught it because nothing executes that SQL against a real schema:

- the .NET integration tests run **without a database**, deliberately (CI has none), so a bad column
  name is invisible to them;
- `database/sqlserver/checks/payu_payment_verify.sql` reports **SKIP** when no payment has ever been
  recorded, which is still true;
- `SchemaContract` declares a schema *version*, not a column list, so it cannot see this.

It arrived in **`5eaf34b`** (2026-11-30, *"Replace Razorpay with PayU, and fix the staff sign-in
500"*) — the rewrite that replaced the previous gateway. Introduced on 2026-11-30, first exercised
2026-12-04, found 2026-12-05.

### PayU itself, as configured on the deployed QA API

Read from App Service settings, values withheld except the ones that are not secrets:

| Setting | State |
|---|---|
| `Payments__Provider` | `payu` |
| `Payments__Environment` | `test` → posts to `test.payu.in`, takes no real money |
| `Payments__LiveModeApproved` | **absent**, so false — correct, and harmless while `Environment=test` |
| `Payments__MerchantKey` | present (value not read) |
| `Payments__MerchantSalt` | present (value not read) |
| `Payments__CallbackBaseUrl` | the API's own HTTPS hostname — correct, PayU can reach it |
| `Payments__ReturnBaseUrl` | a `*.vercel.app` hostname for the main website. **Not verified to be live**; section 8 still records the QA Vercel projects as unidentified |

So `PaymentSettings.IsConfigured` is true and the 503 path is *not* what happened. Whether the key
and salt are a genuine PayU **test** pair is still unproven — it cannot be proven until a checkout
is actually reached, because the live dashboard pair does not authenticate against `test.payu.in`
(section 12, item 3). That remains the next unknown **after** the column is fixed, not instead of it.

### A second finding from the same log

`Email__Provider` is **absent** from the QA API's settings, so `UnconfiguredEmailSender` throws
`No email provider is configured (Email:Provider).` — observed at 16:46 and 16:55 UTC on the same
day. The attempt is recorded as a `failed` notification rather than reported as sent, which is the
intended honest behaviour, but it means a successful payment would grant the subscription and send
no receipt. Not a blocker; worth knowing before the walk-through.

### State of the fix

**Applied locally, uncommitted, not deployed.** `OwnerSubscriptionEndpoints.cs` now reads
`u.phone_e164`, with the reasoning kept as a comment above the query. The investigation itself was
read-only: no migration was run, nothing was deployed, and no payment credential was read or
regenerated. It is a backend file, so on `checkpoint/db-target-guard-enforcement` pushing it **is**
a deployment to `hyderabad-links-qa-api-01` and needs approval for that deployment, separately from
approval for the edit. The deployed API still carries the broken column reference until then.


## 16. PayU replaced by Cashfree (2026-12-05)

Implemented locally on `checkpoint/db-target-guard-enforcement`, **uncommitted, unpushed, not
deployed**. No payment was attempted, no Cashfree account was contacted, no credential was read,
set or printed, and the QA database was neither read nor written by this work. Decisions D45, D46,
D50 and D60 in `docs/decisions.md` still name PayU as the gateway: **the provider change has not
been recorded as a decision**, and that is the owner's to make.
*(Done on 2026-12-06 — see section 18: D45, D46 and D50 now describe Cashfree, D60 is unchanged as
the record of the previous migration, and D78 records this one.)*

### What the integration now is

| | |
|---|---|
| Order creation | `POST {host}/pg/orders` from the API, authenticated with `x-client-id` / `x-client-secret`, returning a `payment_session_id`. `CashfreeGateway.CreateOrderAsync` |
| Browser checkout | Cashfree's JS SDK v3, loaded from `sdk.cashfree.com`, opened with `redirectTarget: "_self"` and the `mode` the API sent with the session (hard-coded `"sandbox"` until 2026-12-06 — see section 18). `components/account/UpgradeButton.tsx` |
| Browser return | `GET /api/v1/payments/cashfree/return?order_id=…` — carries an order id, authenticates nothing, and grants nothing on its own |
| Webhook | `POST /api/v1/webhooks/cashfree` — HMAC-SHA256 over `x-webhook-timestamp` + the **raw** body, keyed with the client secret, compared in constant time |
| Settlement | Both paths call the same `Settle`, which asks Cashfree `GET /pg/orders/{id}/payments` and only then `Subscriptions.RecordVerifiedPaymentAsync` |
| Host | `sandbox.cashfree.com` unless `Payments:Environment` is exactly `production`, which is refused without `Payments:LiveModeApproved` |

What was deliberately **not** touched: `Subscriptions.cs`'s settlement rules, the entitlement view,
the plans table, `S0035__payu_provider_default.sql` (a historical migration — the default it sets is
overridden by the provider the API passes), and the two integration tests that assert the old PayU
routes are no longer registered.

### What was verified, and what it proves

Build and test only, run fresh on 2026-12-05 — see the report in the session log for the counts.
**No payment of any kind was made, in sandbox or anywhere else.** So:

- The code compiles, the suites pass, and both websites build.
- The webhook refuses an unsigned, wrongly signed, malformed or empty delivery, and the browser
  return does not claim success without verification. Those are asserted by
  `SubscriptionAccessTests.cs` against the real endpoints with no database.
- **Nothing here proves Cashfree accepts the order body, that the SDK opens, that the signature
  format matches a real delivery, or that a sandbox payment grants a subscription.** All four need
  the end-to-end test in section 12, item 6.

### One fix found by this review

The website's CSP would have blocked the handover silently. The SDK's `redirectTarget: "_self"`
path does not set `location`: it builds a form and POSTs the payment session to
`{sandbox|api}.cashfree.com/pg/view/sessions/checkout`, and initialising the SDK also appends a
hidden iframe from `sdk.cashfree.com`. `form-action 'self'` and a `frame-src` naming only
`payments*.cashfree.com` refuse both. `next.config.ts` now names the hosts the SDK actually uses,
with the reasoning recorded there. This is the same trap PayU had, in a new shape.

## 17. `dbo.listing_entitlements` lost two columns in S0034 — found 2026-12-06

> **Answered on 2026-12-06 by section 19a. The live database is CORRECT and always was.** The live
> view has all 13 columns, `link_limit` is `NULL`, and everything is `dbo.`-qualified: a migration
> this repository does not contain, `S0035__entitlements_contract_and_staged_media_keys.sql`
> (journal row 34, applied 2026-11-25 19:31), restored S0029's definition 24 minutes after S0034
> broke it. The defect below is real but **repository-only** — it affects any database built from
> these migrations, and `S0034_down.sql`. Read this section for the analysis and 19a for the verdict.

Found by reading the migrations, with `scripts/check-sql-columns.test.mjs` (added the same day)
pointing at it. **Nothing was executed against a database by this work**: no migration was written
or run, no SQL was executed, no application file was changed, and nothing was committed, pushed or
deployed.

**Read the next two subsections as two different kinds of claim.** The migration history is read off
the files and is certain. The state of the QA database is **not verified**, and two things already
recorded in this file disagree about it — see "What is not known".

### The migration history, from the files

`dbo.listing_entitlements` is defined four times. `CREATE OR ALTER VIEW` replaces the whole
definition each time, so on a database that has run them all only the last one is in force.

| Script | Line | What that definition holds |
|---|---|---|
| `S0009__verified_plan_subscriptions_links.sql` | 253 | the original 11 columns. `link_limit` = `CASE WHEN p.grants_verified_badge = 1 THEN 5 ELSE 0 END`. Unqualified `FROM listings` |
| `S0020__listing_faqs_and_content.sql` | 117 | **adds `p.faq_limit` and `p.content_section_limit`** — 13 columns. Every object `dbo.`-qualified |
| `S0029__verified_limits_and_unlimited_links.sql` | 197 | keeps both. `link_limit` becomes `CAST(NULL AS int)`: links unlimited on every plan. Still `dbo.`-qualified |
| `S0034__listing_staging.sql` | **170** | **re-stated from S0009.** Back to 11 columns: both S0020 columns gone, `link_limit` back to 5/0, qualification gone |

S0034 is the last of the four, and nothing in S0035–S0038 touches the view. S0034's own header says
plainly what it did: *"The same view as S0009, with one change: the subscription is looked up against
the listing a staged row is standing in for."* That one change —
`COALESCE(li.staged_for_listing_id, li.id)` in the `OUTER APPLY` — is correct and is the whole point
of the script. It was applied to a base three definitions out of date.

**S0029 had already found this exact trap and avoided it**, at
`S0029__verified_limits_and_unlimited_links.sql:185-196`:

> The first draft of this script copied S0009 and so would have dropped `faq_limit` and
> `content_section_limit`: two columns added later, read by `dbo.listing_visible_faqs`,
> `dbo.listing_visible_content`, `OwnerListingContentEndpoints` and
> `SuperAdminListingContentEndpoints`. Applying that would have broken the owner's About & FAQs
> screen, both staff content screens and part of the public listing page — from a migration whose
> subject is plans and links.

S0034 made that mistake five scripts later. The source columns are untouched: `dbo.plans.faq_limit`
and `dbo.plans.content_section_limit` are still created by `S0020:28` and `S0020:35`, nothing drops
them, and `R004_plans.sql` still seeds them (0/0 Free, 10/5 Verified). Only the view stopped
reporting them.

### Three regressions, not one

| # | What S0034 reverted | Consequence where the S0034 view is in force |
|---|---|---|
| 1 | `p.faq_limit` dropped | every reader below fails with `Invalid column name 'faq_limit'` |
| 2 | `p.content_section_limit` dropped | the same |
| 3 | `link_limit` back to `5 / 0` from S0029's `NULL` | **not** an error. A silent behavioural regression — see below |
| 4 | `dbo.` qualification dropped from `listings`, `subscriptions`, `plans` | no effect today. It re-opens the D58 hazard on a shared host |

Regression 3 deserves its own line because it fails quietly. `OwnerLinkEndpoints.ReadAllowance`
reads the column as a nullable and sets `Unlimited: schemaLimit is null`
(`OwnerLinkEndpoints.cs:513-519`) — deliberately, as "the whole of this API's tolerance for both
schemas". Against the S0034 view it reads 0 for a free listing and 5 for a Verified one, so
`Unlimited` is false and the API enforces the cap S0029 removed: adding a link to a free listing
answers **402 Payment Required** ("Website and social links are part of the Verified plan"), and a
Verified listing is capped at five. S0029 dropped `listing_links_sort_check` and the unique slot
index as approved-destructive, so the database no longer enforces that cap at all — the API would be
the only thing still believing in it. Meanwhile `GET /api/v1/public/plans` reports links as
unlimited, because `PublicPlanEndpoints.cs:68` selects `CAST(NULL AS int) AS link_limit` from
`dbo.plans` directly rather than from the view. The pricing page and the owner's own screen would
contradict each other.

### The six references that would fail outright

Each selects one of the two dropped columns from the view.

| # | Where | Reference | What a person would see |
|---|---|---|---|
| 1, 2 | `backend/BusinessDirectory.Api/Endpoints/OwnerListingContentEndpoints.cs:278` | `e.faq_limit`, `e.content_section_limit` | the owner's **About & FAQs** screen, reading and writing |
| 3, 4 | `backend/BusinessDirectory.Api/Endpoints/SuperAdminListingContentEndpoints.cs:82` | `e.faq_limit`, `e.content_section_limit` | the **staff** content screens for a listing |
| 5 | `dbo.listing_visible_faqs` (`S0020:152`) | `e.faq_limit` | the **public listing page**'s FAQ section |
| 6 | `dbo.listing_visible_content` (`S0020:164`) | `e.content_section_limit` | the **public listing page**'s About sections |

5 and 6 are what make this more than an owner-screen fault. A view is not schema-bound, so replacing
what it depends on succeeded and only *selecting* from it fails afterwards.
`PublicDirectoryEndpoints.ReadPublicFaqs` and `ReadPublicContent` (`:628`, `:647`) select from those
two views with no `try` around them, so the exception would propagate: **a public listing detail page
would answer 500**, rather than render without its FAQs.

Two of this repository's own database checks already assert against exactly this and would fail:
`database/sqlserver/checks/listing_links_smoke.sql:353-379` — checks 18 and 18b, written because
S0029's first draft nearly dropped the columns, whose comment reads *"This is the assertion that
would have caught it"* — and `listing_content_smoke.sql:114-115`, which reads `faq_limit` from the
view for a free and a paid listing.

### What is not known, and the evidence that disagrees

**The live QA view has not been inspected.** Two facts already recorded in this file point opposite
ways, and both cannot be true:

| Evidence | Date | Points to |
|---|---|---|
| `db-verify` answered `All 36 migration(s) up to schema version 37 are recorded as applied` (section 5). It checks every required script name against `dbo.SchemaVersions` individually (`SchemaVerification.cs:157`), so this **does** prove `S0034__listing_staging.sql` has a journal row | 2026-12-02 | S0034 ran, so the view on QA **is** the broken one |
| `npm run db:check` → **all 34 checks passed** (section 6). `git ls-tree 23e90ed database/sqlserver/checks/` confirms both `listing_links_smoke.sql` and `listing_content_smoke.sql` were among those 34 | 2026-12-02 | the view **still had** both columns that day — or those two checks did not really pass |

`db:baseline` is not the explanation. It marks a script applied only when every table that script
creates is present, and it records a script creating **no** table as *not* applied
(`DatabaseBaseline.cs:94-97`). S0034 creates no table, so baseline could not have journaled it
without it running. The explanations left are that the view was replaced by hand after S0034 ran, or
that the 2026-12-02 check result was misrecorded. **This is the failure mode section 5's own
2026-12-01 correction warns about, and it is not to be settled by reasoning.** One read-only query
settles it.

No runtime symptom has been observed either way. Nothing in this file records an owner FAQ screen, a
staff content screen or a public listing detail page having been opened against the QA deployment
since S0034 was journaled.

### The corrective migration, proposed and not written

`S0039__restore_entitlement_faq_content_limits.sql`, forward-only, as the smallest safe change:

- one `CREATE OR ALTER VIEW dbo.listing_entitlements` holding **S0034's definition** — the
  `COALESCE(li.staged_for_listing_id, li.id)` lookup kept exactly — plus `p.faq_limit` and
  `p.content_section_limit` restored in the trailing position S0020 and S0029 gave them, and every
  object re-qualified with `dbo.`;
- `CREATE OR ALTER`, never `DROP VIEW` + `CREATE VIEW`: it keeps the object's identity, so existing
  GRANTs on the view survive, and `check-migrations.mjs` requires an `approved-destructive:` marker
  for a `DROP VIEW` that this does not need;
- post-conditions in S0020's and S0029's style: `THROW` unless both columns are back in
  `sys.columns`, unless the row count still equals `dbo.listings`, and unless the FAQ and content
  allowances match the plan row they come from;
- **`link_limit` is a separate decision and must be made explicitly.** Restoring S0029's
  `CAST(NULL AS int)` undoes regression 3 and is almost certainly right, but it is a product rule
  about what a paid plan buys, not a typo, so it is the owner's to confirm rather than something to
  slip into a repair.

It is additive to the view's shape, so no existing reader breaks; it writes no row, drops nothing and
alters no table. It would raise `SchemaContract.MinimumSchemaVersion` to 39 — which is a deployment
ordering hazard in its own right, because an API declaring 39 refuses a database that has not had
S0039 applied, so the migration goes first.

### Proposed next action, in order

1. **Verify the live view, read-only.** `npm run db:check -- listing_links` and
   `npm run db:check -- listing_content` are the packaged form and both roll back; the direct form is
   `SELECT name FROM sys.columns WHERE object_id = OBJECT_ID('dbo.listing_entitlements')` plus
   `OBJECT_DEFINITION(OBJECT_ID('dbo.listing_entitlements'))`, which says which of the four
   definitions is in force. Connecting to QA needs the owner's approval; none of it writes.
2. **Reconcile sections 5 and 6 of this file** with what step 1 returns, and date the measurement.
3. **If the columns are missing:** write and apply `S0039` above — a write, so approval first — and
   settle `link_limit` at the same time.
4. **If the columns are present:** the live database is fine and the **repository is still wrong**.
   Any database built from these migrations, and every future environment, gets the broken view.
   `S0039` is still needed; it is simply not urgent.
5. Either way, **`database/sqlserver/manual/S0034_down.sql:48-73` needs the same fix.** It restores
   the S0009 shape, so running it would re-introduce all three regressions.

## 18. PayU removal finished, QA Azure moved to Cashfree sandbox — 2026-12-06

Second piece of work on 2026-12-06, after section 17. **Nothing was committed, pushed or deployed.**
No payment was attempted in sandbox or anywhere else, no SMS or email was sent, and no credential
value was read, printed or logged — only its presence was checked. The QA database was not written
to; the one read-only query path that would have answered section 17 was **blocked by this
session's tool policy**, so section 17 is still unverified against the live database (see below).

### What PayU is left in, deliberately

A full search of the repository — tracked and untracked, every extension — finds PayU in five
places, and all five are meant to stay:

| Where | Why it stays |
|---|---|
| `database/sqlserver/migrations/S0035__payu_provider_default.sql` | A forward-only migration that has been applied. The column default it sets (`subscription_payments.provider = 'payu'`) is never reached: `Subscriptions.CreateAttemptAsync` always passes the provider explicitly, as `PaymentSettings.ProviderName` (`cashfree`) |
| `backend/.../Endpoints/OwnerSubscriptionEndpoints.cs:296` | The comment recording the `u.phone` → `u.phone_e164` defect and the commit that introduced it. It names PayU because that is the commit's subject |
| `backend/.../SubscriptionAccessTests.cs` (2 tests) | `The_old_payu_webhook_route_does_not_exist` and `The_old_payu_browser_callback_route_does_not_exist`. These are the useful kind of PayU test: they assert the old routes are **gone** |
| `docs/decisions.md` D60 | The decision record of the *previous* migration. Left verbatim |
| `docs/REPAIR_STATUS.md`, passes three and four | A dated report of what was true on 2026-10-25. Marked superseded in place rather than rewritten |

### What was removed or corrected

| Change | File |
|---|---|
| The whole PayU `Payments` block — `"Provider": "payu"`, `"Environment": "test"`, the `test.payu.in` prose and the MerchantKey/MerchantSalt instructions — replaced with the Cashfree sandbox equivalent | `backend/BusinessDirectory.Api/appsettings.Development.json` (git-ignored) |
| `Payments:MerchantKey` and `Payments:MerchantSalt` deleted from .NET user-secrets | local user-secrets store |
| D45 (`PayUGateway` → `CashfreeGateway`, merchant key/salt → client id/secret), D46 (the two result routes, and HMAC-SHA256 over timestamp + raw body in place of PayU's SHA-512 form hash), D50 (`live` → `production`, and *why* the environment must be stated) rewritten; **D78 added**, recording the migration itself | `docs/decisions.md` |
| "The payment provider is PayU" → Cashfree, with the settings that switch it on; and a dated *superseded in part* note above the two passes that describe PayU as current | `docs/REPAIR_STATUS.md` |
| A stale comment claiming "there is still no check that reads every column reference in the API's SQL back against the migrations" — that check now exists and covers this very query | `backend/.../OwnerSubscriptionEndpoints.cs` |

`docs/PROJECT_STATUS.md`, `docs/api-specification.md` and `docs/stack-and-apis.md` already named
Cashfree and needed no change.

### One gap in the Cashfree integration, found and closed

`UpgradeButton.tsx` called `load({ mode: "sandbox" })` with the word written into the component. The
API decides the environment from `Payments:Environment`, and **a Cashfree payment session is only
valid on the host that created it** — so a deployment whose API was in production mode would have
opened sandbox checkout against a production session, and failed with nothing to show for it. The
order response now carries `mode`, taken from `payments.IsLive`, and the component passes it
through. One setting, one answer. `OrderDto`, `PaymentOrder`, `StartPaymentState`, `UpgradeButton`.

### QA Azure App Service — changed

`hyderabad-links-qa-api-01`, resource group `hyderabad-links-qa-rg`, subscription
`1aac81fb-…`, verified before the write; it is the only App Service in the subscription, so no DEV
resource was reachable. Changing app settings **restarts the app**; `/health/live` answered 200
afterwards.

| Setting | Before | After |
|---|---|---|
| `Payments__Provider` | `payu` | `cashfree` |
| `Payments__Environment` | `test` | `sandbox` |
| `Payments__ApiVersion` | absent | `2025-01-01` |
| `Payments__ClientId` | absent | **present** (value never read or printed) |
| `Payments__ClientSecret` | absent | **present** (value never read or printed) |
| `Payments__MerchantKey` | present | **deleted** |
| `Payments__MerchantSalt` | present | **deleted** |
| `Payments__CallbackBaseUrl` | the API's own HTTPS host | unchanged — correct, Cashfree can reach it |
| `Payments__ReturnBaseUrl` | `https://hyderabad-links-qa-01-main-website.vercel.app` | unchanged — confirmed against the Vercel QA project's production URL |
| `Payments__LiveModeApproved` | absent | **still absent** (D50: production stays refused) |

Values were passed from user-secrets through a mode-0600 temporary file, deleted immediately, so no
credential appeared on a command line, in a log or in this file.

**The consequence to know.** The deployed QA API is **still the PayU build**: its
`/openapi/v1.json` lists `POST /api/v1/webhooks/payu` and has no `/api/v1/webhooks/cashfree`
(404, checked). Its `PaymentSettings.ProviderName` is `payu`, so `Payments__Provider=cashfree` makes
`ProviderSelected` false and **every paying route on the deployed QA API now answers 503** —
"payments not configured", which is the correct refusal and grants nothing. QA payments stay off
until the Cashfree build is deployed, which needs the owner's approval for that deployment.

### QA Vercel — nothing to change

Team `hyderabad-links`, projects `hyderabad-links-qa-01-main-website` and
`hyderabad-links-qa-01-staff-website`, read with the Vercel CLI as `devhydlinks-7658`. Between them
they hold `REVALIDATE_TOKEN`, `API_BASE_URL`, `MAIN_SITE_URL` and `APP_ENV` and **no payment
variable of any kind** — no PayU leftover to remove, and nothing for Cashfree to add: the websites
read no payment environment variable (the CSP hosts and the SDK are in code, and the checkout mode
now arrives with the session). No deployment was triggered.

> **A Vercel connector reaches the wrong account.** The `claude.ai Vercel` MCP connector is
> authenticated to team *"chayjob04's projects"*, which holds `hyderabad-links-main`,
> `hyderabad-links-staff` and `hyderabad-links-super-admin` — the **DEV** projects. Two read-only
> list calls were made before this was noticed and the connector was abandoned; nothing was written
> and no DEV setting was read. **QA Vercel work must use the `vercel` CLI**, which is logged in as
> the QA account. Worth a note in `CLAUDE.md`.

### Cashfree sandbox webhook registration — not verified

Two things stand between this and a verdict:

- The `claude.ai Cashfree` MCP connector answers `list_webhook_configurations` with **403
  authorization_error** ("ask your account OWNER"), so the dashboard's webhook configuration could
  not be read. It is also not established which merchant account that connector reaches, so no
  write was attempted through it.
- There is nothing to register yet. `POST /api/v1/webhooks/cashfree` **404s** on the deployed QA
  API, because that build does not have the route.

What the code does, which is worth knowing before the dashboard is opened: `CashfreeGateway` sets
`order_meta.notify_url = {CallbackBaseUrl}/api/v1/webhooks/cashfree` on **every order**, so this
integration does not depend on a standing dashboard subscription. Cashfree's own documentation
supports both routes and confirms the two headers the handler verifies (`x-webhook-signature`,
`x-webhook-timestamp`); its troubleshooting advice is nevertheless to select the events in the
dashboard as well. **Owner action:** after the Cashfree build is deployed, add
`https://hyderabad-links-qa-api-01-d4c2cefjc6bhfpgm.centralindia-01.azurewebsites.net/api/v1/webhooks/cashfree`
in the **sandbox** dashboard under Payment Gateway → Developers → Webhooks, subscribed to
`PAYMENT_SUCCESS` and `PAYMENT_FAILED`.

### Verification — `npm run verify`, run once, 2026-12-06

| Stage | Result |
|---|---|
| `check:migrations` | **passed** |
| `test:scripts` (Node) | **322/322 passed**, 0 failed |
| `test:web` (Node) | **33/33 passed**, 0 failed |
| `typecheck` (both websites) | **passed** |
| `build` (both production builds) | **compiled successfully** |
| `dotnet build` | **succeeded, 0 errors, 0 warnings** |
| `dotnet test` — unit | **1047/1047 passed**, 0 failed, 0 skipped |
| `dotnet test` — integration | **369/369 passed**, 0 failed, 0 skipped |

Exit code 0. The `ECONNREFUSED :5080` lines in the build output are the pre-render step reaching for
an API that is not running locally; the builds succeed, which is the designed behaviour.

**What that does and does not prove about Cashfree.** It compiles, it typechecks, both sites build,
and the endpoint behaviour asserted without a database still holds — the webhook refuses an
unsigned, wrongly signed, malformed or empty delivery, and the browser return claims nothing. It
proves **nothing** about Cashfree accepting the order body, the SDK opening, the signature format
matching a real delivery, or a sandbox payment granting a subscription. Cashfree is therefore
**locally implemented and QA-configured, and not sandbox-tested.**

### Section 17 could not be verified against the live database

The journal question was already answered on 2026-12-06 by the guarded, read-only `db-verify`:
**38 scripts in `dbo.SchemaVersions`, and all 37 required up to schema version 38 recorded as
applied** — so S0020, S0029, S0034 and S0038 are *all* journaled. That is the whole of item 4.

The other four questions need arbitrary read-only SQL, and there is no path to it in this session:
no `sqlcmd`, `mssql-cli`, `usql`, `tsql` or `isql` is installed, no `mssql` or `tedious` is in
`node_modules`, and no repository command runs a free-form SELECT. The one authorized read-only
command that *would* have answered items 1, 2, 3 and most of 5 is **`npm run db:export`** — it is
SELECT-only, it goes through the target guard (`--expect hyderab3_qa2_hl_db`), and it writes each
view's full `OBJECT_DEFINITION` to `programmability.sql`. It was attempted and **refused by this
session's own tool policy**, not by the guard. Building a bespoke client was rejected: it would
create a credential path outside the guard.

So the SQL is handed over instead, unexecuted. It is read-only — three catalogue reads and two
counts — and it is adapted from the post-condition **S0029 already wrote** for exactly this
question (`S0029__verified_limits_and_unlimited_links.sql:244-259`).

```sql
-- Run against the QA database only. Confirm the catalogue first; this prints it.
SELECT DB_NAME() AS database_name, @@SERVERNAME AS server_name;

-- (1) and part of (2): which columns the live view actually has.
SELECT c.name, t.name AS type_name, c.is_nullable, c.column_id
FROM sys.columns c
JOIN sys.types t ON t.user_type_id = c.user_type_id
WHERE c.object_id = OBJECT_ID('dbo.listing_entitlements')
ORDER BY c.column_id;
-- EXPECTED IF CORRECT (S0029's shape, 13 columns, in this order):
--   listing_id, effective_plan_slug, effective_plan_name, photo_limit, video_limit,
--   logo_limit, media_limits_confirmed, is_verified, link_limit, paid_until,
--   subscribed_plan_slug, faq_limit, content_section_limit
-- IF faq_limit AND content_section_limit ARE ABSENT: S0034's regression is live.
-- Note: link_limit is `int NULL` either way, so this query alone cannot settle (2) -- the
-- definition in (3) and the count in (4) are what settle it.

-- (2) is link_limit unlimited (NULL), or back to the old 5/0 expression?
SELECT COUNT_BIG(*) AS listings_with_a_link_cap
FROM dbo.listing_entitlements
WHERE link_limit IS NOT NULL;
-- EXPECTED IF CORRECT: 0. Anything above 0 means S0034 reverted S0029's unlimited links.

-- (3) the definition itself, which settles all three regressions at once.
SELECT OBJECT_DEFINITION(OBJECT_ID('dbo.listing_entitlements')) AS listing_entitlements_definition;
-- READ IT FOR: `p.faq_limit` and `p.content_section_limit` in the SELECT list;
--              `CAST(NULL AS int) AS link_limit` (correct) vs
--              `CASE WHEN p.grants_verified_badge = 1 THEN 5 ELSE 0 END` (S0034's revert);
--              `COALESCE(li.staged_for_listing_id, li.id)` in the OUTER APPLY -- S0034's own fix,
--              which any repair MUST keep;
--              whether `listings`, `subscriptions` and `plans` are `dbo.`-qualified (S0029
--              qualified them deliberately; S0034 did not -- see D58 and REPAIR_STATUS.md).

-- (5) can the two dependent views be read at all? A view is not schema-bound, so redefining
--     listing_entitlements succeeds and only a later SELECT fails. Run each separately: if the
--     columns are missing, SQL Server answers
--     "Invalid column name 'faq_limit'" / "Invalid column name 'content_section_limit'".
SELECT COUNT_BIG(*) AS visible_faq_rows     FROM dbo.listing_visible_faqs;
SELECT COUNT_BIG(*) AS visible_content_rows FROM dbo.listing_visible_content;

-- (4) already answered by db-verify, but this is the direct read.
SELECT ScriptName, Applied FROM dbo.SchemaVersions
WHERE ScriptName LIKE '%S0020%' OR ScriptName LIKE '%S0029%'
   OR ScriptName LIKE '%S0034%' OR ScriptName LIKE '%S0038%'
ORDER BY ScriptName;
-- EXPECTED: four rows. db-verify already reports all 37 required scripts as applied.
```

**The verdict is not guessed here.** On the evidence available, the repository is certainly wrong —
`S0034__*.sql:170-195` re-states the view from S0009's eleven columns and `S0034_down.sql:48-73`
would restore the same shape — and the journal says S0034 was applied. Whether the *live* view is
missing the columns still depends on the query above, because section 6 of this document records
all 34 database checks passing on 2026-12-02 with `listing_content_smoke` among them, and that
check asserts against `content_section_limit`. **Those two records contradict each other, and that
contradiction is unresolved.** Until the query is run, the live state is genuinely unknown, and
`S0039` has not been written.

## 19. QA deployed, Cashfree sandbox verified as far as it can be without a browser — 2026-12-06

Third piece of work on 2026-12-06. **Authorized by the owner in writing** for the QA deployment and
Cashfree sandbox testing. Nothing was committed or pushed; both deployments were made from the
working tree with the CLIs, not by a push. No real money moved, no SMS or email was sent, no
credential value was printed, and the database was read only.

### 19a. The entitlement defect is NOT live. Section 17 is resolved.

`npm run db:export` ran through the guard — `db target: approved QA server`, catalogue
`hyderab3_qa2_hl_db` — and `OBJECT_DEFINITION` settles it. **The live view is correct:**

| Question | Live answer |
|---|---|
| `faq_limit`, `content_section_limit` | **both present**, last two columns, exactly S0029's position |
| `link_limit` | `CAST(NULL AS int)` — **unlimited**. Not the 5/0 expression |
| `dbo.` qualification | **present** on `listings`, `subscriptions` and `plans` |
| S0034's staging fix | **kept** — `COALESCE(li.staged_for_listing_id, li.id)` |
| Column count | **13**, the shape S0029 asserts in its own post-condition 5b |
| `dbo.listing_visible_faqs` / `listing_visible_content` | bind — the columns they read exist. Consistent with all 34 checks passing on 2026-12-02 (section 6) |
| `dbo.plans` allowances | free 0/0; verified **faq_limit 10, content_section_limit 5**, ₹399 |

**Why it is correct, and the real finding.** The live journal holds **two different S0035 scripts**:

| # | Journal entry | Applied | In this repository? |
|---|---|---|---|
| 32 | `S0034__listing_staging.sql` | 2026-11-25 19:16:57 | yes |
| 33 | `S0008__search.notx.sql` | 2026-11-25 19:17:00 | yes (runs last: no transaction) |
| **34** | **`S0035__entitlements_contract_and_staged_media_keys.sql`** | **2026-11-25 19:31:49** | **NO** |
| 35 | `S0035__payu_provider_default.sql` | 2026-12-01 12:30:06 | yes |
| 36–38 | `S0036`, `S0037`, `S0038` | to 2026-12-05 | yes |

Entry 34 is a migration **this repository does not contain**. Its header, recovered verbatim from
the live view definition, says: *"S0035: restore the entitlements contract S0034 reverted, and let a
staged copy share its parent's files… Two defects, both found by running the whole chain against an
empty QA database for the first time (2026-11-25)."* It names all three regressions section 17
found, quotes S0029's warning comment, and restores S0029's definition while keeping S0034's
staging change. It also replaced `listing_media`'s global `UNIQUE(storage_key)` with
`UNIQUE(listing_id, storage_key)`, without which staging a listing that has a photo fails.

So the regression was found and fixed 24 minutes after S0034 was applied, **fourteen minutes before
the QA repository's own S0035 was ever written**, by a script that lives somewhere else. That is why
`db-verify` counted 38 journal rows against 37 required scripts, and it resolves the contradiction
section 17 flagged: section 6's 34 passing checks were right, and there was never a live defect.

**What is still wrong, and it is repository-only.** This repository cannot rebuild its own database
correctly:

1. `S0034__listing_staging.sql:170-195` still produces the eleven-column view. Any new environment
   built from these migrations gets all three regressions.
2. `database/sqlserver/manual/S0034_down.sql:48-73` restores the same broken shape.
3. The number **S0035 is already used twice in the live journal**, so this is also a numbering
   collision between two repositories.
4. The missing script also carries the `listing_media` unique-index change, so this repository's
   schema cannot support staging a listing with a photo.

The fix is to bring that script into this repository under its exact journalled name,
`S0035__entitlements_contract_and_staged_media_keys.sql`, so DbUp sees it as already applied here
and applies it on a fresh database. **It was not written**: it is not this repository's to author,
reading the other repository is out of scope, and `S0039` was explicitly not to be created. Nothing
was migrated, repaired or written.

### 19b. Deployed to QA — both halves

Deployed from the working tree with the CLIs, because a `git push` is forbidden and would also have
been the deployment trigger. The GitHub workflow's own gate was reproduced first:
`dotnet test --configuration Release` → **1047 unit + 369 integration, 0 failed**.

| Target | How | Result |
|---|---|---|
| `hyderabad-links-qa-api-01` (`hyderabad-links-qa-rg`, subscription `1aac81fb-…`, re-verified immediately before) | `dotnet publish -c Release` → zip → `az webapp deploy --type zip` | `RuntimeSuccessful`, 1 instance, 0 failed |
| `hyderabad-links-qa-01-main-website` (team `hyderabad-links`) | `vercel deploy --prod` as `devhydlinks-7658` | `READY`, production |
| `hyderabad-links-qa-01-staff-website` (same team) | `vercel deploy --prod` | `READY`, production |

The staff site went too because its `super-admin/subscriptions/page.tsx` changed alongside the
`SuperAdminSubscription*` endpoints now deployed; leaving it behind would have put the two out of
step. The Vercel CLI created `.vercel`, `.env.local` (it held an OIDC token) and appended `.env*` to
`.gitignore`; all three were removed afterwards and `.gitignore` restored, verified by `git diff`.

| Check on the deployed API | Result |
|---|---|
| `/health/live` | **200** |
| `GET /api/v1/payments/cashfree/return` | **present** in `/openapi/v1.json` |
| `POST /api/v1/webhooks/cashfree` | **present** |
| `POST /api/v1/webhooks/payu` | **404 — gone** |
| `POST /api/v1/payments/payu/callback` | **404 — gone** |

| Check on the deployed main website | Before | After |
|---|---|---|
| CSP `form-action` | `'self' https://secure.payu.in https://test.payu.in` | `'self'` + the four `*.cashfree.com` hosts |
| CSP `script-src` | `'self' 'unsafe-inline'` | + `https://sdk.cashfree.com` |
| CSP `frame-src` | (no Cashfree) | `sdk`, `sandbox`, `api`, `payments`, `payments-test` |
| PayU named anywhere in the headers | yes | **no** |

That CSP was the thing most likely to break checkout silently, and it was genuinely wrong in the
deployed site until now.

### 19c. Cashfree sandbox — what is now actually proven

Five things section 16 listed as unproven are now proven against the **deployed** API and the real
Cashfree sandbox. Evidence is the deployed app's own log, downloaded with `az webapp log download`;
it records status codes and order ids only, no credential.

| Proven | How |
|---|---|
| **The sandbox credentials authenticate** | A read-only `GET /pg/orders/{fabricated}/payments` answers **404 `order_not_found`**, not 401. The deployed app's log says the same from its side: *"Cashfree payment verification returned HTTP 404"* |
| **The deployed app talks to SANDBOX, not production** | Its outbound log: `GET https://sandbox.cashfree.com/pg/orders/...`. `Payments__Environment=sandbox`, `Payments__LiveModeApproved` absent |
| **Cashfree accepts the order body our gateway builds** | The body from `PaymentGateway.cs:97-117`, field for field, answered **HTTP 200**, `order_status: ACTIVE`, with a `payment_session_id` (148 chars, not printed). Order `qa-sandbox-probe-20261206022601` |
| **Per-order webhook registration works** | Cashfree echoed back `notify_url` = the deployed `/api/v1/webhooks/cashfree` and `return_url` with `{order_id}` intact. This integration registers its webhook **per order**, so it needs no standing dashboard subscription |
| **Webhook signature verification works, positively and negatively** | Four deliveries to the deployed endpoint: correct signature → **503 pending** (accepted, Cashfree asked); wrong signature → **400**; **body altered after signing → 400**, which is what proves the HMAC covers the raw body; no headers → **400** |
| **The deployed app queries a real order successfully** | For the real order the log shows the request and **no** `returned HTTP` warning — so Cashfree answered 2xx. Only an unauthenticated or missing order produces that warning, and it did for the fabricated one |

**The result that matters most.** A **correctly signed** webhook claiming
`payment_status: SUCCESS` for a real sandbox order that had **never been paid** was refused: the
deployed API asked Cashfree, Cashfree reported no completed payment, and **nothing was granted and
nothing was written**. That is D46's rule working in production-shaped conditions — a valid
signature proves authorship, not settlement, and only the server-to-server answer is acted on.

### 19d. What is still NOT verified, and the exact blockers

**No payment was completed.** Three blockers, each outside this session's reach:

1. **Completing the hosted checkout needs a browser.** Cashfree's sandbox checkout is a hosted page
   where a test card is typed in. No browser tool is available for QA work here; the only one
   offered is the `claude.ai Vercel` connector's sandbox desktop, and that connector is
   authenticated to the **DEV** account, so it must not be used.
2. **Starting a payment through the UI needs a login, and QA login sends a real SMS.**
   `Sms__Provider=hyonweb` on the deployed API, so an owner OTP is a real paid message to a real
   phone. CLAUDE.md forbids it without specific approval, which was not given.
3. **Dashboard webhook registration is refused by the connector.** `list_webhook_configurations`
   and `get_webhook_event_types` answer **403** ("ask your account OWNER to grant access"), and
   `test_webhook_endpoint` answers *"Write tools are disabled for this account. Ask your account
   OWNER to enable them from your Merchant Dashboard under settings → General → MCP Server."* It is
   also not established which merchant account that connector reaches, so nothing was attempted
   through it. **Not a functional blocker:** this integration uses per-order `notify_url`, verified
   above.

Therefore still unproven: **subscription activation**, **webhook delivery from a genuine payment**,
**duplicate handling on a real redelivery**, and **failed/cancelled payment handling**. Duplicate
and failure handling are asserted by `SubscriptionAccessTests` and by
`database/sqlserver/checks/subscription_smoke.sql`, but the smoke checks insert inside a rolled-back
transaction, which is a database write, and writes were out of scope for this session.

**To finish it, the owner needs to:** sign in to the QA site as a business owner with a published
listing and an email address (accepting one real SMS), press *Get Verified*, and pay with a Cashfree
sandbox test card. Then the attempt row exists, so the webhook and the browser return both settle
it, and activation, duplicate handling and the failure paths all become observable. Filesystem
application logging was **left enabled at warning level** on the App Service for exactly that run —
turn it off afterwards with
`az webapp log config -g hyderabad-links-qa-rg -n hyderabad-links-qa-api-01 --application-logging off`.

Sandbox order `qa-sandbox-probe-20261206022601` is left `ACTIVE` and expires 2027-01-05. Paying it
would prove webhook delivery but **not** activation: our API never opened an attempt row for it, so
settlement would correctly answer `unknown_order` and grant nothing.

## 20. The Resend email system (2026-12-06)

Implemented locally on `checkpoint/db-target-guard-enforcement`. **Uncommitted, unpushed, not
deployed, and no migration was run.** Nothing was sent: no email left this machine, no Resend API
was contacted, the QA database was neither read nor written by this work, and no credential was
read, printed or set. `npm run verify` passed end to end, **exit 0**.

The starting point was not a blank page. `Notifications/EmailSender.cs`, `ResendEmailSender.cs`,
`EmailTemplates.cs`, `Notifier.cs` and `OwnerLookup.cs` already existed, with five notification
kinds and a delivery record (`dbo.notifications`, S0007). What was missing was everything between
"an adapter exists" and "this environment can be switched on without emailing real business owners".

### 20a. What is new

| Piece | What it does |
|---|---|
| `Notifications/EmailLayout.cs` | The branded, responsive shell every email now sits in: masthead, headline, card, footer, plus detail rows, quote blocks and a button that is a table rather than a styled link, because Outlook ignores padding on inline elements. Nested tables, inline styles and one media query — mail clients are not browsers and there is no build step for email here. Palette taken from the website's `globals.css`, so the email and the site are recognisably one product |
| `Notifications/RecipientAllowList.cs` | Parses `Email:AllowedRecipients` — commas, semicolons, spaces and newlines all separate — through `EmailAddress.TryNormalize`, so an entry that is not an address is **dropped** rather than kept as unmatchable protection |
| `Notifications/AllowListedEmailSender.cs` | **The safety rail.** Wraps the provider and refuses anything not explicitly permitted. See 20c |
| `Notifications/RegistrationNotifications.cs` | The welcome email, once per account |
| `Notifications/ListingSubmissionNotifications.cs` | The owner's "it is in the queue" acknowledgement and the staff inbox's work item |
| `S0039__notification_kinds_and_dedupe.sql` | Three new kinds, `subject_type = 'user'`, and the unique index that makes the welcome email impossible to send twice |
| `database/sqlserver/checks/notification_kinds_s0039.sql` | Nine transactional assertions about all of that. **Not yet run** — it needs S0039 applied |

Three new events are wired in, and the five that already were are unchanged:

| Event | Where it fires | Notification kind |
|---|---|---|
| Owner finishes registration | `OwnerOnboardingEndpoints.Onboard`, after the commit | `owner_registered` *(new)* |
| Listing enters the review queue | `OwnerListingEndpoints.Update` **and** `.Submit`, after the commit | `listing_submitted` *(new)* |
| …and staff's copy of it | the same call | `admin_listing_submitted` *(new)* |
| Enquiry received | unchanged | `enquiry_received` |
| Listing approved / rejected | unchanged | `listing_approved`, `listing_rejected` |
| Staff alert to an owner | unchanged | `listing_alert` |
| Subscription activated | unchanged | `subscription_activated` |

**Both submission paths, not just the obvious one.** A listing queues itself the moment the address
and the description are both saved (`ListingReadiness.StatusAfterOwnerSave`) — most owners never
press a submit button at all — so sending the acknowledgement only from `/submit` would have made
the common path the silent one. The condition on the save path is *entering* the queue, not being in
it: `StatusAfterOwnerSave` returns `pending_review` for a listing that is already `pending_review`,
so `entersQueue` on its own would have emailed the owner again on every edit they made while
waiting.

### 20b. Why the new emails are sent after the commit, and not inside it

Each of the three runs **after** the transaction it belongs to has committed, on the same
connection, in a transaction of its own, with every failure logged and swallowed. That is the
arrangement `SubscriptionNotifications` already used, and the reason is sharper here: the likely
failure is a `notifications.kind` the database's CHECK constraint has not heard of, because S0039
has not been applied. Writing the row inside the onboarding transaction would have made that
accident cost somebody their registration.

The consequence is worth stating plainly: **against an S0038 database the three new emails are
simply not sent**, one logged error each, and nothing else changes. `SchemaContract` therefore lists
S0039 in `ToleratedAbove` rather than raising `MinimumSchemaVersion`, so deploying before migrating
is safe and `db-verify` will not refuse the database.

### 20c. The safety rail — what it refuses, and in which direction it fails

With `Email:Provider=resend`, `AllowListedEmailSender` wraps the adapter and there is **no way to
resolve an `IEmailSender` that skips it** (pinned by a test). It refuses, in this order:

1. **Anything that is not one address.** Re-validated at the boundary; a newline in a recipient is
   how an extra header reaches a provider's API.
2. **Any address not on `Email:AllowedRecipients`** — unless `Email:UnrestrictedSendApproved` is
   true, which nothing sets by default.

**An empty allow-list delivers nothing at all.** Forgetting the setting is the safe mistake, not the
dangerous one. A refusal **throws**, so `Notifier` records a `failed` notification carrying the
reason: a blocked message is visible in the same place a bounce would be, and nothing reports that
somebody was told something when nobody was. Only the real adapter is wrapped —
`ConsoleEmailSender` sends nothing by construction, so wrapping it would add no safety and would
stop a template being checked on a laptop.

Decisions **D79**, **D80** and **D81** in `docs/decisions.md` record this, and D14's note is no
longer stale.

### 20d. Duplicate-send protection, in three layers

| Layer | Covers | Where |
|---|---|---|
| A read before the write | the double-tapped button, the save-then-submit pair | `Notifier.AlreadyRecordedAsync` — `pending` and `sent` count, `failed` deliberately does not, because a failed notification told nobody anything |
| A unique index | two requests racing each other | S0039, on `(kind, subject_type, subject_id, recipient)` filtered to `owner_registered`. `Notifier.TryRecordPendingEmailAsync` treats the uniqueness error as "somebody else already did it", not as a failure |
| `Idempotency-Key` to the provider | a request Resend accepted whose response was lost | `hl-notification-{id}`, attached by `Notifier.DeliverAsync` so no template has to know the row id |

**What is deliberately not deduplicated** is the more interesting half: a listing can be rejected,
corrected and rejected again; a subscription renews; a rejected listing is resubmitted. Each is real
news, so a unique index there would silence a message somebody needs. Those two submission kinds use
a **fifteen-minute window** instead — long enough to absorb an accident, short enough that next
week's genuine resubmission still arrives.

### 20e. Failure handling in the adapter

- **Validation before the request.** `Email:FromAddress`, `Email:ReplyTo` and the recipient are each
  normalised, and anything that is not a single address stops the send rather than being posted into
  the provider's JSON.
- **A 15-second timeout**, set on the typed `HttpClient`. The default is 100 seconds, and this call
  happens while somebody is waiting for an enquiry to be accepted.
- **Bounded retry: 3 attempts, ~400 ms then ~800 ms**, for **429 and 5xx and a network failure
  only**. A 4xx is not retried — an unverified domain or a bad key refuses identically the second
  time, and retrying would turn one honest failure into three and delay the row that says so. The
  caller's own cancellation is not retried either. The retry is safe *because* of the idempotency
  key.
- **Nothing is swallowed, and nothing leaks.** A give-up throws with the status and Resend's own
  message, capped at 500 characters; the API key appears in no exception, log line or notification
  row, and a test asserts it.

### 20f. Tests

Every number below was observed, not inferred. `npm run verify` → **exit 0**.

| Suite | Result |
|---|---|
| `npm run check:migrations` | **passed**, including `S0039` |
| `npm run test:scripts` | **342 passed, 0 failed** |
| `npm run test:web` | **47 passed, 0 failed** |
| `npm run typecheck` | **passed**, both websites |
| `npm run build` | **passed**, both production builds |
| `dotnet build` | **succeeded, 0 warnings** |
| `dotnet test` | **1,156 unit + 379 integration = 1,535 passed, 0 failed, 0 skipped** (up from 1,452; 83 added, none changed to pass) |

New test files: `EmailLayoutTests`, `RecipientAllowListTests`, `AllowListedEmailSenderTests`,
`WelcomeEmailTests`, `SubmissionEmailTests`; extended: `ResendEmailSenderTests` (retry, the
idempotency header, what must not be sent) and `NotificationTests` (the `Resend:*` aliases, that a
key alone does not switch sending on, the fail-closed state, the allow-list refusal, and that the
three newly-notifying routes still refuse an anonymous caller).

**Not tested, and not claimed:** no real email has been sent, so Resend's acceptance of these
messages is unproven, and the rendering of the templates in a real mail client has not been seen.
`notification_kinds_s0039.sql` has not been run, because it needs S0039 on the database.

### 20g. What this needs before it does anything — each one needs approval

1. **Apply `S0039`** to `hyderab3_qa2_hl_db` (`npm run db:migrate`, after `--what-if`). A database
   write. Until then the three new emails are not sent; the five existing ones are unaffected.
2. **Deploy the API.** On this branch a push touching `backend/**` *is* a deployment to
   `hyderabad-links-qa-api-01`.
3. **Set `Email__Provider=resend`** on the App Service. `Resend__ApiKey` and `Resend__FromEmail` are
   already there and are now read — but **a key does not switch email on** (D80), so nothing sends
   until the provider is named. Changing an app setting restarts the App Service.
4. **Set `Email__AllowedRecipients`** to the email address of the Resend account itself. With
   `onboarding@resend.dev` as the sender, Resend accepts no other recipient — and with this setting
   empty, neither does our own code. **This is the one setting that makes step 3 safe.**
5. Optional: `Email__SiteBaseUrl` (the QA main website — without it every email arrives with no
   links at all), `Email__StaffBaseUrl` (the QA staff website), `Email__AdminAddress` (the inbox for
   the staff notification; unset means it is not sent).
6. Then one real test: register an owner, or save a listing into the queue, with the allow-listed
   address on the account — and read what arrives. That is the only thing that can turn "written and
   tested" into "works".

`Email__UnrestrictedSendApproved` must stay absent. It is the setting that lets email reach any
address in the QA database, which includes whatever real people are in it.

## 21. The QA completion release — 2026-12-06

The work of three sessions reconciled into one reviewed commit, with the migration applied, the
suite re-run from a clean install, and the release deployed. **Nothing in this section is inferred:**
every line was executed and observed, and what was not executed says so.

### 21a. Reconciling three sessions' uncommitted work

The working tree held 91 modified files and 36 untracked ones, written by three separate sessions
and never committed. Each session was asked to stand down and hand over an inventory before anything
was touched, so that nothing legitimate was discarded:

| Piece | Sections | What it is |
|---|---|---|
| Cashfree replacing PayU, and the `u.phone_e164` fix | 15, 16, 18, 19 | the payment gateway migration |
| The transient-SQL and timeout work, and deleted listings' SEO overrides | this section | the reported "onboarding timeout" |
| The Resend email system | 20 | templates, allow-list, three new events, `S0039` |

The complete diff was read before anything was committed. Two of the changes already in the tree
turned out to be **wrong about themselves**, and both were corrected rather than committed as they
stood:

- `SqlDatabase.cs` said `SqlErrorsTests` covers `IsTransient`. There is no such test class; the
  tests are in `TransientSqlFaultTests`.
- `OwnerListingEndpoints.cs` said the placeholder ordering is "pinned by
  `OwnerPlaceholderSubmitTests`". There is no such class either. The ordering **is** pinned, by
  `scripts/check-placeholder-status-order.test.mjs`, and the comment now names it and says why a
  source scan rather than a test that runs the SQL.

Both are small, and both are the specific kind of inaccuracy this project cannot afford: a comment
naming a test that does not exist is a claim that something is checked when nothing checks it.

`global.json` and `.gitignore` were confirmed identical to `HEAD` before committing. The first had
carried a machine-specific absolute SDK path and the second an `.env*` line appended by the Vercel
CLI, which shadows the tracked `apps/main-website/.env.example`; a `vercel` command re-adds it, so
`git diff .gitignore` is worth reading after any Vercel work.

### 21b. The defect found and fixed by this session

**`POST /api/v1/me/taxonomy-suggestions` answered 500 to a race it was designed to expect.**

S0032 puts a unique index on `(kind, normalised)` filtered to pending rows, deliberately, so that
two owners reporting the same missing area produce one queue item rather than two. The handler read
the table for a request already waiting and then inserted — and nothing caught the refusal when the
read and the insert disagreed. The comment above the read said the index "would refuse the insert
anyway", as though that were the protection. It was the exposure: a refusal nobody handles is an
unhandled `SqlException`, so the second owner's perfectly reasonable question became a 500 and an
apparently broken form.

The fix is the same shape as `Notifier.TryRecordPendingEmailAsync`: catch only the uniqueness
violation, re-read the request that won, and answer with it — which is the same answer the read a
few lines above would have given a moment later. The lookup is now one helper called twice, so the
check and the recovery cannot drift apart. If the winning request has been answered in the gap there
is no pending row to show, and that case answers **409** with a retry rather than inventing a row id.

Pinned by `scripts/check-suggestion-duplicate-guard.test.mjs`, 3 tests, **mutation-checked**:
removing the `catch`, or the `IsUniqueViolation` filter on it, fails 2 of the 3.
`taxonomy_suggestions_smoke.sql` assertion 2 already proved the *database* refuses the duplicate,
which was the half never in doubt; what was missing was the API handling the refusal, and that is
the half a source scan can hold — the .NET integration tests run without a database and the
transactional checks are single-connection, so neither can produce the race.

### 21c. `S0039` applied to the QA database

Reviewed before it was run, then run. The target was printed by the guard before each command.

| Step | Result |
|---|---|
| `npm run qa:preflight` | **`db target: approved QA server`**, catalogue `hyderab3_qa2_hl_db`, resolved from user-secrets |
| `npm run db:migrate -- --what-if` | **`S0039__notification_kinds_and_dedupe.sql` the only pending script**, against `198.38.93.235,1433/hyderab3_qa2_hl_db` |
| `npm run db:migrate` | **`Upgrade successful`.** S0039 executed; the four idempotent reference seeds re-applied, as every migrate does |
| `npm run db:check -- notification_kinds` | **PASS, 9 assertions** — the first time that file had ever been run |
| `npm run db:check` | **all 35 passed**, including the new one. Every check rolls back, so nothing persisted |
| `db-verify` | **`schema: OK`** — journal holds **39** scripts, all 37 required up to schema version 38 recorded |

**What the review found, and why it was safe to apply.** S0039 replaces two CHECK constraints with
wider versions of themselves and adds one filtered unique index. It writes no row, drops no column
and alters no table. It finds both constraints in `sys.check_constraints` by what they *are* rather
than by name (D57: the live schema was applied by hand and may carry a server-generated name), it is
re-runnable, it adds the constraints `WITH CHECK` so every existing row is tested rather than
trusted, and it asserts its own post-conditions and `THROW`s — rolling the whole script back, since
DbUp runs `WithTransactionPerScript` and the file is not `.notx.sql`.

The one risk the post-conditions cannot see is a *second*, leftover constraint still restricting
`kind`: the script drops one and the assertions only check that a widened one exists. That is what
makes `notification_kinds_s0039.sql` the real proof rather than a formality — it **inserts** all
three new kinds, so a surviving narrow constraint would have failed it. It passed.

`SchemaContract.MinimumSchemaVersion` stays **38** on purpose, with S0039 in `ToleratedAbove`. All
three new emails are sent after their own request has committed, in a transaction of their own,
catching `SqlException` — so against an S0038 database they are simply not sent and nothing else
changes. That is what made deploy-before-migrate safe, and it is why raising it to 39 would be a
regression, not a tightening: `db-verify` would then refuse a database that works.

### 21d. Verified by running it, from a clean install

`rm -rf node_modules` in all three workspaces, then `npm ci`: **exit 0, 0 vulnerabilities**,
installed from `package-lock.json` alone. Then `npm run verify` end to end, **exit 0**:

| Stage | Result |
|---|---|
| `check:migrations` | **passed**, including `S0039` |
| `test:scripts` | **345 passed, 0 failed** (342 before this session, plus 3) |
| `test:web` | **47 passed, 0 failed** |
| `typecheck` | **passed**, both websites |
| `build` | **both production builds compiled** |
| `dotnet build` | **succeeded, 0 errors, 0 warnings** |
| `dotnet test` | **1,156 unit + 379 integration = 1,535 passed, 0 failed, 0 skipped** |

The `fetch failed` lines in the build output are the pre-render step reaching for an API that is not
running locally. That is the documented degrade-gracefully path and both builds still exit 0.

**No test was changed to pass.** The three added are new files; every pre-existing count is the same
or higher.

### 21e. The reported bugs, traced to the code that fixes each

Stated this way because "fixed" and "a fix exists in the tree" are different claims, and because the
five-page bug report was not available to this session — these six were traced from the names the
owner gave.

| Reported | Where it is fixed | Proof |
|---|---|---|
| **Onboarding timeout** | `SqlDatabase.RequestCommandTimeoutSeconds = 8`; `TransientSqlExceptionHandler` answers 503 + `Retry-After`; `REFRESH_TIMEOUT_MS` bounds both middlewares; `admin-api`/`super-admin-api` bound every staff call and read a truncated body as a failed call rather than a thrown `SyntaxError` | `TransientSqlFaultTests`, `check-staff-fetch-timeouts.test.mjs`. The root cause is in the deployed API's own log: HYONWEB returned 200 (the SMS went), then three `Execution Timeout Expired` from the two reads every public page needs |
| **Listing editing** | `ClearPlaceholderAsync` now runs **before** the status is written, in `Update`, `Submit` and the super-admin archive. S0034's `listings_placeholder_is_a_draft` refused the UPDATE otherwise, and the statement that would have made it legal was the next one along | `check-placeholder-status-order.test.mjs` |
| **Duplicate detection** | the check-then-insert race in 21b | `check-suggestion-duplicate-guard.test.mjs`, mutation-checked |
| **SEO for deleted listings** | `ListingSeoOverrides.DeleteForListingAsync`, called on both hard-delete paths **before** the staged copies go, since it finds them through `staged_for_listing_id` | `check-listing-deletion.test.mjs` asserts the ordering; `owner_listing_delete.sql` passed against QA |
| **Super-admin navigation** | a super-admin sign-in now keeps the admin session too, so the sidebar rows served by `/api/v1/admin/...` are reachable instead of inert; `loading.tsx` on both staff surfaces | grants no permission the account did not hold — the API re-checks every request. The reverse is deliberately not done: an admin session still cannot reach `/super-admin` |
| **Owner/customer role switching** | the login screen offers only the realms the browser is *not* already in, says who is signed in, and renders a single remaining option as a heading rather than drawing nothing | D56 is intact: signing in to one realm still never opens the other |

**The five-page bug report was not in this session's context.** Any item in it outside these six has
not been looked at, and nothing here should be read as saying otherwise.

### 21f. Committed, pushed and deployed

Commit **`2cb52a4`** `feat: QA completion release — Cashfree, Resend, timeouts and S0039`, **128
files, +9,605 −2,835**, on `checkpoint/db-target-guard-enforcement`. The push also carried
`7ffde85` (the city-first URL work), which had been sitting unpushed since 2026-12-05, so the remote
moved `141bb0c..2cb52a4`.

**No secret and no unrelated file entered git.** `backend/.../appsettings.Development.json` and both
`.env.local` files were confirmed git-ignored by `git check-ignore` and untracked; the staged diff
was scanned for key-shaped strings and the only matches were documented placeholders in tests and
prose. `global.json` and `.gitignore` were identical to `HEAD` at commit time, and still are after
the Vercel work — the `.env*` line the Vercel CLI appends, which would shadow the tracked
`apps/main-website/.env.example`, did not reappear.

**There is no pnpm history to resolve.** `pnpm` appears nowhere in the repository, in any tracked
file or in the git history, and `pnpm-lock.yaml` has never existed. This is an npm workspaces
monorepo with one lockfile, and `package.json` now pins `packageManager: npm@11.20.0` so it stays
one. The real lockfile question was a different one and is closed: `engines.node` was `24.x` while
both Vercel projects build on Node 26, which `README.md` recorded as drift. `engines.node` is `26.x`
now and the three `ci-*.yml` workflows use Node 26, so the repository, CI and both deployments
finally agree.

| Target | How | Result |
|---|---|---|
| `hyderabad-links-qa-api-01` | **GitHub Actions**, triggered by the push (`backend/**`) | run **`47644165924`**, SHA `2cb52a4a`, jobs `test`, `build`, `deploy` **all success** |
| `hyderabad-links-qa-01-main-website` | Vercel, automatically from the same push | **Ready**, production, `…-9oik4nzdh-hyderabad-links.vercel.app` |
| `hyderabad-links-qa-01-staff-website` | Vercel, automatically from the same push | **Ready**, production, `…-6tdf37ptz-hyderabad-links.vercel.app` |

Both websites deployed themselves: they are linked to this repository with
`checkpoint/db-target-guard-enforcement` as their production branch, so no `vercel deploy` was
needed and none was run.

### 21g. The deployed release, probed

| Check | Result |
|---|---|
| `/health/live`, `/health/ready` | **200**, repeatedly, including after both App Service restarts |
| `/api/v1/public/plans` | **200** — serving and reading the QA database |
| `/api/v1/public/page-eligibility` | **200**, **265 verdicts, 11 indexable**. This answered **500** on every request before the `GetInt32`/`GetInt64` fix, which is what de-indexed the site |
| `/api/v1/public/sitemap` | **200**, with `listings`, `pages` and `truncated` |
| `/api/v1/public/listings/search?page=…` | **200** at pages 1, 1,000, 200,000,000 **and 2,147,483,647** — the last returning `{"items":[],"page":2147483647,"total":3,"totalPages":1}`. The two largest answered **500** before `Pagination.Offset`, because the `int` multiplication wrapped to a negative OFFSET |
| `/api/v1/public/blog?page=2147483647` | **200**, same fix |
| `POST /api/v1/webhooks/cashfree` unsigned | **400** |
| `POST /api/v1/webhooks/payu` | **404 — gone** |
| `GET /api/v1/payments/cashfree/return` with no order | **302**, claiming nothing |
| `/api/v1/me/**`, `/customer/**`, `/admin/**`, `/super-admin/**` anonymously | **401** on all four |
| Main website CSP | names the five `*.cashfree.com` hosts and `sdk.cashfree.com`; **PayU appears nowhere**. HSTS `max-age=31536000; includeSubDomains` |
| Staff website | `/` **307 → /login**, `/login` **200** |

### 21h. The owner journey, walked with a real OTP

**Authorized by the owner for the one test, and nothing was bypassed.** `Auth__DummyOtpEnabled` is
absent from the App Service and was never set; the code came from a real HYONWEB SMS.

| Step | Result |
|---|---|
| `POST /api/v1/auth/owner/otp/request` for `8885417989` | **202 Accepted** — one real, paid SMS |
| `POST /api/v1/auth/owner/otp/verify` | **200**, access and refresh tokens issued (neither printed anywhere) |
| `GET /api/v1/me` | **200** — user 97, `needsOnboarding: false` |
| `GET /api/v1/me/listings` | **200** — two: `193` a placeholder draft, `135` active |

**Then the listing-editing defect was reproduced in the one state that triggers it, and it is
fixed.** Listing 193 was a genuine placeholder (`isPlaceholder: true`, `status: draft`, no category,
no address, no description) — exactly the row *Add a business* creates. `PUT /api/v1/me/listings/193`
filling it in **and** `submitForReview: true` in the same save answered **200**, with
`status: pending_review` and `isPlaceholder: false`.

That is the request that answered **500** on this deployment on 2026-12-04, three times in
thirty-eight seconds. It is the primary owner journey — add a business, fill it in, submit it — and
it now completes.

### 21i. Resend on QA: configured, and what the first real attempt proved

App Service settings added (`Email__Provider=resend`, `Email__AllowedRecipients`,
`Email__AdminAddress`, `Email__SiteBaseUrl`, `Email__StaffBaseUrl`). Values passed through a
mode-0600 temporary file, deleted immediately. **`Email__UnrestrictedSendApproved` is absent and was
never set**, and `Auth__DummyOtpEnabled` is still absent — both confirmed by reading the settings
back. The allow-list holds exactly **one** address, the owner's own verified Resend account.

The API confirmed it at start-up, in its own log:

```
NOTE: email delivery is restricted to 1 allow-listed recipient(s); anything else is
refused before a request leaves this process.
```

**The first real attempt failed, honestly, and found a configuration defect nothing else would
have.** Submitting listing 193 queued two notifications — `108` to the owner and `109` to the staff
address — and both were refused *before any request left the process*:

```
fail: ...Notifier[0] Notification 108 could not be delivered.
System.InvalidOperationException: Email:FromAddress is not a valid address, so nothing
was sent. Set it to a single address on a domain verified with the provider.
```

`Resend__FromEmail` on the App Service held **the address followed by stray interface label text**
— 41 characters containing spaces, evidently a copy-paste of a dashboard button's caption along with
the address. `EmailAddress.TryNormalize` refuses whitespace, deliberately, because a newline in an
address is how an extra header reaches a provider's API; so the adapter refused it rather than
posting it into Resend's JSON. The value was never printed, here or anywhere: it was diagnosed by
reporting only its length, whether it contained spaces, and its domain.

Corrected to `onboarding@resend.dev` (21 characters, valid), which restarted the App Service a
second time; `/health/live` answered 200 afterwards.

**What this episode actually demonstrates** is the behaviour section 20c claimed and nothing had yet
tested: a refusal **throws**, `Notifier` records a `failed` notification carrying the reason, and
nothing anywhere reported that somebody had been told something when nobody had. Two notification
rows say exactly what went wrong. That is the designed direction of failure, observed under real
conditions.

### 21j. The first real emails this project has ever sent

Three, all to the one allow-listed address, all accepted by Resend. From the deployed API's own log:

| Time (UTC) | Notification kind | Subject | Resend |
|---|---|---|---|
| 11:40:30 | `enquiry_received` | *New enquiry for hyd links* | **HTTP 200**, accepted, provider id `01a24b27…` |
| 11:41:48 | `listing_submitted` **(S0039, new)** | *hyd links is waiting to be reviewed* | **HTTP 200**, accepted, provider id `01a24b29…` |
| 11:41:49 | `admin_listing_submitted` **(S0039, new)** | *Review queue: hyd links was submitted* | **HTTP 200**, accepted, provider id `01a24b29…` |

The log line is `Email accepted by Resend. Subject: … | provider id: …`, and the request before it is
`POST https://api.resend.com/emails` → `200` in 578 ms.

**What that chain proves, which nothing before it did.** S0039 is applied and the two new kinds pass
the widened CHECK constraint; the templates render and are accepted; the allow-list permits the one
address and refuses by default; the idempotency key is attached; and `Notifier` marks the rows sent.
The notification path is no longer "written and tested" — it works, on QA, against the real
provider.

**Still not proven:** how the templates look in a real mail client. That needs somebody to open the
three messages. The owner-registration welcome email (`owner_registered`) was **not** exercised,
because this account was already onboarded — `needsOnboarding: false` — and that email is once per
account by design. Its row-level behaviour is covered by `notification_kinds_s0039.sql` assertions 1
to 3, which passed against the live database.

**Not a single email went anywhere else.** `Email__AllowedRecipients` holds one address, the
`AllowListedEmailSender` is the only way an `IEmailSender` resolves, and
`Email__UnrestrictedSendApproved` is absent.

### 21k. The payment path, as far as it goes without a browser

| Check | Result |
|---|---|
| `GET /api/v1/me/listings/135/subscription` | **200** — the screen that answered **500** on `u.phone` (section 15). `paymentsAvailable: true`, plan Verified, ₹399.00, paid until 2027-12-05 |
| `POST /api/v1/me/listings/250/subscription/order` | **200** — order `listing-250-20261206114302`, 39,900 paise, INR, a 148-character `paymentSessionId` (never printed), and **`mode: sandbox`** |

Both of those are `ReadEntitlement`, the method the missing column broke, and both now work against
the live QA schema. The order is a **real Cashfree sandbox order created by the deployed API**, and
unlike the probe in section 19c this one has **an attempt row in our own database** — so its webhook
and its browser return would settle against something real rather than answering `unknown_order`.

`mode: sandbox` is section 18's fix observed end to end: the environment is decided once, by the API
from `Payments:Environment`, and travels to the browser with the session rather than being written
into the component.

**No payment was completed, and none can be from here.** Cashfree's sandbox checkout is a hosted
page where a test card is typed in; that needs a browser, and the only browser tool offered to this
session belongs to a connector authenticated to the **DEV** Vercel account, which must not be used.
So **subscription activation, webhook delivery from a genuine payment, duplicate handling on a real
redelivery, and the failed/cancelled paths remain unproven** — unchanged from section 19d, except
that the order now exists and is payable.

To finish it the owner needs to open
`/account/listings/250/subscription` on the QA main website, press *Get Verified*, and pay with a
Cashfree sandbox test card. Filesystem application logging is **still enabled at warning level** on
the App Service for exactly that run; turn it off afterwards with
`az webapp log config -g hyderabad-links-qa-rg -n hyderabad-links-qa-api-01 --application-logging off`.

### 21l. One more gap, found by the walk-through and fixed

**A listing created straight into the review queue told the owner nothing.**

`Update` and `Submit` both acknowledge entering the queue. `Create` did not — and it is not a dead
path: the dashboard's single *Submit for review* button calls `createListing` when there is no
listing id yet and `updateListing` when there is
(`apps/main-website/src/app/account/actions.ts:36`). So an owner adding a second business and
submitting it heard nothing, while the identical action on a placeholder row sent two emails.

That is precisely the asymmetry `ListingSubmissionNotifications` was written to prevent — its own
comment says that sending only from `/submit` "would have made the common path the silent one". The
reasoning was right; one path was missed. `Create` now sends the same acknowledgement, after its
commit, on the condition `initialStatus == "pending_review"`. No `currentStatus` test is needed
there, unlike `Update`: a listing that has just been created cannot already have been in the queue.

Pinned by `scripts/check-submission-acknowledged.test.mjs`, 3 tests, **mutation-checked**: removing
the call from any of the three handlers fails it and names the handler. It also asserts the call sits
*after* `tx.CommitAsync` in all three, which is the property that stops an unrecognised notification
kind rolling back an owner's own work.

### 21m. QA test data left behind, deliberately

Three rows that were not there this morning, all on the `8885417989` owner account (user 97), all
named so nobody mistakes them for real businesses:

| What | Why it is there |
|---|---|
| Listing **193** `QA Placeholder Submit Check`, `pending_review` | the placeholder-submit fix, reproduced in the state that triggered the 500 |
| Listing **250** `QA Submission Email Check`, `pending_review` | the S0039 submission emails, and the Cashfree sandbox order |
| Enquiries **42** and **43** on `hyd links` | enquiry 42 proved the fail-closed refusal, 43 proved delivery |
| Notifications **108**, **109**, **110** `failed`; three more `sent` | the honest record of both halves |

Two listings are sitting in the moderation queue and can be archived or deleted whenever the owner
likes. **Nothing was deleted, reset or re-seeded**, and every database check still rolls back.

### 21n. The create-path fix, deployed and exercised

Commit **`831414a`** `fix: a listing created straight into the queue tells its owner so`, deployed by
Actions run **`47645522166`** (SHA `831414a6`), jobs `test`, `build`, `deploy` all **success**.

**The first attempt tested the wrong build, and it is worth recording why.** The Actions run
reported `deploy` successful at 11:47 and the request went out immediately; the App Service
container did not finish restarting until **11:48:20**, so listing `251` was created by the
*previous* build and sent nothing. A deployment being "successful" is the platform accepting the
artefact, not the new process serving traffic — the log's own start-up banner is the only thing that
says which build answered a request.

Listing `251` was then **deleted** — `DELETE /api/v1/me/listings/251` → `200`,
`{"outcome":"deleted"}`. It had never been published, so this took the hard-delete branch, which is
the one that calls `ListingSeoOverrides.DeleteForListingAsync` before the staged copies go. That
path ran against the live schema without error, which is the deleted-listing SEO fix exercised
rather than reasoned about.

Re-run against the new build: `POST /api/v1/me/listings` with `submitForReview: true` answered
**201** — listing `252`, `status: pending_review`, `isPlaceholder: false` — and **both**
acknowledgements followed:

```
11:49:20  Email accepted by Resend. Subject: QA Create Path Email Check 2 is waiting to be reviewed
11:49:21  Email accepted by Resend. Subject: Review queue: QA Create Path Email Check 2 was submitted
```

### 21o. Every email this session caused, in order

| Time (UTC) | Outcome |
|---|---|
| 11:36:17 | notification **108** `failed` — from-address refused |
| 11:36:18 | notification **109** `failed` — same |
| 11:38:34 | notification **110** `failed` — same (served by the pre-fix process) |
| 11:40:30 | **accepted** — *New enquiry for hyd links* |
| 11:41:48 | **accepted** — *hyd links is waiting to be reviewed* (S0039) |
| 11:41:49 | **accepted** — *Review queue: hyd links was submitted* (S0039) |
| 11:49:20 | **accepted** — *QA Create Path Email Check 2 is waiting to be reviewed* (S0039) |
| 11:49:21 | **accepted** — *Review queue: QA Create Path Email Check 2 was submitted* (S0039) |

**Five accepted, three refused, every one of them to the single allow-listed address, and none of
the three refusals left this process.** Both halves are the designed behaviour: the refusals are
recorded as `failed` notifications carrying the reason, and the acceptances carry a Resend provider
id.

### 21p. What is still open

1. **How the emails look in a real mail client.** Five messages are in the allow-listed inbox; none
   has been opened by this work. The templates are asserted by `EmailLayoutTests`, which is not the
   same thing.
2. **`owner_registered`** has never been sent. The test account was already onboarded, and the email
   is once per account by design. Its rows are covered by `notification_kinds_s0039.sql`.
3. **A completed Cashfree payment.** Order `listing-250-20261206114302` is open, payable and backed
   by a real attempt row; finishing it needs a browser and a sandbox test card. Activation, webhook
   delivery from a genuine payment, duplicate redelivery and the failure paths stay unproven.
4. **The Cashfree sandbox dashboard webhook subscription** is still unregistered and still not a
   functional blocker — `notify_url` is set per order, which section 19c proved works.
5. **The five-page bug report.** Not available to this session. Six areas were traced from the names
   the owner gave (21e) and two further defects were found independently (21b, 21l); anything else
   in that report has not been looked at.
6. **Filesystem application logging is still on**, at warning level, for the payment run. Turn it
   off afterwards:
   `az webapp log config -g hyderabad-links-qa-rg -n hyderabad-links-qa-api-01 --application-logging off`.
7. **The repository still cannot rebuild its own database correctly** — section 19a, unchanged and
   untouched by this work. `S0034` produces the eleven-column `listing_entitlements` view and the
   live journal's fix for it (`S0035__entitlements_contract_and_staged_media_keys.sql`) is not in
   this repository. The live database is correct; a fresh one built from these migrations would not
   be. **This is the most important thing left**, and it was deliberately not attempted here: the
   script belongs to another repository, and authoring a replacement is a decision rather than a
   repair.
8. **The QA objective (section 4) is still undefined.** Everything above is "the environment works";
   none of it decides what QA is meant to prove.

---

## 22. URL and SEO architecture: audit findings implemented (2026-12-06)

Commit `5b9aa12`, on top of the completion release in section 21. The audit that produced these
findings was read-only; this section is what was done about them. `docs/seo-architecture.md` is the
map and has been updated; this is the record of the change and of the one thing still outstanding.

### 22a. The business URL

| | |
|---|---|
| Before | `/hyderabad/nacharam/car-repair-and-service/new-94-218565486` |
| After | `/hyderabad/nacharam/car-repair-and-service/rithik-automotives` |
| Old address | **308**, one hop, through `dbo.slug_history` |

The business is called "Rithik automotives". A slug is minted from the name at creation and an
owner's rename deliberately never moves it (D63, which protects a printed link), so a listing
created under a provisional name kept a provisional address for ever — and **nothing reported it**.
`npm run db:reslug` is that report. It found one listing to correct and one (`hyd-links-2`) to leave
alone, because a disambiguating suffix is the right answer, not a fault.

Applied with `--apply` against the confirmed QA catalogue. Verified live: the new address answers
200 and the old one 308s to it.

### 22b. What changed

- **Transliteration** (`Listings/Transliteration.cs`). Telugu, Devanagari and Latin accents become
  Latin letters. A Telugu name used to slug to nothing and fall through to the literal word
  `business`, so the first such listing would have taken `/…/business` and the second
  `/…/business-2`. Hindi's word-final inherent vowel is dropped and Telugu's kept — a real
  difference between the two scripts. **Arabic script is deliberately not transliterated**: Urdu is
  written without short vowels, so any romanisation would be a guess presented as an address. Those
  names keep the placeholder slug and `db:reslug` lists them for a staff rename.
- **Word-safe truncation.** A long name is cut between words, not through one.
- **Capitalised addresses 308.** `/Hyderabad/Alwal` was a 404, because slugs are lower case and
  `IsWellFormedSlug` refused an upper-case letter before any lookup. A capitalised *legacy* address
  is still one hop: the lower-cased path is resolved rather than assumed to be a page.
- **Deleted-listing tombstones** (`dbo.url_tombstones`, S0040). A renamed listing redirected through
  `slug_history`; a deleted one redirected nowhere, because there is no row left for history to
  point at. The tombstone is written in the deleting transaction, read **last** by the resolver, and
  both its read and its write are guarded on `OBJECT_ID` so the API can be deployed before the
  migration.
- **Pair links filtered.** A locality page linked all 134 subcategories unconditionally — 13,802
  `/{city}/{area}/{subcategory}` addresses across the site, three of which had a listing; the rest
  answered 200 and `noindex`, two internal links each. Both list pages now link only the pairs
  `PageEligibilityReader` produces, which is the same list the sitemap is filtered through.
  **Measured live: 134 → 2 on `/hyderabad/alwal`, 1 on `/hyderabad/nacharam`, 0 on an empty area.**
- **Paged lists are self-canonical** and stay `noindex, follow`. Pointing page two at page one
  asserted the two addresses were the same page, and they are not. A `?category=` filter still
  consolidates, because that *is* a narrower view of one collection.
- **`/groups/<slug>` is in the sitemap** — the one indexable page type it left out.
- **Canonicals on `/search`, `/privacy`, `/terms`.** `check-seo-coverage` skips noindex pages, which
  is why they had none; `?utm_source=` still makes a separate address of each.
- **Cold resolution.** The resolver's reference data is reused in process for 30 seconds. The
  website already caches each resolved path for 300, so this adds a tenth of a documented staleness.
  **Measured live: 0.25s → 0.10s.**

### 22c. Tests

1,175 .NET unit, 379 .NET integration, 352 script, 47 web; two typechecks and both production
builds. All green, 0 warnings. New: `scripts/check-eligible-pair-links.test.mjs`, plus slug and
resolver cases. Two existing assertions were changed because they pinned behaviour that was the
defect — `/Hyderabad` as a 404, and a Telugu name slugging to `business`.

### 22d. Verified on deployed QA

API run **`47676573459`** (`test`, `build`, `deploy` all success); both Vercel projects Ready.

| Probe | Result |
|---|---|
| `/hyderabad/nacharam/car-repair-and-service/rithik-automotives` | 200 |
| `…/new-94-218565486` | 308 → the above |
| `/Hyderabad`, `/HYDERABAD/ALWAL` | 308 → lower case |
| `/Restaurants-And-Food/Cafes` | 308 → `/hyderabad/cafes`, one hop |
| `/NoSuchPlace`, `/WP-Login.php` | 404 |
| `?page=2` on three list types, `/blog`, `/verified` | `noindex, follow`, self-canonical |
| All 25 sitemap URLs | 200, and **none** carries `noindex` |

### 22e. The one blocker

**S0040 is written, dry-run and committed, but not applied.** `npm run db:migrate -- --what-if`
confirmed exactly one pending migration against `hyderab3_qa2_hl_db`; the apply itself was refused
by this session's tooling, not by the guard. Nothing is broken by the gap — that is what
`SchemaContract.ToleratedAbove[40]` and the `OBJECT_ID` guards are for — but until it runs:

- a **deleted listing's URL still 404s** rather than redirecting (`dbo.url_tombstones` absent);
- the **seven segment pages still answer 200 and `noindex`** (`/hyderabad/food`, `/hyderabad/services`
  and the rest), because S0030's category-to-segment mapping never ran on this database — it was
  adopted rather than built by DbUp, so the data step was journalled without executing. S0040
  repeats that mapping verbatim, filling only a NULL parent.

To finish: `npm run db:migrate`. It is additive — one `UPDATE` that only ever fills a NULL, and one
`CREATE TABLE` — and it asserts its own post-conditions, rolling the whole script back on `THROW
50040`.

### 22f. S0040 applied (2026-12-06, same day)

Done. `--what-if` first confirmed exactly one pending migration against `hyderab3_qa2_hl_db`; the
apply reported `Executing … S0040 … Upgrade successful`, which means the script's own post-condition
block passed — a failure there raises `THROW 50040` and rolls the whole script back.

**Note on the host.** The target is `198.38.93.235,1433/hyderab3_qa2_hl_db`: the approved shared
SQL Server, not Azure SQL. That is the designated QA database (CLAUDE.md: the host may be shared
with DEV, the databases are separate) and the guard's `--expect` check is what confirms identity.

**Post-condition 1 — the mapping.** All 7 segments now carry categories and all 17 categories report
a segment; 0 unplaced. The distribution is S0030's mapping exactly: `services` 7, `health-and-wellness`
3, `professional` 3, and `food`/`stays`/`retail`/`education` 1 each. Nothing was overwritten, and
could not have been: the `UPDATE` matches only `parent_id IS NULL`, and every one of the 17 reported
`segmentSlug: null` beforehand.

**Post-condition 2 — the table.** `database/sqlserver/checks/url_tombstones_s0040.sql` is new and
passes with 9 assertions: the row shape, `created_at` defaulting, the path as primary key (so the
resolver's lookup is a seek and the API's `MERGE` replaces rather than accumulates), and four
refusals that matter — an absolute URL as a target (an open redirect, served permanently, from a
table nobody looks at), a path without a leading slash, a self-referential row, and an unrecognised
`reason`.

**Checks.** `npm run db:check`: **36 of 36 pass**, 465 assertions. One documented SKIP inside
`v0002_smoke` (full-text needs the dev seed).

**Segment indexing, verified live.** Only `services` became indexable — 3 listings beneath it
transitively. The other six report `0 active listing(s), 1 needed` and stay `noindex, follow`, so
**no thin page was created**. All seven now render their categories (7, 3, 3, 1, 1, 1, 1 links).
The API sitemap went from 11 pages to 12 and the served sitemap from 25 URLs to 26; every one of the
26 answers 200 and **none** carries `noindex`, so the sitemap and the pages still agree.

**Deleted-listing redirects — what is and is not proved.** Three of the four layers are verified:
the table's constraints (the 9 assertions above), the resolver's logic (4 unit tests, including that
a tombstone never shadows a live listing and that `slug_history` still wins over one), and the
resolver's live read — `/NoSuchPlace` and two other 404s answer cleanly now the table exists, which
is the tombstone query executing against it rather than being skipped by its `OBJECT_ID` guard.

**Not proved: the write.** `UrlTombstones.RecordListingDeletionAsync` has not been observed running,
because the only way to make it run is to delete a listing — which is destructive and was not
authorised. To close it: create a throwaway listing (owner OTP needed), delete it, and confirm its
address 308s to its category-in-area page.

---

## 23. Search autocomplete: suggestions only after two characters (2026-12-07)

Implemented in the working tree on `checkpoint/db-target-guard-enforcement`. **Not committed, not
pushed, not deployed** — none of the three was approved. Five files: one changed, four new.

### 23a. The bug, and what it was

Clicking the search box opened a dropdown of every category name and every search term in the
directory — roughly two hundred words, before a single character had been typed — and it could not
suggest a single business, which is what people come here to look for. It was a `<datalist>`, so
that *was* its whole behaviour: a `datalist` opens on focus and offers its fixed list. There was no
way to tune it.

### 23b. What it is now

| | |
|---|---|
| **Empty box** | No dropdown at all. Focus and click open nothing: `SearchSuggest` has no `onFocus` handler, and the lookup is driven by a separate `typed` state that only the input's own `onChange` sets — so a pre-filled box (the search results page puts the query back) cannot open a list over a page the visitor has just loaded |
| **From two characters** | One request to `/api/suggest`, debounced 300ms, answering three groups: **Businesses**, **Categories**, **Localities** |
| **Stale answers** | Each lookup is numbered and compared before any state is set; the request it replaces is aborted. The browser's fetch is bounded at 8s, so a wedged request becomes the error state rather than a permanent "Searching..." |
| **States** | loading, nothing-matched, and error ("We could not load suggestions just now. Press Search to look anyway.") |
| **Keyboard** | One flat index across the group headings. Nothing is marked to begin with, so **Enter still runs the full search** — the behaviour the form had before this existed. Arrow keys walk the list and come back round to nothing marked; Escape closes and keeps the text; Tab closes; a click or tap outside closes |
| **Matching text** | Every occurrence marked, by `indexOf` and not a built pattern, so "c++" or "(" is ordinary text |

### 23c. No backend change, and no new endpoint

All three groups come from reads that already existed: `/api/v1/public/listings/search` (one page of
five, with the same full-text, trigram and category-term ranking the search page uses),
`/api/v1/public/localities/search`, and the cached category tree matched in the route handler. One
round trip for the browser, three parallel reads behind it, settled rather than awaited together so
one unavailable read does not cost the other two. The browser still never calls the API directly
(architecture principle 1), and every destination is built on the server — a listing carries the
canonical `url` the API put on it, the other two go through `lib/urls`.

### 23d. One quality fix found by running it against QA

Matching categories anywhere in the string was visibly wrong on the shortest queries, which are the
commonest: against the real QA taxonomy, **"hy" offered Physiotherapists and General Physicians** —
the letters are in there, mid-word. A match must now begin a word, which keeps every useful partial
("groc" → Supermarkets and Groceries, "rest" → Biryani Restaurants, "tap" → Plumbers via its search
term) and drops the coincidences. "hy" now offers only Biryani Restaurants, whose search term is
"hyderabadi biryani".

### 23e. Verified by running it

`npm run verify` end to end, **exit 0**: 366 script tests (14 new), **70** web tests (47 before, 23 new),
both production builds, 0 .NET warnings, 1,554 .NET tests, 0 failures.

Then a local production server (`next start`, port 3111) pointed at the **deployed QA API** —
`API_BASE_URL` on the command line, no local API and no database connection from this machine — and
`/api/suggest` exercised against real QA rows:

- `""`, `" "`, `"h"` → `{"groups":[]}`, 200, **and no `Cache-Control`**: the length is refused before
  the API is called at all.
- `"hy"` → Businesses `hyd links` (Alwal · Electricians) and `hyd links` (Alwal · Carpenters);
  Categories `Biryani Restaurants`.
- `"alw"` → Localities `Alwal` (Hyderabad, Telangana). `"nach"` → `Nacharam`.
- `"rest"` → `Restaurants`, `Restaurants and Food`, `Biryani Restaurants`.
- `"car rep"` → `Car Repair and Service` (a two-word query running across the space).
- `"zzzzz"` → no suggestions. Never a fallback list.
- **Every one of the eight destinations the suggestions produced answers 200** on that server.
- **Error state proved**: a second server with `API_BASE_URL` pointing at a dead port answers
  `{"error":"suggest_failed"}` with **502** for a two-character query, and still `{"groups":[]}` 200
  below the minimum.
- **The served home page carries no `datalist`** and renders the field as
  `role="combobox" aria-expanded="false"` with an empty value and no listbox.

The QA database holds **3 active listings**, which is why the Businesses group is short rather than
full.

### 23f. One defect this would have shipped, found before it did

Both sections that hold this search box — the homepage hero and `PageHero` — are `overflow-hidden`,
to contain their decorative gradients, and there are only about 170 pixels of hero below the box.
`overflow: hidden` clips an absolutely positioned descendant, so a dozen rows would have been **cut
off at the hero's edge on the busiest page on the site**. The dropdown is therefore `fixed`, measured
from the field's own rect and re-measured on scroll and resize, which no ancestor's overflow can
clip. Pinned by a check, with the two heroes asserted to still be the reason.

`LocalityCombobox` has the same latent problem (its own list is `absolute`, up to 288px tall, in the
same hero). It was left alone: it is not what this task changed, and it has behaved this way since
it was written.

### 23g. What is NOT verified

**No browser was driven.** There is no browser automation in this repository and none was available
to this session, so focus, keystrokes, the arrow keys, Escape, outside-click and the mobile layout
are covered by the structural checks in `scripts/check-search-suggest.test.mjs` and by the
server-rendered markup — not by a browser. The visual result and the touch behaviour need a human
with a phone, or an approved deployment.

**Nothing is deployed.** `/search`'s own filter form (`SearchFilters.tsx`) was deliberately left
alone: it is a plain GET form that works without JavaScript, and that is worth more there than
autocomplete.

### 23h. Committed, pushed and deployed (2026-12-07)

Approved for all three, in that order.

| | |
|---|---|
| **Commit** | `d32bd0a` on `checkpoint/db-target-guard-enforcement`, 7 files, +1,267 −14 |
| **Push** | `d9cb442..d32bd0a` to `dev-hydlinks/hyderabad-links-QA-01`, as `dev-hydlinks` |
| **The API was NOT deployed** | `deploy-qa-api.yml` is gated on `backend/**`, and this commit touches no backend path. Confirmed afterwards: **no workflow run exists for `d32bd0a`** |
| **Deployment** | The push *was* the deployment. Both QA Vercel projects are git-connected to this repository with **production branch `checkpoint/db-target-guard-enforcement`**, so a push to it deploys production directly, with no CI in front of it — the same shape of trap as the API workflow, and worth knowing before the next push |
| **Main website** | `dpl_95QHrsAJTaHzAtTFCSBV5zYQTAaf`, production, **Ready** in 24s, aliased to `https://hyderabad-links-qa-01-main-website.vercel.app` |
| **Staff website** | Redeployed too, from unchanged code, as an unavoidable consequence of the same git connection. Ready; `/login` answers 200 |

Done with the `vercel` CLI as `devhydlinks-7658`, team `hyderabad-links` — confirmed with
`vercel whoami` and `vercel teams ls` first. The MCP connector, which reaches DEV, was not used.

### 23i. The deployed release, probed

Every line below was run against `https://hyderabad-links-qa-01-main-website.vercel.app` after the
deployment went Ready.

- `""`, `" "`, `"h"` → `{"groups":[]}`, 200. The two-character minimum holds on the deployed build.
- `"hy"` → Businesses `hyd links` (Alwal · Electricians), `hyd links` (Alwal · Carpenters);
  Categories `Biryani Restaurants`. `"alw"` → `Alwal`. `"rest"` → three categories.
  `"car rep"` → `Car Repair and Service`. `"zzzzz"` → nothing.
- **All eight destinations the suggestions produced answer 200** on the deployed site.
- The home page serves **no `datalist`**, and the field is
  `role="combobox" aria-expanded="false"` with `value=""` — an empty box and no list.
- `/search?q=hyd` still answers 200, so the full-search path the form falls back to is intact.
- `/hyderabad` and `/areas` answer 200.

**Still not driven by a browser.** The deployment does not change that: focus, keystrokes, Escape,
outside-click and the mobile layout need a human with a phone or a real browser session.

### 23j. The files

```
apps/main-website/src/lib/search-suggest.ts         the rules: minimum length, matching, highlighting, arrow keys
apps/main-website/src/lib/search-suggest.test.mts   23 tests over those rules
apps/main-website/src/app/api/suggest/route.ts      one lookup, three existing reads, every href built here
apps/main-website/src/components/SearchSuggest.tsx  the field and the dropdown
apps/main-website/src/components/SearchBox.tsx      changed: the datalist is gone
scripts/check-search-suggest.test.mjs               14 checks on the arrangement a browser would be needed to see
```

## 24. All Listings, and distance filters on both result pages (2026-12-07)

Commit **`a3a7532`** on `checkpoint/db-target-guard-enforcement`, 13 files. **Not pushed.** The
main website was deployed to QA from the working tree with the Vercel CLI; the QA API and the staff
site were **not** deployed — see 24d.

### 24a. What was asked for, and what it turned into

Three things: a "Show All Listings" button under the homepage search bar, an All Listings page, and
category + distance filters with nearest-first as the only sort on the search results page.

The search page **already had** a filter form — category, area, and a sort offering Best match,
Nearest first and Name (A to Z). So this is mostly an extension of what existed rather than new
machinery: one filter form, one query-string parser and one area-as-centre rule now serve both
pages. `apps/main-website/src/lib/listing-criteria.ts` is where the parser and the rule moved to,
out of `search/page.tsx`.

**No new API endpoint, no new database read, no migration.** `/listings` calls the same
`/api/v1/public/listings/search` the search page calls, through the same `searchListings` helper,
with the same cards and the same pagination component. Which listings are eligible is decided by
that endpoint, which is the one place the rule lives.

### 24b. Distance, and the promise about it

`radiusKm` is offered **only** when the visitor's own `lat`/`lng` are in the URL. That is not a
style choice: the API refuses `radiusKm` without coordinates (`ListingSearchQuery.TryCreate`), and
an area centre reaches the API as coordinates without being in the form's URL, so a radius chosen
against one could not survive the next submission.

With no point to measure from there is **no sort control, no radius control and no distance badge
at all** — the API returns `distanceMetres: null` and `ListingCard` renders nothing. A refused or
unavailable location leaves the page exactly as it was and says so in one line. Nothing invents a
position and nothing falls back to the middle of the city.

**Distance is now the only sort offered.** "Name (A to Z)" was removed from the dropdown, as
specified. `sort=name` is still accepted by the API and still has its remove-chip, so an older link
keeps working; `/verified` still sorts by name through its own API call. It is simply no longer
presented as a choice.

### 24c. The two backend lines, and why they are not optional

| Change | Why |
|---|---|
| `"listings"` → `UrlSlugs.ReservedFirstSegments` | Next.js prefers a static route, so `/listings` wins regardless — but without this the panel could mint a city, area or category slug that the route shadows, which is the drift `CLAUDE.md` names |
| `"listings"` → `AdminSeoEndpoints.StaticPageKeys` | `scripts/check-seo-coverage.test.mjs` **failed the first verify run** on exactly this: the page reads `static/listings` and no admin could write it. It enforces both directions, so a key with no reader fails too |

The staff SEO screen and `revalidate.ts` name the route for the same reason: without a path there,
saving a title for this page refreshes the home page instead.

### 24d. Verified, deployed and probed

`npm run verify` → **exit 0**: 416 script tests, 70 web tests, both production builds compiled,
.NET build succeeded, 1,175 unit + 379 integration tests, 0 failures. **No Playwright suite was
run** — it was explicitly withheld pending instruction.

Deployed as `devhydlinks-7658`, team `hyderabad-links`, confirmed with `vercel whoami` and
`vercel teams ls` first. The MCP connector, which reaches DEV, was not used. The CLI's `.vercel`,
and the `.env*` line it appends to `.gitignore`, were removed afterwards; `git status` is clean.

| Target | How | Result |
|---|---|---|
| `hyderabad-links-qa-01-main-website` | `vercel deploy --prod` from the working tree | **Ready**, production, aliased to `https://hyderabad-links-qa-01-main-website.vercel.app` |
| `hyderabad-links-qa-01-staff-website` | **not deployed** | Its two lines are inert until the API carries the new SEO key |
| `hyderabad-links-qa-api-01` | **not deployed** | Not approved. The push that would deploy it was not made |

Probed against the deployed site:

- `/`, `/listings`, `/listings?category=…`, `/listings?lat=…&lng=…&sort=distance&radiusKm=5`,
  `/search?q=links`, `/verified` → **all 200**.
- The homepage serves `href="/listings">Show All Listings`.
- `/listings` → "All listings in Hyderabad", "2 businesses listed".
- `/listings?lat=17.44&lng=78.50&sort=distance&radiusKm=5` → radius select `defaultValue="5"`, sort
  select `defaultValue="distance"`, and **0 results**: both QA listings are in Alwal, about 7 km
  out, so the radius genuinely narrows rather than decorating.
- `/search?q=links&lat=17.50&lng=78.50&sort=distance` → sort select holds exactly two entries,
  "Best match" and "Distance (Nearest First)"; "Name (A to Z)" is **absent**; the count line reads
  "closest first"; a card carries a real **1.1 km** badge.
- `/search?q=links` with no coordinates → no sort control, no radius control, **no distance badge**,
  and "Use my location to sort by distance" offered in their place.

**Not driven by a browser.** Pressing "Use my location", a denied permission prompt, the mobile
layout and keyboard behaviour in the pickers all need a real browser session.

### 24e. The files

```
apps/main-website/src/lib/listing-criteria.ts          new: the shared parser, the area-as-centre rule, the filter-removal links
apps/main-website/src/app/listings/page.tsx            new: the All Listings page
apps/main-website/src/app/listings/loading.tsx         new: the same skeleton /search uses
apps/main-website/src/components/UseMyLocationButton.tsx  new: geolocation for a page with no area picker of its own
apps/main-website/src/components/SearchFilters.tsx     changed: shared by both pages, radius filter, distance-only sort
apps/main-website/src/components/SearchBox.tsx         changed: the opt-in "Show All Listings" link
apps/main-website/src/app/page.tsx                     changed: asks for that link
apps/main-website/src/app/search/page.tsx              changed: parsing moved out, radius chip added
apps/main-website/src/app/sitemap.ts                   changed: /listings listed
apps/staff-website/src/app/admin/seo/page.tsx          changed: the page is addressable
apps/staff-website/src/lib/revalidate.ts               changed: and a save refreshes it
backend/.../Endpoints/AdminSeoEndpoints.cs             changed: one static page key
backend/.../Listings/UrlSlugs.cs                       changed: one reserved first segment
```

### 24f. The row under the home page search fields, corrected (2026-12-08)

Commit **`02a29ba`**, 2 files, **not pushed**; the QA main website was redeployed from the working
tree, and nothing else was.

24a put "Show All Listings" in a section of its own with a rule above it, which made the white card
taller for one line of text. It now shares one row with "Use my current location" — link left,
button right, `mt-2`, no divider and no padding of its own.

That button belongs to `LocalityCombobox`, which is one cell of the search bar's grid and so can
only draw as wide as the location field. It takes an optional element to draw its button and status
line into (`footerPortal`), so the home page lays both out across the whole card while the button
keeps all of its own state and behaviour. **Everything else passes nothing and is unchanged** —
verified on the deployed site: `/hyderabad` and `/hyderabad/home-services` still render the button
inline and carry no "Show All Listings" link, and `/search` still renders it inline in the filter
form.

**One consequence, accepted deliberately.** `createPortal` runs only in the browser, so the button
is no longer in the home page's server-rendered HTML; it appears when the page hydrates. It is a
JavaScript-only control — geolocation, a fetch and component state — so it could never work without
hydration anyway, and the row's height comes from the link beside it, so nothing moves when it
arrives. The hydrated output matches the server's, so there is no mismatch warning.

`npm run typecheck` and `npm run build` on `apps/main-website`: **exit 0**. No test suite was run,
Playwright included, and no browser has driven this layout — the pixel alignment and the mobile wrap
still want a human with a phone.

## 25. The business URL structure: `/{category}/{area}/{business}` (2026-12-08)

The business page's address lost its city segment. Landing pages are unchanged.

```
before   /hyderabad/madhapur/restaurants/abc-restaurant
after    /restaurants/madhapur/abc-restaurant
```

Decision **D82** in `docs/decisions.md`; the map is `docs/seo-architecture.md`, updated with it.

### Why, in one paragraph

The business page is the one that has to rank and the only address anybody types, prints or shares,
and its three segments are now exactly what somebody searches: what the business does, where it is,
which business. The city segment said what the area already said, in front of every listing URL in
the directory — and it was the segment that stopped the scheme reaching a second city without
either rewriting every business address or carrying a city word the locality already implies. The
architecture now expands by adding cities to the landing pages, not by lengthening every business
URL.

### What the shapes are now

```
/hyderabad                            the city
/hyderabad/food                       a segment
/hyderabad/restaurants-and-food       a category
/hyderabad/restaurants                a subcategory, city-wide
/hyderabad/beeramguda                 a locality
/hyderabad/beeramguda/restaurants     a subcategory in a locality
/restaurants/beeramguda/sri-krishna   one business
```

A business page and a category-in-area page are both three segments, and only the **first** segment
tells them apart. The resolver tries the city first at that depth, exactly as it already did at
depth 1 — it has to, because `dbo.url_slugs` keeps a locality apart from a category inside a city
and holds cities in a different scope (D65), so the registry does not by itself refuse a category
slugged like a city. The ordering decides that case rather than whichever lookup ran first.

### The migration

| Old address | Answer |
|---|---|
| `/{city}/{area}/{category}/{business}` | **308** to `/{category}/{area}/{business}` |
| `/{parent}/{category}/{business}` (pre-D61) | **308**, as before, now to the new shape |
| `/{category}/{area}` — a business URL with its last segment removed | **308** to `/{city}/{area}/{category}` |
| a renamed business, at either old address | **308**, through `slug_history`, to the address it has now |
| a deleted business, at either old address | **308** to its category-in-area page, through `url_tombstones` |
| a business slug with no verified identity | **404**, unchanged (D76) |

Depth 4 renders **no page at all** any more, so its three leading segments are not even read: the
slug identifies the listing (S0015) and the target is rebuilt from the row. That is what keeps a
business which has been refiled or relocated since its URL was indexed to **one hop** — and it is
why `/hyderabad/nacharam/restaurants/hyd-links` answers with the address the listing has now rather
than with the one the old URL described.

`/{category}/{area}` is in the table because it is the parent of a business address: it is what a
crawler asks for next and what somebody editing the address bar arrives at. It is not a new page —
it 308s to the page that already means "restaurants in Beeramguda", so no second address for that
page was created.

### Tombstones: two rows per deletion, not one

`UrlTombstones.RecordListingDeletionAsync` now writes the canonical address **and** the city-first
one. The city-first address is the one in the index, on printed cards and in other sites' links,
because it is what this directory published for its whole life before this release. Writing only
the new one would have meant every listing deleted after today 404ing exactly where the links point
— re-creating, for every future deletion, the gap S0040 exists to close. Rows already in
`dbo.url_tombstones` are city-first paths and keep working untouched.

### SEO, and what was deliberately left alone

- **Canonicals, Open Graph, Twitter cards and `LocalBusiness` JSON-LD** all read the API's own
  `url` field, which is `PublicUrl.ForListing` over the same row. They moved with it and could not
  have disagreed.
- **The sitemap** is built from the same builder, so it advertises only new addresses. Its caching,
  its 50,000 cap and its invalidation tags are untouched.
- **Duplicate indexing** is prevented the way it already was: one canonical per page, every old
  variant a permanent redirect rather than a second live address, and nothing new serving a 200 at
  two paths.
- **Titles and descriptions** were already derived per listing from its own name, category, area
  and city, with the staff override on top. Nothing was invented, no keyword list was introduced,
  and no search-volume claim is made anywhere in this work.
- **Eligibility, publication rules and the slug registry are untouched.** No migration, no schema
  change, no new table and no second URL system: the shape is one expression in
  `PublicUrl.ForListing`, which the fifteen handlers that emit a listing URL all call.
- **Breadcrumbs were left as Home / city / area / category / business.** Every crumb is a real page
  and `BreadcrumbList` does not require path nesting, so reordering them to mirror the URL would
  have been churn on seventeen templates for no gain.

### Verified by running it

| Command | Result |
|---|---|
| `npm run test:scripts` | **416 passed, 0 failed** |
| `npm run test:web` | **70 passed, 0 failed** |
| `npm run typecheck` | passed, both websites |
| `npm run build` | passed, both production builds |
| `dotnet build backend/BusinessDirectory.sln` | succeeded, **0 warnings** |
| `dotnet test backend/BusinessDirectory.sln` | **1,183 unit + 379 integration = 1,562 passed, 0 failed** |
| `npm run verify` | **exit 0** |

`scripts/check-url-parity.test.mjs` now pins the new shape on both sides and asserts that **no**
business address contains a city segment, in `PublicUrl.cs` and in `lib/urls.ts`. New resolver
tests cover the city-first redirect, the one-hop property, the moved-listing case, both tombstone
addresses, the capitalised forms of both and the `/{category}/{area}` parent.

The builds log `ECONNREFUSED` because no API runs locally; that is the documented
degrade-gracefully path, and both builds still exit 0.

### Deployed — 2026-12-08

Commit **`56ba122`**, pushed to `checkpoint/db-target-guard-enforcement`.

| Target | How | Result |
|---|---|---|
| `hyderabad-links-qa-01-main-website` | Vercel, automatically from the push, then **redeployed** to rebuild the sitemap (below) | **Ready**, production, aliased to `https://hyderabad-links-qa-01-main-website.vercel.app` |
| `hyderabad-links-qa-01-staff-website` | Vercel, automatically from the push | **Ready**, production |
| `hyderabad-links-qa-api-01` | **`az webapp deploy`**, because GitHub Actions would not start — see below | `RuntimeSuccessful`, 1 instance successful, 0 failed; `/health/live` and `/health/ready` both **200** |

Deployed as `devhydlinks-7658` (team `hyderabad-links`) and, for the API, under subscription
`1aac81fb-e137-4f54-9cd8-15c9323d32ad` — the only App Service in it is
`hyderabad-links-qa-api-01` in `hyderabad-links-qa-rg`, confirmed by `az webapp list` before
deploying. The Vercel MCP connector, which reaches DEV, was not used. No `.vercel` directory was
created and `git status` is clean.

**GitHub Actions would not run.** The push touched 32 files under `backend/**`, which should have
triggered `deploy-qa-api.yml`, and **no run was created at all**. A `workflow_dispatch` on the same
ref did create run **`47900519103`**, which sat `queued` and then ended **`startup_failure` with no
jobs ever created**; a re-run of it did the same, after about eight minutes queued. The workflow
file is unchanged since `2cb52a4` and ran successfully from it as recently as the previous release,
the repository is public with Actions `enabled`, and `actions/permissions` allows all actions — so
this is a GitHub-side stall rather than anything in this repository, and it is **worth re-checking
before the next release**. The API was therefore published the same way the workflow does it
(`dotnet publish --configuration Release`, zipped, deployed to the same App Service and slot) rather
than being left undeployed with the website already serving the new shape.

**The sitemap needed a rebuild, and that is a finding worth keeping.** After the API deployment the
website's `/sitemap.xml` kept serving the old addresses with `x-vercel-cache: HIT` and an `age` that
climbed past **820 seconds** without ever resetting — well beyond the 300-second window declared on
both the route and its API fetch, and a cache-busting query string did not move it either, because
it is not part of the cache key. No sitemap function invocation appeared in the deployment's runtime
logs in that window, so the background regeneration was not merely slow: it was not happening. Every
other page refreshed on time. A `vercel redeploy` of the same commit rebuilt it, and the sitemap now
lists both new addresses. **What this means for the next release:** a URL change does not reach
`/sitemap.xml` by waiting, so a rebuild (or a `/api/revalidate` call) belongs in the deployment
steps rather than being assumed.

### The deployed redirects, probed

Against `https://hyderabad-links-qa-01-main-website.vercel.app`, following redirects and counting
hops. **No browser automation and no Playwright suite was run.**

| Address | Hops | Ends at | Code |
|---|---|---|---|
| `/hyderabad/alwal/electricians/hyd-links` | **1** | `/electricians/alwal/hyd-links` | 200 |
| `/hyderabad/nacharam/car-repair-and-service/rithik-automotives` | **1** | `/car-repair-and-service/nacharam/rithik-automotives` | 200 |
| `/home-services/electricians/hyd-links` (pre-D61) | **1** | `/electricians/alwal/hyd-links` | 200 |
| `/Hyderabad/Alwal/Electricians/Hyd-Links` | **1** | `/electricians/alwal/hyd-links` | 200 |
| `/electricians/alwal` | **1** | `/hyderabad/alwal/electricians` | 200 |
| `/areas/alwal` | **1** | `/hyderabad/alwal` | 200 |
| `/electricians/alwal/no-such-business` | — | — | **404** |
| `/electricians/alwal/hyd-links`, `/car-repair-and-service/nacharam/rithik-automotives` | — | themselves | 200 |
| `/hyderabad`, `/hyderabad/alwal`, `/hyderabad/electricians`, `/hyderabad/alwal/electricians`, `/areas`, `/categories`, `/listings`, `/search?q=links` | — | themselves | 200 |
| staff website `/` → `/login`, then `/login` | 1 | `/login` | 307 then 200 |

Both business pages carry a canonical, an `og:url` and a `LocalBusiness` `url` that are the **new**
address and nothing else, and their titles are the derived ones
("Rithik automotives - Car Repair and Service in Nacharam, Hyderabad | HYDERABAD LINKS"). The
sitemap lists the two new business addresses and the ten landing pages, `truncated: false`.

Checked directly on the API as well (`/api/v1/public/resolve`), which is where the rules live:
`listing` for both new addresses, `redirect` with the right target for the city-first, pre-city,
capitalised and `/areas/**` forms, `notFound` for an unknown business slug, and `city`,
`locality`, `subcategory` and `localityCategory` unchanged for the landing pages.

### Known limits carried forward

- **308, not 301.** Both are permanent and search engines consolidate on either; 308 is what
  `permanentRedirect` in the Next.js App Router emits, and the redirect targets are decided by the
  API per path, so they cannot be expressed as static `next.config` rules where a status code could
  be chosen. Changing the number would mean adding middleware that re-resolves every request — a
  second resolver, which is the defect this architecture exists to avoid.
- The staff website derives two of the pages it asks to refresh from the first segments of
  `listing.url`, which now name redirect paths rather than the city and locality pages. Nothing
  breaks: the listing's own page is still refreshed by name, the area and category-in-area pages are
  still refreshed through the `/areas/**` translation, and every other page catches up inside its
  ordinary window. The staff site stays frozen (D74).
- Everything listed under section 14's "known gaps" is unchanged, including the single sitemap file
  and the two indexing gates that are configured off.


---

## 26. Enquiries follow verification (2026-12-08)

**What was asked.** The enquiry channel should belong to a verified listing: locked in the owner's
dashboard and hidden on the public site for an unverified one, enabled for a verified one, and
enforced in the API so a direct request cannot get round either.

**The rule, and where it lives.** There is one source of truth and it already existed:
`dbo.listing_entitlements.is_verified`, the view the Verified badge is read from. It derives the
answer from the active subscription period against the clock at read time, which is what makes the
last two requirements free rather than features:

- **Verification arrives** — the subscription becomes active, the view answers 1 on the next read,
  the form appears and the API accepts. Nothing runs.
- **Verification is revoked or lapses** — the period ends or the subscription stops being active,
  the view answers 0 on the next read, the form disappears and the API refuses. Nothing runs.

No migration, no schema change, no new column and no second copy of the rule.

**What changed.**

| Where | Change |
|---|---|
| `backend/.../Endpoints/EnquiryEndpoints.cs` | `Send` joins `dbo.listing_entitlements` into the listing lookup it already did and refuses an unverified listing with **403**, before the rate-limit count and before the insert. One query, no extra round trip. 403 rather than 404 because the listing is public and findable; it is this one channel that is closed |
| `apps/main-website/src/lib/enquiry-access.ts` | New. The same rule as the websites need it, as a pure function with no imports — so it is loadable by the test runner, in the idiom of `account-nav.ts` |
| `apps/main-website/src/lib/enquiry-access.test.mts` | New. 11 tests: placeholders, staged copies and non-live listings do not count; one verified listing unlocks the account-wide inbox; a lapsed plan locks it again |
| `apps/main-website/src/app/[...path]/listing-view.tsx` | The public enquiry section renders only when `listing.isVerified`. **Hidden, not disabled** — a locked form on a public page advertises something the visitor cannot use and reads as a broken site. Call and WhatsApp are untouched, so an unverified business is still contactable |
| `apps/main-website/src/app/account/listings/page.tsx` | Each live listing's card now says which it is: "Enquiries on" with a link to the inbox, or "Enquiries locked" with a link to Get Verified. Per listing, because the plan is per listing (S0009) — an owner with one verified business and one free one could not otherwise tell which of their pages people can write from. Not shown on a draft or a listing in review: there is no public page yet, so the lock would be noise about the wrong problem |
| `apps/main-website/src/components/account/AccountNav.tsx` | The Enquiries sidebar/drawer item is greyed with a padlock when no listing of the owner's is verified. Still a link: the page it opens explains the lock and how to lift it, which is more use than a dead element |
| `apps/main-website/src/app/account/layout.tsx` | Works the lock out once, from `listMyListings()` run in parallel with the existing `getMe()`, and threads it to both navs so they cannot disagree. A failed call leaves the item unlocked, which costs nothing — the page and the API both refuse by themselves |
| `apps/main-website/src/app/account/enquiries/page.tsx` | Locked with nothing ever received: the page is the explanation, with a Get Verified button, instead of an empty inbox that reads as nobody having got in touch. Locked with older enquiries: an amber banner and **the enquiries stay** |

**What was deliberately *not* gated.** Reading and answering the inbox, and the email notification.
Enquiries already received are the owner's own records; hiding them when a plan lapses would be
deleting history to express a billing state. `ListForOwner`, `UpdateStatus`, the
`NotificationKinds.EnquiryReceived` email and the `dbo.enquiries` rows are untouched — a stored
enquiry is still stored, still readable and still emailed exactly as before.

**One defect found and fixed while writing it.** The locked page first keyed its "nothing has ever
arrived" state off `result.data.total`, which is the count *after* the status filter. A locked owner
with three enquiries opening `?status=spam` would have seen the full-page lock, lost the filter row
with it and had no way back. The whole-page lock is now only for the unfiltered view.

**Verification — `npm run verify` in full, 2026-12-08, exit 0 on every step.**

| Step | Result |
|---|---|
| `check:migrations` | passed |
| `test:scripts` | 416 tests, 0 failures |
| `test:web` | **80** tests, 0 failures (69 before; 11 new) |
| `typecheck` | both websites clean |
| `build` | both production builds succeeded |
| `dotnet build` | **0 warnings**, 0 errors |
| `dotnet test` | **1,562** tests, 0 failures (1,183 unit + 379 integration) |

**Not run, and why.** No Playwright or browser automation, and no `qa:*` test — not authorised for
this change. No database check: `database/sqlserver/checks/enquiry_smoke.sql` would be the place to
assert the gate against real rows, and running it connects to the QA database, which this change
did not need and was not approved for. **The 403 itself is therefore unexercised against a
database**: the .NET integration suite runs without one by design, so what is proven is that the
code builds, the query is the one the badge already uses, and every existing test still passes.

### 26a. Committed, pushed and deployed — 2026-12-08

Commit **`66fdb4e`** (`feat: enquiries follow listing verification`), pushed to
`checkpoint/db-target-guard-enforcement` as `dev-hydlinks`, remote
`dev-hydlinks/hyderabad-links-QA-01`. Identity, directory, branch and remote were checked first.

| Target | How | Result |
|---|---|---|
| `hyderabad-links-qa-api-01` | GitHub Actions, triggered by the push (`backend/**`) | run **`47975013251`**, jobs `test`, `build`, `deploy` **all success**; App Service deployment record `a62ed425…` status 4 at **02:59:05Z** |
| `hyderabad-links-qa-01-main-website` | Vercel, automatically from the same push | **Ready**, production, `…-kkk4187aw-hyderabad-links.vercel.app`. Confirmed as `devhydlinks-7658`, team `hyderabad-links` |
| `hyderabad-links-qa-01-staff-website` | **not deployed, and not needed** | No file in `apps/staff-website` changed |

The QA database was **not** migrated, seeded or altered — this change needed no schema work.

### 26b. Probed on the deployed environment

Both QA listings are **unverified** (`isVerified: false` from `/api/v1/public/listings/search`), so
the locked side of every rule is what the live environment can show. There is no verified listing in
QA, so **the open side — a 201 on a verified listing — is still unexercised against a database.**

| Probe | Result |
|---|---|
| `/health/live`, `/health/ready` | **200** |
| `/api/v1/public/plans` | **200** — the deployed API is reading the QA database |
| `POST …/hyderabad/alwal/hyd-links/enquiries`, valid body | **403**, `detail` = "This business is not verified yet…". Nothing stored |
| `POST …/hyderabad/nacharam/rithik-automotives/enquiries`, valid body | **403** |
| `POST …/hyderabad/alwal/no-such-business/enquiries` | **404** — the new `listing_entitlements` join did not break the not-found path |
| `POST` with an invalid body | **400** — validation still runs before the gate, so bad input never reaches SQL |
| `GET /api/v1/me/enquiries` anonymously | **401** — the inbox boundary is unchanged |
| `/plumbers/alwal/hyd-links` on the website | **200**, and **no `id="enquiry"` section**: the form is gone from an unverified listing |
| `/automotive/nacharam/rithik-automotives` | **200**, same |

### 26c. Two stray enquiry rows, and how they got there — must be read

The first probe was fired at **02:59–03:00Z**, within a minute of the App Service deployment record
being written, and it hit the **old build**: two valid enquiries returned **201** and were stored,
one against each QA listing. One of them is **`id 52`**. The re-probe minutes later returned 403 on
both, which is what proves the gate is live rather than the first result.

So the QA database held **two test enquiries that the deployed rules would refuse today** — ids
**52** (listing 133, `hyd-links`) and **53** (listing 194, `rithik-automotives`), both with the
fabricated name "QA Probe" and phone `+919876543210`. **They were deleted on the owner's
instruction; see section 26d.**

**Email, now measured rather than assumed.** `Email__Provider` on the QA App Service is
**`resend`**, so each of those two 201s wrote an `EnquiryReceived` notification and attempted a real
send. Reading `dbo.notifications` settles what actually happened:

| notification | enquiry | status |
|---|---|---|
| `143` | 52 | **`sent`** — one real "new enquiry" email was delivered |
| `144` | 53 | **`failed`** — not delivered |

So **exactly one** email reached the QA owner's own inbox, not two. Nothing was sent to any address
outside `Email__AllowedRecipients`, because `AllowListedEmailSender` fails closed. Both notification
rows were **kept** when the enquiries were deleted: the email history is the record of what this
environment actually sent, and it is worth more than its tidiness.

The lesson, for the next deployment: the App Service deployment record is written *before* the new
build is serving. Probing a behaviour change needs a wait, or a probe repeated until it flips —
reading the first answer as the verdict is how a working change gets called broken, and how a broken
one gets called working.

### 26d. The two probe enquiries deleted — 2026-12-08

Authorised by the owner, scoped to those two rows only. **No schema change, no migration, no
application-code change, no commit to `backend/**` and no deployment.** Guard verdict on every run:
`db target: approved QA server`, catalogue `hyderab3_qa2_hl_db`, resolved from user-secrets.

**Identified before deleting.** A read-only check listed every row matching the probe's exact
signature — name `QA Probe`, phone `+919876543210`, and that message, all three — and separately
listed anything sharing only the name *or* the phone, so the signature could be shown to be
specific enough to delete by:

| | id | listing_id | listing | status | created (UTC) |
|---|---|---|---|---|---|
| probe | **52** | 133 | `hyd-links` | new | 2026-12-08 03:00:06.934 |
| probe | **53** | 194 | `rithik-automotives` | new | 2026-12-08 03:00:16.496 |
| genuine | 43 | 135 | — | replied | 2026-12-06 11:40:29 |
| genuine | 42 | 135 | — | replied | 2026-12-06 11:38:34 |
| genuine | 33 | 194 | — | read | 2026-12-04 16:55:23 |

Two matched, nothing else shared even the name or the phone, and the three genuine enquiries all
predate the probe by days. `dbo.enquiries` is referenced by **no** foreign key and carries **no**
trigger, so a delete there fans out to nothing.

**How it was deleted.** The `db-check` runner executes a file batch by batch on one connection and
the *file* owns the transaction — which is why every file in `database/sqlserver/checks/` ends in
`ROLLBACK`. A one-off file was written that commits instead, in a single batch so the `COMMIT` is
unreachable unless every assertion holds:

- the `DELETE` matched on the two ids **and** the full signature, so an id that is not a probe row
  could not be caught by it;
- it had to affect exactly 2 rows, or roll back and raise;
- enquiries 33, 42 and 43 had to still be present, and the total had to be 3;
- the two notification rows had to still be present.

All four held and it committed. **The three temporary check files were deleted afterwards**; the
working tree is clean and nothing was committed or pushed by this cleanup.

**Verified after.** Re-running the read-only probe: **3 enquiries total** (was 5), **0** rows
matching the probe signature, and 43, 42 and 33 all present with their original statuses and
timestamps. Notifications `143` and `144` confirmed still present by a separate read.

**The method is worth keeping.** A `checks/` file that commits, guarded by `with-db-guard.mjs`, is
how to do a scoped one-off write to the QA database without a migration, without an ad-hoc SQL
client and without ever reading the connection string. It must not be left in that folder, because
everything else there is safe to re-run and this kind of file is not.

---

## 27. The editor could not open a staged copy — found and fixed 2026-12-08

**Reported from the deployed QA site:** `/account/listings/303/edit` showed **Page not found**,
signed in as the owner of that listing. Clicking **Edit** on a live listing should land in the
editor.

**It is not related to the enquiry work in section 26.** `OwnerListingEndpoints.cs` was not touched
by `66fdb4e`, and `git log -S` dates the offending clause to **`71b17d5`, the 2026-11-24 import**.
It has been broken for three weeks; nothing exercised it.

**What listing 303 is.** A read-only probe of the QA database (rolled back, file removed afterwards)
answered it in one line: `id=303 business_id=69 name="HYUNDAI" status=draft is_placeholder=0
staged_for=302 created_by_user_id=97`. A **staged copy** of published listing 302 (S0034), created
at 03:15Z when the owner pressed Edit. Owner `97` *is* a member of business 69; the locality, city,
entitlement row and primary category all resolve. Nothing about the row was wrong.

**The cause — one clause serving two queries.** `OwnedListingSelect` ended:

```sql
WHERE li.status <> 'archived' AND li.staged_for_listing_id IS NULL
```

`List` appends `ORDER BY …` to it and genuinely wants that filter: a staged copy belongs to the same
business, so listing it would show the owner a second copy of their own shop. `LoadOwned` appends
`AND li.id = @id` and does **not** want it — the staged row is the one the editor opens, Submit
sends and Discard throws away. Two consequences, both from that one clause:

| | |
|---|---|
| `GET /me/listings/{stagedId}` | **404** → `/account/listings/{id}/edit` was Page not found, from the Edit redirect *and* from "Carry on editing" on the card |
| `POST /me/listings/{id}/pending-changes` | **`Ok(null)`** — a 200 with an empty body — from **both** branches, since each loads the staged copy through `LoadOwned` |

The second is the symptom this file already documents for placeholders ("LoadOwned returned null,
StartNewListing returned Results.Ok(null), and that is a 200 with an empty body"). Same shape,
different cause: that one was inner joins, this one was the `WHERE`.

**The fix.** The filter moves to the `List` query, its only real owner. `OwnedListingSelect` now
ends `WHERE li.status <> 'archived'`. Archived listings stay out of both. Every other list, count
and queue that excludes staged rows is untouched — `check-staged-listings.test.mjs` counts the
occurrences per file and still requires 2 here, which the move preserves.

**A regression test was added** to that same checklist, and **confirmed to fail against the old
shape before being kept** — it asserts that the constant does *not* carry the staged filter, that
`List` does, and that `LoadOwned` narrows by id alone. A build and a typecheck both passed on the
broken version, which is why it survived; this is the thing that would have caught it.

**Verification.** `npm run verify` **exit 0** — 417 script tests (416 + the new one), 80 web tests,
both typechecks, both production builds, 0 .NET warnings, 1,562 .NET tests, 0 failures.

**Not yet deployed.** Commit **`71501ca`**, local only. It changes `backend/**`, so pushing it to
`checkpoint/db-target-guard-enforcement` *is* a deployment to `hyderabad-links-qa-api-01` — that
needs the owner's approval, and until it is given `/account/listings/303/edit` stays 404 on QA.

## 28. The QA improvement release — 2026-12-12

Commissioned as one piece of work: finish the Verified plan, fix the owner dashboard and listing
editor, make the listing presentation honest, give the admin panel real listing management, give the
super admin the rest of a listing, make roles and permissions editable and make a revocation stick,
build the owner Services section, clean up the staff interface, test it, migrate QA, push and deploy.

What follows is what was done, what was verified and against what, and what was **not** verified.
The distinction matters more than the list: a build is not a test, and a test against a local
database is not a deployed system.

### 28a. The commits, oldest first

| Commit | What it is |
| --- | --- |
| `97f60b8` | The Verified plan finished, and four fixes around the listing editor |
| `de96fd5` | Edit opens the editor, and a day of the week has a switch |
| `a9388cc` | A business can move, and can say what it is when the list has no word for it |
| `3e25171` | Plan feature rows point at the editor, and what the plan claims is pinned by a test |
| `c837513` | Staff choose the icon on a popular category (`S0042`) |
| `9fa5021` | Custom admin roles, and a revocation that stays revoked (`S0043`) |
| `b27bbde` | The owner Services section (`S0044`) |
| `89e68c5` | An admin can search the queue and correct a live listing |
| `505f2cb` | Staff can edit a listing's opening hours and its offerings |
| `673554c` | The dead Coming Soon navigation mechanism removed |

### 28b. Migrations

Three, all applied to `hyderab3_qa2_hl_db` on the approved QA server, each one checked by
`npm run db:check` afterwards. The journal held 43 scripts before this work and holds 46 now.

* **`S0042`** adds `categories.icon_key` with a CHECK on its shape, and backfills 17 slugs. No
  `DROP` of any kind, so the migration checker classifies it additive without a
  `-- approved-destructive` marker it would not deserve.
* **`S0043`** adds `dbo.role_permission_revocations`, the tombstone table that makes a manual
  revocation survive `R003` re-running on every migrate. This was the defect worth fixing: the
  alternative, seeding only new roles, would have reintroduced the S0021/S0023/S0025 failure where a
  new permission never reaches an existing role.
* **`S0044`** adds `dbo.service_requests` and widens two CHECKs on `dbo.notifications`.

`SchemaContract.MinimumSchemaVersion` is **44**, and none of the three is in `ToleratedAbove`: each
is read by ordinary queries or by a reference seed that runs on every migrate, so there is no
deployment in which one may be absent. `S0044` was applied **before** the build that needs it was
deployed, not after.

### 28c. Two defects the smoke check found that the build was happy with

Both in `S0044`, both caught by writing `database/sqlserver/checks/service_requests_smoke.sql`
before trusting the migration, and both of a kind no typecheck or unit test can see.

1. **The notification's `subject_type` was `service_request`, which the CHECK added by `S0039`
   refuses.** That row is written inside the same transaction as the request itself, so this would
   not have lost an email — it would have lost **every service request**, at the moment of saving.
   `S0044` now widens `notifications_subject_type_check` as well as the kind CHECK, asserts both,
   and `check-owner-services.test.mjs` pins the pair: whatever subject the C# passes to
   `RecordPendingEmailAsync` has to be a subject the migration admits.
2. **The listing reference was `NO ACTION`.** An owner's delete path is a real
   `DELETE FROM dbo.listings`, so a blocking reference would have turned their own Delete button
   into a 500 the moment one request existed — and `owner_listing_delete.sql` asserts in so many
   words that nothing references `dbo.listings` with `NO ACTION`. It is `ON DELETE SET NULL`: the
   record of what somebody asked for outlives the listing it was about, and `user_id` still says who
   asked. Not `CASCADE`, which would destroy the record.

### 28d. The admin surface boundary, and why it was not simply widened

The brief asked for listing management on the admin panel and said not to move `listings.create` and
`listings.edit` onto the admin surface if that breaks the security boundary. It would have: those
codes are on `AdminPermissions.SuperAdminOnly`, and `AdminAccess.Authorize` refuses them on
`/api/v1/admin` whatever the account holds.

So there is a new, narrower, admin-surface permission, **`listings.edit.moderated`**, behind
`PUT /api/v1/admin/listings/{id}`. It corrects the facts of a listing that is already published —
description, address, pincode, phone, WhatsApp, website, primary category, map point — and the
boundary is in what the request record can carry:

* **no name.** A staff rename moves the public URL and leaves a permanent redirect behind it
  (D62, D65). That is identity, not a correction.
* **no `managed_by`**, which is part of what the Verified plan sells.
* **no status, locality or featured flag.** Approve, reject, suspend and reinstate have their own
  routes and send their own notifications.

Those fields are absent from the record rather than ignored if sent, because a field an endpoint
silently drops is a field somebody will build a form for. The name, area and contact name are read
from the stored row and written back unchanged, so `ListingWriter.UpdateListing` stays the only
statement that writes a listing. The row is locked, an archived listing is refused, a staged copy is
unreachable, and every correction writes an audit row naming the fields that changed — in the same
transaction as the change.

`v0003_smoke.sql` asserts the `admin` role holds `listings.edit.moderated` and does **not** hold
`listings.edit`, by exact match and never by `LIKE`: one code is a prefix of the other, and a prefix
match would read a correct database as a leak.

### 28e. What was verified, and how

* `npm run verify` — exit 0. 653 script tests, 80 web tests, 1,196 unit tests, 380 integration
  tests, the migration check, two production builds, 0 warnings.
* `npm run db:check` — **all 37 checks pass** against `198.38.93.235,1433/hyderab3_qa2_hl_db`,
  including `media`, `media_visibility` and `listing_overview`, the three the brief names. Two of
  them are new or extended by this work: `service_requests_smoke` (23 assertions) and
  `admin_moderation_smoke` (20, up from 13).
* Five GitHub Actions runs of *Deploy HyderabadLinks QA API to Azure*, all **success**:
  `48921654851`, `48923289228`, `48926270259`, `48946776268`, `48947747062`.
* `vercel whoami` is `devhydlinks-7658`, the only team is `hyderabad-links`, and both
  `hyderabad-links-qa-01-main-website` and `hyderabad-links-qa-01-staff-website` reported **Ready**
  from the git-linked branch. No `vercel deploy` was run and none was needed. The last push, which
  touched only the staff app, produced a **Canceled** main-website build, and `vercel inspect` gives
  the reason: *"the deployment was canceled because the commit didn't affect this project"*. The main
  site's live production deployment is therefore the Ready one from `505f2cb`, which is correct and
  not a failure — recorded here because a Canceled row in `vercel ls` looks like one.
* The deployed API was probed after each recycle. `/health/live` and `/health/ready` answer 200;
  `/api/v1/public/homepage` returns the eight popular categories each carrying its backfilled
  `iconKey`; and each new route answers **401** to an anonymous caller — which is the correct
  evidence that it exists and is closed. `/api/v1/me/services`,
  `/api/v1/admin/service-requests`, `/api/v1/admin/listings` (with `?q=`),
  `PUT /api/v1/admin/listings/{id}`, `/api/v1/super-admin/listings/{id}/hours` and
  `.../attributes` were each confirmed this way.

**A stale answer after a deploy is not a failed deploy.** The App Service container takes two to
three minutes to recycle, during which the previous build still answers — a new route reads as 404
or 405 in that window. Every probe above was repeated until the recycle completed, and that is why.

### 28f. What was not verified, stated plainly

* **The Cashfree sandbox payment lifecycle is not tested.** The plan and payment surfaces were made
  consistent and honest, and `check-plan-presentation.test.mjs` pins that the amount sent to
  Cashfree comes from `dbo.plans` and that a mismatch is refused — but no order was created and no
  payment was made. **Correction, 2026-12-12:** this bullet originally said `Payments:Provider` is
  empty in QA, repeating a line in `CLAUDE.md`. It is not. The QA App Service already holds a
  complete Cashfree sandbox configuration; section 29 records what that is and what it changes.
* **No page of either QA website was browsed.** Vercel Deployment Protection answers an
  unauthenticated fetch with a 302 to `vercel.com/sso-api`, so page-level verification needs a
  signed-in browser. The deployments are Ready and the builds are the ones that passed `verify`;
  what nobody has done is click through them.
* **No notification left the machine.** `Email:Provider` is `console` in QA. The service-request
  emails were exercised as recorded rows in `dbo.notifications`, inside a transaction that was
  rolled back.
* **The owner Services catalogue describes five things we can be asked about, not five products.**
  Advertisements, Promote, Website builder, Video shoot and Video editing each record a request and
  a reply; `check-owner-services.test.mjs` asserts that nothing on those screens claims to take
  money and that a service which is not open to requests offers no form at all.


## 29. Cashfree sandbox mode on the QA API — verified 2026-12-12

Asked to configure and verify Cashfree sandbox mode on `hyderabad-links-qa-api-01`. **Nothing needed
configuring: it was already sandbox.** No app setting was written and the App Service was not
restarted, because there was nothing to restart it for.

### 29a. What the QA App Service holds

`az webapp config appsettings list` on `hyderabad-links-qa-api-01` in `hyderabad-links-qa-rg`,
subscription `1aac81fb-e137-4f54-9cd8-15c9323d32ad` (the only App Service in it):

| Setting | Value |
| --- | --- |
| `Payments__Provider` | `cashfree` |
| `Payments__Environment` | `sandbox` |
| `Payments__ApiVersion` | `2025-01-01` |
| `Payments__CallbackBaseUrl` | the QA API's own azurewebsites.net host |
| `Payments__ReturnBaseUrl` | `https://hyderabad-links-qa-01-main-website.vercel.app` |
| `Payments__ClientId` | present; **starts with `TEST`** |
| `Payments__ClientSecret` | present; **contains `test`**, and does **not** start with `cfsk_ma_prod` |
| `Payments__LiveModeApproved` | **absent** |

The two credentials were classified with JMESPath predicates (`starts_with`, `contains`) that return
only `True` or `False`, and lengths with `length(value)`. **No secret value was retrieved, printed or
copied**, which is why the table above states shapes rather than values.

`Payments__LiveModeApproved` being absent is the important one. `PaymentSettings.LiveModeBlocked` is
`IsLive && !LiveModeApproved`, and a blocked configuration makes `IsConfigured` false, which makes
the whole payment path refuse. So if anybody ever flipped `Payments__Environment` to `production`
without also setting the approval flag, QA would stop taking payments rather than start taking real
ones. That is the right failure direction and it is worth not breaking.

### 29b. The main QA website holds no payment configuration at all

`vercel env ls --project hyderabad-links-qa-01-main-website` (CLI, as `devhydlinks-7658`, team
`hyderabad-links` — **not** the MCP connector, which reaches DEV) lists exactly two variables:
`REVALIDATE_TOKEN` and `API_BASE_URL`. There are no Cashfree keys there and nothing to reuse from it.

That is by design, and `UpgradeButton.tsx` says why: the browser SDK is loaded with
`load({ mode: started.mode })`, where `mode` comes back from the API with the payment session —
`payments.IsLive ? "production" : "sandbox"` in `OwnerSubscriptionEndpoints`. A website that chose
its own mode could open a production checkout against a sandbox session. **Nothing on the main
website was changed**, because there was nothing there to change.

### 29c. What the running process proves

Probed live, unauthenticated, against the deployed QA API:

| Probe | Answer | What it establishes |
| --- | --- | --- |
| `GET /health/live` | 200 | the container is up |
| `GET /health/ready` | `Healthy` | it has its database and its dependencies |
| `POST /api/v1/webhooks/cashfree`, no signature | **400** `Invalid webhook signature.` | — |
| same, with a junk signature and timestamp | **400** | — |
| `GET /api/v1/payments/cashfree/return?order_id=<does not exist>` | **302** to the QA website, `?payment=pending` | an unverified return never claims success, and it lands on QA, not production |
| `POST /api/v1/me/listings/1/subscription/order`, no session | **401** | no anonymous order creation |
| `GET /api/v1/me/listings/1/subscription`, no session | **401** | — |

The two **400**s are the sandbox proof, and they are worth spelling out. The webhook answers **503**
when `IsConfigured` is false — which is what a missing provider, a missing credential, a missing
callback URL, *or* a live-without-approval configuration all produce. A 400 for a bad signature
means the running process got past that check, so its configuration is complete and not blocked.
Complete and not blocked, with no `LiveModeApproved`, can only be a non-production environment. The
running process is therefore in sandbox mode, established without reading a single secret.

### 29d. The payment lifecycle: what is now covered, and by what

`IPaymentGateway`, `PaymentState` and the settle path had **no test naming them anywhere in the
repository** before this session. That was the real gap, because the mapping from Cashfree's
`payment_status` to our `PaymentState` is what decides whether a subscription is activated.
`backend/BusinessDirectory.UnitTests/CashfreeGatewayTests.cs` is new: **30 tests**, all passing,
driving the real `CashfreeGateway` against a stubbed `HttpMessageHandler`. No network call and no
credential; every response is a canned string.

* **Success** → `PaymentState.Success`, with the amount converted to paise (`399.00`, `"399.00"`,
  `1` and `0.01` all handled) and `cf_payment_id` carried through.
* **Failed, cancelled, user-dropped and void** → `PaymentState.Failed`, which is what
  `RecordVerifiedPaymentAsync` refuses to activate on. Cancelled and user-dropped are the two a
  person actually produces by closing the checkout, and they were the untested ones.
* **Pending** stays pending; an unrecognised status is asserted *not* to be success, so a new
  Cashfree status cannot default into an activation.
* **A verification we could not carry out is never a payment.** HTTP 404, 401, 500 and 429 from
  Cashfree, an empty body, unparseable JSON and an unexpected object shape all read as `Pending`.
* **A success with no amount carries `null`, not `0`**, so the amount check is skipped rather than
  turned into a false mismatch.
* **A pending retry outranks an earlier failed attempt**, and a success among failures still counts.
* **A live configuration without approval verifies nothing** — the gateway throws before the handler
  is ever called, so even a caller that forgot to check `IsConfigured` cannot reach the live host.
* **A sandbox configuration never calls the live host**: the asserted URL is
  `sandbox.cashfree.com/pg/orders/...`. Order creation posts to `https://sandbox.cashfree.com/pg/orders`,
  hands Cashfree a `notify_url` on our own API, sends the credentials as headers and not in the body,
  and refuses a zero or negative amount before anything is sent.

These tests were **mutation-checked**, not just run. Dropping `CANCELLED` from the non-success list
failed exactly one test, and making an HTTP error read as success failed four. `PaymentGateway.cs`
was then restored and is byte-identical to `HEAD`.

Alongside them: **27 subscription integration tests** (unsigned, wrongly-signed, wrong-secret,
malformed and empty deliveries all refused; no browser route claims success; production without
approval accepts nothing), **65 payment and subscription unit tests**, and the row-level rules in
`subscription_smoke.sql` (19 assertions) and `complimentary_subscription_smoke.sql` (13), both run
against `hyderab3_qa2_hl_db` and both passing — including *a redelivered webhook event cannot be
applied twice*, *one attempt per provider order id*, *one row per provider payment id*, *a payment
amount of zero is refused*, *an unknown payment status is refused* and *a twelve-month period makes
the listing Verified*.

So requirements 12 and 13 hold: activation happens only on a server-verified `Success` with a
positive amount and a provider payment id; failed and cancelled activate nothing; and a duplicate
callback is stopped by the unique index on `(provider, webhook_event_id)` plus the attempt row's
lock, answering `already_applied`.

### 29e. What is still not tested, and why

**No order was created at Cashfree and no sandbox checkout was completed.** Two things block it, and
neither is worth breaking a rule for:

1. **An owner session needs an OTP, and the QA API would send it for real.** `Sms__Provider` is
   `hyonweb` and `Email__Provider` is `resend` on the QA App Service, so signing in as an owner
   there sends a real SMS through a paid gateway and a real email. Switching `Sms__Provider` to
   `console` is an app-setting change, which restarts the App Service — an outward-facing action
   needing approval, and not one to take unasked.
2. **Signing a webhook needs the sandbox client secret.** Forging a correctly-signed delivery means
   retrieving that secret, which the instruction for this work forbids outright. The signature path
   is covered instead by the integration tests, which use a secret they generate themselves.

The **Cashfree MCP connector was deliberately not used.** It is authenticated to a merchant account
this repository has not established to be the QA sandbox one, so `create_order` through it could be
a production API call. That is exactly the thing not to guess about.

What that leaves genuinely unproven is the round trip through Cashfree's own sandbox: that their
hosted checkout opens against a session this configuration creates, and that their webhook arrives
and is accepted. Everything on our side of that boundary is tested; the boundary itself is not.


## 30. Super Admin media, autocomplete, and the relocation check — 2026-12-12

The three things section 29's audit left open. Two were implemented, one was closed with the
automated cover it had been missing, and one blocker is unchanged and is infrastructure.

### 30a. Super Admin media management — implemented; uploads infrastructure-blocked

Media was the one section of a listing with an owner route and no staff route. Most listings here
are entered by staff for a business that walked in or phoned, and that business has no account, so
whoever was holding the shop's logo had nowhere to put it.

New: `backend/BusinessDirectory.Api/Endpoints/SuperAdminListingMediaEndpoints.cs`, registered from
`SuperAdminListingEndpoints` and gated on `AuthorizeSuper(admin, AdminPermissions.ListingsEdit)`.

| Route | What it does |
| --- | --- |
| `GET /api/v1/super-admin/listings/{id}/media` | every file, with the plan's allowance |
| `POST .../media` | upload a logo, banner, video or award |
| `POST .../media/{mediaId}/move?direction=up\|down` | reorder within a kind |
| `PUT .../media/{mediaId}/visibility` | take off the public page, or put back |
| `PUT .../media/{mediaId}/label` | correct an award's heading |
| `DELETE .../media/{mediaId}` | remove the row and the bytes |

**Hiding is the part that did not exist anywhere before.** `listing_media.is_hidden` has been a
column since S0005, and S0012 describes it as "a moderator's or an owner's deliberate *do not show
this*" — but nothing in the API had ever written to it. A moderator who needed a photo off a public
page had only deletion, which destroys the file and cannot be undone when the complaint turns out to
be mistaken. `SetVisibility` is the writer that column was added for.

Deliberately **not** bypassed: the plan allowance. Banners, video and awards are part of the
Verified plan, and `dbo.listing_visible_media` applies the allowance when the public page is read
(S0012, D10) — so letting staff past it would publish nothing and produce a staff member who
believes they added a photo nobody can see. The screen states the allowance instead. The owner's own
routes are untouched: still ownership-joined and still staged (S0034).

Reused rather than copied: `MediaFile.SniffContentType` (what the file *is* comes from its first
bytes, never from its name or the caller's Content-Type), `MediaFile.MaxBytesFor`, and
`OwnerMediaEndpoints.ReadItems`/`StillReferenced`, which were made `internal` because they carry no
ownership logic — a second copy of the projection is a second place for the public URL to drift.

Staff UI: `apps/staff-website/src/app/super-admin/listings/[id]/media/page.tsx` and
`media-actions.ts`, with a **Photos** tab added to `ListingStaffNav` (seven tabs now). It previews
each file, shows kind, dimensions and size, distinguishes *Showing* from *Hidden* from *Over the
plan* — three states with three different fixes — and puts Delete behind a confirmation that names
"Take off page" as the reversible alternative.

One real bug found and fixed on the way: `super-admin-api.ts`'s `send` set
`Content-Type: application/json` for **any** body, which would have made every multipart upload
unparseable. It is now `typeof init.body === "string"`, so a `FormData` body keeps the boundary
fetch generated. Every other caller builds its body with `json()`, so nothing else changes.

**The blocker, unchanged: the QA App Service has no media storage configured at all.** Not a partial
configuration — there is no `Media__Provider`, no `Media__BlobConnectionString`, no `Media__R2*` and
no `Media__BucketName` among its app settings. `IMediaStorage` is therefore
`UnconfiguredMediaStorage`, and the upload route answers **503** and writes no database row, which
is the correct behaviour: a row pointing at bytes that were never stored is a permanently broken
image. The screen reads `uploadsAvailable` from the API and replaces the form with a sentence
saying so, rather than collecting a file and throwing it away. Everything that is a database
operation — list, hide, show, reorder, relabel, delete — works on QA today.

Nothing was purchased and no storage resource was created. Configuring either Azure Blob or
Cloudflare R2 is a decision with a cost attached and is the user's to make.

### 30b. Category and area autocomplete — implemented and deployed

The clarified requirement: the owner types, matching options appear, the owner selects one.

`SearchableSelect` already matched case-insensitively on the label *and* the hint — so typing "food"
finds the trades under Food — kept the chosen slug in a hidden input, and cleared that slug the
moment the owner typed again, so the box can never read one thing and post another. What changed is
what happens when nothing matches.

* The listing editor no longer passes `otherLabel`, so there is no "My category is not listed" row
  and no `OTHER_VALUE` for it to post.
* `noMatchText` is new, and the editor names each field: **"No matching category found."** and
  **"No matching area found."** A shared "Nothing matches that" left the owner guessing which of
  the two boxes was the problem.
* `saveListingAction` no longer calls `suggestTaxonomy`. An unchosen answer arrives as an empty
  string and is refused with "Choose a category from the list." — nothing is created and nothing is
  queued. The screen used to record a taxonomy request *and then refuse the save anyway*, which is
  the worst of both; an existing listing has a public address built from its category and area and
  cannot wait in limbo for a new taxonomy row.
* `OTHER_VALUE` is still refused explicitly, and that is not dead code: the editor no longer renders
  the row that produces it, but a stale tab or a hand-made post still can, and it must never be
  forwarded as a slug.
* A listing that may not move — one in review, or suspended — posts no `localitySlug` at all, so the
  refusal is conditioned on `formData.has("localitySlug")`. Without that, the save would be
  impossible on exactly the listings waiting for somebody else to act.

`/onboarding` keeps its "not listed" path untouched, because a business with no listing yet has
nothing to lose by waiting. `check-area-category-entry.test.mjs` went from 10 tests to 16, rewritten
to the new rule rather than relaxed.

### 30c. The area relocation check — the gap is closed

`a9388cc` fixed a real defect (`locality_id` was missing from the columns an approval copies, while
`location` was present, so an approved move shifted the map pin and left the listing in its old
area) and shipped with no automated cover, saying so: the apply is C# and the database checks are
SQL.

`database/sqlserver/checks/listing_relocation_smoke.sql` is new — **14 assertions**, and the UPDATE
in it is `StagedListings.ApproveAsync`'s publish statement column for column. It asserts that the
area and the pin move *together*, that the other edited fields are published, that the slug does
**not** move (D63), that the listing stays active, that the staged copy is cleared, that the edited
sections come across, that an unrelated listing in the same area is untouched, and that the slug is
still unique directory-wide — which is what makes the old address resolve and redirect one hop
rather than 404.

It was **mutation-tested**: commenting out `locality_id = staged.locality_id`, reproducing the
original bug exactly, fails it with *"an approved move left the listing in its old area"*. Restored,
it passes.

Two assertions exist only to stop the check passing for the wrong reason: the live listing is
asserted to *start* in the old area, and the two areas are asserted to be genuinely different.

### 30d. Verification

`npm run verify` exit 0: **618 script tests** (+44), 80 web tests, **1,226 unit tests**, **380
integration tests**, two production builds, 0 warnings, 0 failures.

`npm run db:check`: **38 of 38 files pass** against `hyderab3_qa2_hl_db` (37 before, +1 new). The
three named explicitly: `media_smoke` 21 assertions, `media_visibility_smoke` 15,
`listing_overview_smoke` 13 — all pass.

Worth recording, because it is why the figures above do not line up with section 28's: measuring the
baseline in a bare git worktree reported 559 script tests with one failure. That failure was
`check-category-icons.test.mjs` being unable to resolve the workspace package `@hl/category-icons`
with no `node_modules` present, which also meant its 15 tests were never counted. The real baseline
is 574, and section 28's "653" was simply wrong.

**No migration was created.** `is_hidden` has existed since S0005, so the new feature needed no
schema change, and a migration written only to record that would be a migration. Schema version
stays **44** and `SchemaContract.MinimumSchemaVersion` is unchanged.

## 31. R2 media storage: strict upload limits, the 8 GiB budget, and live verification — 2026-12-12

Media uploads were infrastructure-blocked for the whole of sections 30a and before: no bucket, no
credentials, `UnconfiguredMediaStorage`, 503. That is now closed. This section records what was
built, what was configured, and — separately and deliberately — which of it was *measured* against
the live QA environment rather than only covered by tests.

### 31a. The bucket

| | |
|---|---|
| Name | `hyderabad-links-qa-media` |
| Storage class | **Standard** |
| Location | APAC |
| Jurisdiction | default |
| Created | 2026-12-12T13:27:24.627Z |
| Other buckets in the account | none; this is the only one |
| Infrequent Access | **not enabled**, and no lifecycle rule transitions to it |
| Lifecycle rules | one, Cloudflare's own "Default Multipart Abort Rule": incomplete multipart uploads are abandoned after 7 days. It deletes no stored object |
| CORS | not configured (`GET .../cors` → 404, "The CORS configuration does not exist"), so no browser-side direct write |
| Custom domains | none |
| Public delivery | the managed development domain `pub-275b08e6fce9499c905daad1052132f6.r2.dev`, read-only |

The S3 endpoint is used only server-to-server. It is never an image URL: `Media:PublicBaseUrl` is
the r2.dev host, and `R2MediaStorage` builds every public URL from that.

### 31b. File limits and formats

| Kind | Maximum | Accepted |
|---|---|---|
| `photo`, `logo`, `award` | **512,000 bytes** (500 KiB) | `image/png`, `image/jpeg` |
| `video` | **5,242,880 bytes** (5 MiB) | `video/mp4` |

Everything else is refused, SVG, GIF, WebP, MOV, 3GP, AVI and MKV included. WebP was *removed*
rather than hidden: `MediaFile.ExtensionFor("image/webp")` now answers `.bin`, and a script test
fails if the string "webp" appears in an accept list anywhere.

Three layers, and the API is the control:

1. **Browser** — `accept` attributes, a size check, and a 12-byte header sniff before submit.
2. **Server action**, in both Next.js apps — size plus the first 12 bytes, so a post with
   JavaScript disabled cannot skip the first layer.
3. **API** — the container is parsed, not sniffed. A PNG must carry the signature, an `IHDR`, and
   an `IEND` whose twelve bytes include the specification's fixed CRC `0xAE426082`. A JPEG is walked
   marker segment by marker segment to SOS, and must hold a real SOF and an EOI; the walk reads the
   stream rather than a head buffer, because a camera's APP1 EXIF block is routinely larger than
   64 KiB. An MP4 is walked box by box: `ftyp` with an allow-listed major brand, a `moov`, an
   `mdat` or `moof`, and box lengths that tile the file exactly.

Refusal codes: **400** empty or declared-length mismatch, **413** too big, **415** wrong format,
**422** structurally broken, **429** rate-limited, **503** storage unconfigured or paused,
**507** storage full.

Nothing trusts the filename, the browser's MIME type or the client's reported length. The declared
length is compared against the real stream and a mismatch is a 400.

This also closed a weakness that predated the work: the old MP4 check looked only for `ftyp` at
offset 4, so a QuickTime `.mov` renamed `.mp4` was stored and served as `video/mp4`.

**The per-listing media-count limits are untouched.** They still come from the `plans` columns
through the same `MediaAllowanceDto` query — the diff changes neither — and the count gate still
runs before the budget, so a full gallery is refused on count rather than on storage.

### 31c. Storage cap and accounting

| | |
|---|---|
| Cap | **8,589,934,592 bytes** (8 GiB), `Media:StorageCapBytes` |
| Migration | `S0045__media_storage_budget.sql`, purely additive. Schema version **45**; `SchemaContract.MinimumSchemaVersion` raised 44 → 45 |
| Tables | `dbo.media_storage_account` (single row, `id = 1`) and `dbo.media_storage_reservations` |
| Mechanism | the ledger row is locked, headroom is tested, a reservation is written, the bytes go to R2, and the reservation is committed in the same transaction as the `listing_media` row |
| Headroom test | `committed + SUM(pending, unexpired) + this file ≤ cap`, so two concurrent uploads cannot both see the same headroom |
| Expiry | 10 minutes (`Media:ReservationMinutes`); an expired reservation stops counting and is swept |
| Failure | released with a reason, and the stored object deleted, by `Abandon` |
| Deletion | credits the ledger in the same statement that removes the row (`OUTPUT deleted.storage_key, deleted.byte_size`), clamped at zero |
| Accounting unit | **DISTINCT `storage_key`**, because a staged listing copy shares its original's key (S0034) and must not be counted twice |
| Rate limits | 12 uploads a minute and 120 an hour per owner, counted from reservation rows; 20 a minute per IP on the two upload routes, which is what catches the cheap refusals that never reach a reservation |
| Kill switch | `Media:UploadsDisabled` |

No DB lock is held across the network upload. The trade is an orphaned object when a request dies
between the PUT and the commit, which is what `media-reconcile` exists for.

### 31d. Credential scope, measured — no value is recorded anywhere

The S3 credential is an R2 API token restricted to this one bucket with object read and object
write only. Its two halves live in the App Service and nowhere else. Rather than take the token's
stated scope on trust, the scope was probed with SigV4 **from inside the App Service container**, so
the secret never left Azure:

| Operation against `hyderabad-links-qa-media` | Result |
|---|---|
| `PUT` an object | **200** |
| `HEAD` the object | **200**, `text/plain` |
| `GET` the object through the S3 endpoint | **200**, SHA-256 identical to the bytes sent |
| `GET ?list-type=2` (list this bucket) | **200**, the one key |
| `DELETE` the object | **204**, then `GET` → **404** |
| `GET /` — **ListBuckets**, account-wide | **403 AccessDenied** |
| `GET /<another bucket>` | **403 AccessDenied** |
| `DELETE` the bucket itself | **403 AccessDenied** |
| Anonymous `PUT` to the r2.dev domain | **401**, and a follow-up `GET` → **404**: it did not land |

So the credential can read and write objects in one bucket and can do nothing else, and public
delivery is read-only in fact and not merely in intention.

### 31e. Azure configuration key names — values deliberately absent

`Media__Provider` · `Media__R2AccountId` · `Media__R2AccessKeyId` · `Media__R2SecretAccessKey` ·
`Media__BucketName` · `Media__PublicBaseUrl` · `Media__StorageCapBytes` ·
`Media__ReservationMinutes` · `Media__UploadsPerMinute` · `Media__UploadsPerHour` ·
`Media__UploadsDisabled` · `RateLimiting__MediaUploadPermitPerMinute`

No R2 credential is in Git, in a frontend bundle, or in any Vercel environment variable. The
websites never see one: they call their own Next.js server, which calls the API, and only the API
holds the keys. The public base URL is the only R2 value that reaches a browser.

### 31f. The API's own view of R2

On startup the API probes the bucket and says so. From the deployed package, run in the container:

```
info: BusinessDirectory.Api.Media.R2MediaStorage[0]
      Cloudflare R2 is reachable. Bucket: hyderabad-links-qa-media
      | public base: https://pub-275b08e6fce9499c905daad1052132f6.r2.dev | objects seen: 0
```

Before the credentials were added the same line read
`Media storage is not usable: Media:Provider is 'r2' but Media:R2AccessKeyId and/or
Media:R2SecretAccessKey is not set. Uploads will be refused.` — both states observed, in order.

### 31g. The rejection matrix, measured against the running API

Real bytes, over HTTP, through the authenticated owner route. Fixtures were built by porting
`backend/BusinessDirectory.UnitTests/MediaFixtures.cs` so each file hits an exact byte length.

| Case | Kind | Declared type | Result |
|---|---|---|---|
| exactly 512,000 bytes, valid PNG | photo | `image/png` | passed validation (then refused by the plan allowance) |
| 512,001 bytes, valid PNG | photo | `image/png` | **413** |
| exactly 5,242,880 bytes, valid MP4 | video | `video/mp4` | passed validation (then refused by the plan allowance) |
| 5,242,881 bytes, valid MP4 | video | `video/mp4` | **413** |
| GIF bytes named `.png` | photo | `image/png` | **415** |
| WebP bytes named `.jpg` | photo | `image/jpeg` | **415** |
| executable bytes named `.png` | photo | `image/png` | **415** |
| valid PNG declared `video/mp4` | video | `video/mp4` | **415** |
| valid MP4 declared `image/png` | photo | `image/png` | **415** |
| SVG | photo | `image/svg+xml` | **415** |
| GIF | photo | `image/gif` | **415** |
| WebP | photo | `image/webp` | **415** |
| MOV (QuickTime `qt  ` brand) | video | `video/mp4` | **415** |
| 3GP (`3gp4` brand) | video | `video/3gpp` | **415** |
| AVI | video | `video/x-msvideo` | **415** |
| MKV | video | `video/x-matroska` | **415** |
| PNG truncated before `IEND` | photo | `image/png` | **422** |
| MP4 with no `moov` | video | `video/mp4` | **422** |

Eighteen cases, eighteen expected answers. The two "passed validation" rows matter as much as the
refusals: they are what proves the limit is *inclusive*, since the only thing that stopped them was
the plan.

Authorisation on the same route, measured: no token **401**; a malformed token **401**; a valid
owner token against three listings belonging to other owners **404** each (not 403 — the route does
not confirm that a listing it will not serve exists).

### 31h. Reconciliation, run three times

`media-reconcile` was run from the deployed package inside the container, in report-only mode.

| State | What it said |
|---|---|
| Empty bucket, empty ledger | `listing_media: 0 keys, 0 bytes` · `reservations: 0 pending` · `bucket: 0 objects, 0 bytes` · drift 0 · "The ledger, the rows and the bucket all agree." |
| One unreferenced object present | `bucket: 1 object, 41 bytes` · drift **+41** · `ORPHANS: 1 object ... 41 byte(s)`, and it declined to touch it: "1 of them are newer than 2 hour(s) and are left alone: an upload in flight stores its object before its row exists." |
| After the object was deleted | back to full agreement, headroom 8,589,934,592 |

The grace period is the point of the middle row. A reconciler that deleted anything it could not
find a row for would delete the object of every upload currently in flight.

It also refuses to run blind: with no provider configured it answers "media storage is not
configured, so there is no bucket to compare against" and changes nothing, rather than reading an
empty listing as "every object is an orphan" and zeroing the ledger.

### 31i. What was *not* uploaded, and why

**No file was stored through the application's own upload path, and no `listing_media` row was
created.** The blocker is entitlement, not infrastructure:

- A disposable test owner was registered through the ordinary OTP flow, and a disposable listing
  ("QA MEDIA TEST - DELETE ME", id 1032) was created through the ordinary onboarding endpoint.
- Every upload to it was refused **409 — "The Free plan does not include photos."** The `free` plan
  carries `photoLimit 0, videoLimit 0, logoLimit 0, awardLimit 0`; only `verified` includes media.
- Putting the listing on `verified` needs either a Cashfree payment or a Super Admin grant. Neither
  was available: payments are forbidden here, and no staff session exists. Creating a staff account
  with the `create-admin` verb would have worked and was deliberately not done — self-granting
  privilege to make a test pass is not a test result.
- The listing was deleted afterwards (`DELETE /api/v1/me/listings/1032` → 200, then 404). The test
  owner and its business row remain, named so they are obvious.

So the ledger-to-R2 round trip — reserve, store, commit, credit on delete — is covered by the unit
tests, by the 16-assertion `media_storage_budget` database check, and by the reconciler against the
real bucket, but **not** by an upload that an owner's browser could have made. That is the one gap
in this section.

### 31j. A defect this found

The 413 message was built from rounded units, so one byte over the limit read:

> That image is 500 KB. The limit is 500 KB, so resize or re-export it first.

True of nothing: 512,001 bytes and the 512,000-byte limit both round to "500 KB". It took uploading
a one-byte-over file against the running API to see it. `MediaFile.TooBigMessage` and both copies
of `media-limits.ts` now fall back to exact bytes when the two round to the same text, and pin the
grouping to `en-IN` so a container's locale cannot change a sentence a person reads. Three tests
hold it: two in `MediaFileTests`, one in `scripts/media-limits.test.mjs` keeping the API and the
websites saying the same thing.

### 31k. Verification

`npm run verify` exit 0: **628 script tests**, 80 web tests, **1,285 unit tests**, **387 integration
tests**, two production builds, 0 warnings, 0 errors. `npm run db:check`: **39 of 39** pass against
`hyderab3_qa2_hl_db`, including the new `media_storage_budget` check's 16 assertions.

`MediaUploadRateLimitTests` is worth naming. `RequireRateLimiting` on a route is wiring that fails
silently — a policy registered under one name and required under another compiles and limits
nothing — so it is asserted over real HTTP: twenty-five unauthenticated posts answer 401 twenty
times and then 429 five times. The same probe against the deployed API returned 4 × 401 and
26 × 429 on a 30-request parallel burst, the 401 count being low only because a sequential probe had
already spent most of that minute's allowance.

Deployments: `e948e85` (the implementation) via workflow run **48980280703**, and `dd6f030` (the
rate-limit test) via run **48981526254**, both `test`, `build` and `deploy` green, both websites
Ready on the same SHA. `/health/live` and `/health/ready` Healthy throughout.

### 31l. Cost, stated honestly

Account-level usage at the time of writing: **0 bytes stored, 0 objects, and zero Infrequent Access
of any kind**. Operations in the preceding 24 hours were in the tens — one `PutObject`, six
`GetObject`, twelve `ListObjects` — against free allowances of a million Class A and ten million
Class B a month.

What the 8 GiB cap is: a limit on what *this application* will store in *this bucket*, enforced by
our own ledger at the moment of upload. What it is not:

- **Not a guarantee of a zero Cloudflare bill.** The free allowance is account-level, not
  per-bucket, and this cap knows nothing about any other bucket or any future one.
- **Not a refund mechanism.** Deleting an object frees ledger headroom; it does not rewind the
  GB-hours already accrued in the billing month.
- **Not an operations cap.** Storage and operations are billed separately, and Cloudflare offers no
  hard operation-spend ceiling, so none is claimed. What bounds operations here is the rate limits
  and the kill switch.
- **Not a production delivery story.** `r2.dev` is a development domain, rate-limited by Cloudflare
  by design. It is right for QA and would need a custom domain for production.

### 31m. The deployed public API, measured directly — 2026-12-12, later the same day

Section 31g's matrix was run against the deployed *package*, started as a private instance inside
the App Service container. This re-runs it against the **public endpoint** on
`hyderabad-links-qa-api-01`, over TLS from outside, so nothing about it depends on how the process
was started.

An owner session was opened the same way as before — the deployed package run privately with
`Sms__Provider=console` and `Email__Provider=console`, so the login code went to a file inside the
container and no message left Azure. The token that session returns is accepted by the public API
(`GET /api/v1/me/listings` → 200), because both read the same `Auth__JwtSigningKey` from the same
App Service settings. That is what made a public measurement possible without a second sign-in.

**The corrected 413, from the public API.** This is section 31j's fix, measured rather than
inferred:

| Request | Answer |
|---|---|
| 512,001-byte valid PNG as a photo | **413** — "That image is 5,12,001 bytes. The limit is 5,12,000 bytes, so resize or re-export it first." |
| 5,242,881-byte valid MP4 as a video | **413** — "That video is 52,42,881 bytes. The limit is 52,42,880 bytes." |

The grouping is the pinned `en-IN`, and it is pinned in the right direction: a Linux container with
no locale would have produced `512,001` from the host's culture, and both the API and the websites
now say `5,12,001`.

**The full matrix, on the public endpoint.** Twenty validation cases and three authorisation cases,
every one as specified: empty file **400**; one byte over **413** for both kinds; exactly at the
limit passing validation; GIF, WebP and executable bytes behind a `.png` or `.jpg` name **415**;
a valid PNG declared `video/mp4` and a valid MP4 declared `image/png` **415**; SVG, GIF, WebP, MOV
(`qt  `), 3GP (`3gp4`), AVI and MKV **415**; a truncated PNG and an MP4 with no `moov` **422**; no
token **401**; a malformed token **401**; a valid token against another owner's listing **404**.

Why "exactly at the limit" shows as **404** here rather than section 31g's 409: gate 1 (what the
file actually is) runs before gate 2 (the listing and its allowance), so an over-limit or wrong-type
file is refused on its own merits whatever listing is named, while a *valid* file reaches the
listing lookup and is refused there. The pair is the evidence that the limits are inclusive, and it
is also the reason none of these twenty attempts read or touched another owner's listing.

**No refusal left a trace.** After twenty rejected uploads, `media-reconcile` reports
`reservations: 0 pending key(s)` and `drift: 0 byte(s)`. The cheap refusals happen before a
reservation is taken, exactly as designed, so an abusive caller cannot fill the ledger with
rejected attempts — which is also why the per-IP limit exists, since those attempts leave nothing
for the per-owner counter to see.

**Still outstanding: one upload through the application's own storage path.** A Verified listing was
granted for this purpose, but its id did not reach this session (the instruction arrived with the
placeholder `[INSERT LISTING ID]` unfilled), and it is not held by the disposable test owner —
`GET /api/v1/me/listings` for that account returns an empty array, and listing 1032 from section 31i
stays 404 after its deletion. Signing in as whichever owner does hold it would mean opening a
different person's account, so this step waits on the id.

`npm run verify` exit 0 (628 script, 80 web, 1,285 unit, 387 integration, two builds, 0 warnings,
0 errors) and `npm run db:check` 39 of 39, both re-run at `e568c12`. Bucket and ledger both zero,
drift zero, nothing to clean up.

## 31n. The grant screen was broken, and that is why no listing could be made Verified — 2026-12-12

The media work needed a listing with the Verified plan. Granting one is done on **Subscription
management** in the staff app, and that screen answered **"Something went wrong. Please try
again."** every time it loaded. It was not a display problem: the screen that shows plans is the
screen that grants them, so nothing could be granted at all.

**What it was.** `GET /api/v1/super-admin/subscriptions` builds one statement:

```
WITH rows AS (... li.slug, pc.slug AS category_slug, ci.slug AS city_slug,
                  last.bought_at, lo.slug AS locality_slug ...),
     page AS (SELECT * FROM rows ORDER BY ... OFFSET ... FETCH ...)
SELECT ..., p.slug, p.category_slug, p.parent_category_slug
FROM (SELECT 1 AS one) AS always_one_row LEFT JOIN page p ON 1 = 1
```

`rows` has no `parent_category_slug`. SQL Server refuses the whole batch with **error 207,
`Invalid column name 'parent_category_slug'`**, so the endpoint answered 500 on every request.

Reproduced against `hyderab3_qa2_hl_db` before anything was changed, with a throwaway check that
ran the endpoint's own SQL inside a transaction and reported the server's message verbatim:

```
FAIL  REPRODUCED error 207: Invalid column name 'parent_category_slug'.
      (the transaction was rolled back; the check wrote nothing)
```

**Where it came from.** Commit `7ffde85`, "city-first public URLs", changed the public listing URL
from parent-category-first to city-first. It changed what the `rows` CTE selects and it changed the
column indices the reader reads — 21 is now the city and 23 the locality — but it left the outer
select list naming the column the URL no longer uses. The reader and the CTE moved; the list
between them did not. `parent_category_slug` dates from the initial import and has been wrong ever
since that commit.

**The fix** is that one line: `p.slug, p.category_slug, p.city_slug, p.bought_at, p.locality_slug`,
which puts slug at 19, category at 20, city at 21, bought_at at 22 and locality at 23 — exactly
what `PublicUrl.ForListing(citySlug, localitySlug, categorySlug, listingSlug)` is handed. Verified
by running the corrected query against QA: it returns every listing, and no row has a null
`city_slug` or `locality_slug`.

**Why nothing caught it.** `scripts/check-sql-columns.test.mjs` exists for precisely this class of
bug, and it said so in its own list of gaps: *"Derived tables, CTEs and `OUTER APPLY` results.
Their columns are whatever the subquery selected. Those aliases are skipped, not guessed at."*
`p` is a CTE alias, so every column read off it was skipped. The .NET tests run without a database
on purpose, so a wrong identifier inside a string is invisible to them, and no database check
touched this screen.

That gap is now closed rather than noted. The checker reads a CTE's select list and binds its
alias like any table's, and a `SELECT *` over a single other CTE inherits that one's names — which
is what `page` needs, and without it this particular bug stays invisible. A `SELECT *` over a join
still resolves to nothing and is still skipped, so the parser reports silence rather than guesses.
Fixing it also exposed a second, quieter fault in the same file: the CTE pattern was
`\b(?:WITH|,)`, and there is no word boundary between `)` and `,`, so it matched the first CTE of a
list and none of the ones after it.

Coverage went from **1,997 to 2,127** `alias.column` references resolved across the same 366 SQL
literals — 130 that used to be skipped — and **no other broken CTE reference exists in the API**.
Three tests were added: the broken query is caught, the corrected one is clean, and an unreadable
CTE is still skipped instead of guessed at.

**Not related to the media work.** S0045, the storage ledger and the R2 path are untouched by this;
it was found only because granting Verified is the prerequisite for the upload test.

**Also measured, and worth recording.** `Sms__Provider` on the QA App Service is `hyonweb`, the
real paid gateway. A sign-in attempt for the disposable test owner on the live site produced
`HYONWEB SMS request submitted for phone ending in 0001` in the API log — a real, billed message to
a number nobody holds, so no code can ever arrive that way. Owner sessions for testing are opened
instead by running the deployed package as a private in-container instance with `Sms__Provider=console`,
which sends nothing.

**The disposable listing.** Listing **1147**, "QA MEDIA TEST - DELETE ME", was created through the
owner workflow under the test account `+91 9000000001` (user 699, business 525), because that
account's only previous listing, 1032, was deleted at the end of the previous run and the business
was left with none. It is a draft on the free plan, and uploading a valid PNG to it returns
**409 "The Free plan does not include photos."** — gate 2 refusing on plan entitlement, which is
the control the Verified grant exists to lift.

## 31o. Three reported staff-app faults: one real, two by design — 2026-12-12

Reported together after the `ff26c4d` deployment: the Subscription management screen still failed,
the badge read ADMIN instead of SUPER ADMIN on `/admin/listings`, and the Dashboard button did
nothing. They turn out to be one defect and two correct behaviours.

### The real one: the list refused the request before it ran

`SuperAdminSubscriptionEndpoints.List` declared `int page, int pageSize` — required, no defaults.
`listSubscriptions` in the staff app sends `state`, and `page` only when it is greater than 1; it
has **never** sent `pageSize`. A minimal API answers a missing non-nullable value-type parameter
with **400 before the handler runs**, so the screen failed on every load.

Measured, not inferred. A hermetic integration test mints a super-admin token — the policy needs
only the audience, so no database is touched — and sends exactly what the staff app sends:

| Request | Before | After |
|---|---|---|
| `/api/v1/super-admin/subscriptions` | **400** | not 400 |
| `?state=all` | **400** | not 400 |
| `?state=verified` | **400** | not 400 |
| `?state=all&page=2` | **400** | not 400 |
| same route, no bearer token | 401 | 401 |

The 401 control matters: it proves the four requests reached binding rather than stopping at the
authorization policy, so the 400 is binding and nothing else.

**This is not what 31m/`ff26c4d` fixed.** That commit corrected a genuine SQL fault —
`Invalid column name 'parent_category_slug'`, reproduced against QA — but the request never got as
far as the SQL, so fixing it could not change what the screen did. Both were real; they sat one
behind the other, and the 400 was in front.

`int? page = null, int? pageSize = null` is what every other paged endpoint in the API already
declares — six `int? page` and two `int? pageSize`. This was the only handler of its kind, which is
why nothing else on either surface showed the fault.

**Guarded twice.** The four-case theory above, and a test that walks the registered
`EndpointDataSource` and fails if any endpoint takes a `page` or `pageSize` that is a required
non-nullable value type. The second covers a list nobody has written yet, from the moment it is
mapped.

### Not a defect: the ADMIN badge on /admin/listings

The database is not the problem and neither is the session. All four admin accounts are `super_admin`,
`active`, and hold both `admins.manage` and `plans.manage` (checked read-only; no role was altered,
and `roles` are `admin` with 12 permissions and `super_admin` with 21).

`SUPER_ADMIN_NAV` contains twelve rows that point into `/admin/...` — Reviews, Reports, Listing
Changes, Categories, Areas, Requests, Services, SEO Management, Search Management, Blog, Homepage
strip, Popular categories. That is deliberate: a super-admin sign-in keeps the admin session too, and
`visibleNav` says so in as many words — *"a row pointing at /admin is reachable from the super
surface and must not be marked"*. Following one of them renders `AdminChrome`, whose
`surfaceLabel` is "Admin". The badge is reporting the surface accurately. Signing in again is not
needed: any `/super-admin/*` row returns the SUPER ADMIN badge, and that is also the quickest way to
tell a crossed surface from a lost session — a lost one lands on `/login?tab=super` instead.

### Not a defect, but a dead control: the Dashboard button

`ADMIN_NAV`'s Dashboard points at `/admin`, and `apps/staff-website/src/app/admin/page.tsx` is a
single `redirect("/admin/listings")` — the admin surface has no dashboard; moderation is its only
job. Every cross-surface click therefore lands on `/admin/listings`, and pressing Dashboard there
redirects to the page already open. It is working exactly as written, and it can never do anything
else. Left alone for now: pointing it elsewhere or dropping the row changes what the navigation
offers, which is a product decision rather than a bug fix. The super surface's own Dashboard
(`/super-admin/overview`) is a real page and is unaffected.

## 31p. The super-admin sidebar no longer hands you the admin panel — 2026-12-13

31o called the ADMIN badge "not a defect", and on the code as it stood that was accurate: twelve
rows of `SUPER_ADMIN_NAV` pointed into `/admin/...`, every one of them loaded, and the badge was
reporting the surface it was on. It was still the wrong behaviour to ship. Opening Reviews from the
super-admin menu replaced the SUPER ADMIN badge with ADMIN, replaced the super sidebar with the
admin one, and from there every link led further into `/admin` — so the most privileged account in
the system could reach eleven of its own sections only by leaving its own interface. Reported as
losing super-admin access, and that is a fair description of what it looked like.

### What was done

Each shared section is now **one screen mounted twice**. The body of each `page.tsx` moved into a
`<Section>Screen.tsx` beside it that takes a `surface: "admin" | "super-admin"` prop and builds
every link, redirect and breadcrumb through `sectionPath(surface, path)` in the new
`apps/staff-website/src/lib/staff-surface.ts`. `/admin/<section>/page.tsx` renders it with
`surface="admin"`, `/super-admin/<section>/page.tsx` with `surface="super-admin"`, and a
`/super-admin/<section>/layout.tsx` wraps it in `SuperAdminChrome`. No screen, query, permission
check or endpoint was duplicated; the admin routes are unchanged in behaviour.

Fourteen routes were added, all server-rendered (`ƒ` in the build):

```
/super-admin/reviews          /super-admin/seo        /super-admin/blog
/super-admin/reports          /super-admin/search     /super-admin/blog/new
/super-admin/listing-changes  /super-admin/services   /super-admin/blog/[id]
/super-admin/categories       /super-admin/locations  /super-admin/homepage/scrolling-text
/super-admin/suggestions                              /super-admin/homepage/popular-categories
```

Two smaller things came with it. `admin/services/ServicesScreen.tsx` wrapped itself in
`AdminChrome`, which a screen mounted on two surfaces cannot do — the chrome moved into
`admin/services/layout.tsx`, matching every other section. And the homepage actions' `back()` and
`fail()` helpers now take the surface and a section-relative path, so a save revalidates **both**
mounts: they are separate cache entries over the same rows, and revalidating only the caller's left
the other surface a change behind.

`visibleNav`'s escape hatch is gone. It read *"a row pointing at /admin is reachable from the super
surface and must not be marked"*, which was true and was exactly the mechanism of the fault. A
cross-surface row is now marked inert on either surface, so a row added later cannot quietly change
somebody's surface — it fails visibly instead, and `check-staff-surface-routes.test.mjs` fails
before that.

### Still true, and still not defects

The Dashboard button on `/admin` (31o) is untouched: it still redirects to `/admin/listings`. What
changed is that a super admin no longer *arrives* on `/admin/listings` by using their own menu, so
the dead control is no longer in their way. Nothing about authentication, authorization,
permissions or any database operation was altered; the API checks every permission exactly as
before, and the new routes are guarded by the same `authed()` redirect — probed unauthenticated,
all thirteen send the visitor to `/login?tab=super&next=<the super-admin path>`, and the admin
routes still send them to `?tab=admin`.

### Verification

`npm run verify` end to end: 645 script tests, 80 web tests, two production builds, the .NET build,
1,285 unit tests and 393 integration tests — **0 failures**. Six existing script tests needed
updating because the code they read had moved out of `page.tsx`, and
`scripts/check-staff-redirects.test.mjs` needed to learn `sectionPath(...)`: without that its
redirect targets simply vanished from the scan, and the guard that exists because eight redirects
once pointed at nothing would have gone quiet on a dozen screens.

`scripts/check-staff-surface-routes.test.mjs` is new, and was checked against four deliberate
regressions, each caught by the test named beside it: a nav row repointed at `/admin`
(*no super-admin sidebar row points at the admin surface*), `AdminChrome` added to a super-admin
page (*each surface renders only its own shell*), an `"/admin/reviews"` literal put back into a
shared screen (*a shared screen builds its links from the surface it was given*), and a
`/super-admin` mount deleted (*every sidebar row resolves to a route that exists*).

Not deployed. Awaiting approval for the push, which is what deploys the QA staff website.

## 31q. Deleting a listing "failed" because the refusal could not be shown — 2026-12-13

Reported from the deployed QA site: Delete on `/super-admin/listings` comes back to
`/super-admin/listings?error=Something%20went%20wrong.%20Please%20try%20again.`

### Root cause

Nothing about the deletion is broken. The API refuses to delete a listing that carries a
subscription or a payment, on purpose and with a sentence saying what to do instead:

> This listing has a subscription or payment history, which would be deleted with it. Archive it
> instead: that takes it off the site and keeps the records.

It sends that as `new DeleteBlockedDto(Message, Subscriptions, Payments)` with a 409, which
serialises to `{"message": ..., "subscriptions": n, "payments": n}`.
`toFailure` in both staff API clients read a ProblemDetails `detail` and a validation `errors` map
**and nothing else**, so that body matched neither branch and the function fell through to its one
generic sentence. The message existed, was written deliberately, is asserted by a test
(`check-super-admin-listing-delete.test.mjs`: *"the refusal must name the thing to do instead"*),
travelled the whole way to the staff server — and was dropped on arrival.

The same fall-through covered every failure with no readable body: a 500, a 502 while the App
Service cold-starts, and a refusal all read identically. `apps/main-website` had already solved
this for the public site in `api-failure-message.ts`, after an owner-facing bug that cost three
rounds of investigation; the staff app never got it.

**Eighteen handlers** across five endpoint files answer with a `{ message }` body, so this was never
only about deleting a listing.

### What was ruled out

- **Not the navigation refactor (31p).** `/super-admin/listings` is its own section, not one of the
  shared mounts; neither its `page.tsx`, its `actions.ts` nor the endpoint was touched by `ccceb09`,
  and `deleteListingAction` takes no surface argument.
- **Not authorization.** A 403 from `AuthorizeSuper` is a `Results.Problem`, so it carries `detail`
  and would have read "You do not have permission to do that." A 401 redirects to the sign-in
  instead of rendering a message at all.
- **Not an already-deleted listing.** The action special-cases 404 as "That listing is already
  gone."
- **Not a foreign-key failure in the delete itself.** All seventeen foreign keys that reference
  `dbo.listings` declare a delete rule — fourteen `ON DELETE CASCADE`, three `SET NULL` — so the
  final `DELETE` cannot be refused by a constraint, which is the usual source of a 500 here.

What could not be settled from this side is **which** of the two remaining branches the click hit:
the 409 above, or an unexplained 5xx. There is no server-side record to consult — application
logging is `Off` on the App Service, there is no Application Insights resource in the QA
subscription, and the container's stdout log has held nothing but startup lines since
2026-12-12 18:36. Both branches now produce a legible message, so the next attempt says which it
was: a refusal names the subscription and offers Archive, a 5xx says the server had a problem.

### The fix

Staff website only — **the API is unchanged, so no API deployment is involved.**

- `apps/staff-website/src/lib/api-failure-message.ts` (new): `messageForStatus`, a copy of the
  public site's, with the header explaining why it is a copy and not a shared module.
- `admin-api.ts` and `super-admin-api.ts`: `toFailure` now reads a third body shape, `message`, and
  defaults to `messageForStatus(response.status)` instead of one sentence for every failure.

Nothing else changed: no permission, no endpoint, no query, no safeguard. The 409 still blocks the
delete, the confirmation dialog still names the listing, `returnTo` is still refused unless it is a
path on this site, and the audit row is still written first and inside the transaction.

### Verification

`npm run verify`: **0 failures** — 652 script tests, 87 web tests, two production builds, the .NET
build, 1,285 unit and 393 integration tests. No listing was deleted, and no database row was read,
written or rolled back during this investigation.

Three new guards, each checked against a deliberate regression:

| Mutation | Caught by |
| --- | --- |
| the `message` branch removed from a client | *both staff clients read every error shape the API sends*, and the new test in `check-super-admin-listing-delete.test.mjs` |
| the default back to the one generic sentence | *with no message of its own, the status picks the wording* |
| the staff copy of `messageForStatus` reworded | *the staff wording has not drifted from the public site's* |

Live confirmation of the message a blocked delete now shows is still outstanding: it needs a
deployment, and then one click on a listing that carries a subscription.

## 31r. A super admin can delete a paid listing, and the money stays — 2026-12-13

Asked for: permanent deletion of a Verified listing, with a warning that says what it carries,
without the 409 that refused it. Asked for *with* a condition — never silently erase payment
history — and that condition is the whole design.

### The limitation, stated before anything was changed

Two cascades meet on the money:

```
listings.id      --ON DELETE CASCADE-->  subscriptions.listing_id
subscriptions.id --ON DELETE CASCADE-->  subscription_payments.subscription_id
```

SQL Server walks that chain. `DELETE FROM dbo.listings WHERE id = @id` therefore removed the
listing's subscription periods **and, through them, every payment row linked to one** — amount,
provider payment id, `paid_at`, all of it, two levels down and with no application code involved.
`subscription_payments.listing_id` carries no foreign key, on purpose since S0009 (a second cascade
path to the same table is refused outright by SQL Server), so payment attempts never linked to a
period already survived with a dangling `listing_id`. Half-erased and half-orphaned.

That is why the 409 existed, and removing it without a schema change would have erased payment
history on the first click. The owner chose the retain-in-tables model from the three put to them.

### What was built

**S0046, purely additive.** `dbo.retained_subscriptions` — the subscription period copied out,
with the listing's id, slug and name, the grant columns from S0033 (a complimentary period has no
payment row at all, so `source`, `granted_by_admin_id` and `grant_reason` are the only record that
a year of Verified was given away), and who deleted it. No foreign key to `dbo.listings`, because
the point is that the listing stops existing. Plus
`dbo.subscription_payments.retained_subscription_id`, nullable, with a foreign key that is
`NO ACTION` in both directions: a retained period cannot be deleted while a payment points at it.

**`RetainedSubscriptions.RetainForListingAsync`**, called inside the deleting transaction before the
delete. One batch: copy each period, then `SET retained_subscription_id = …, subscription_id = NULL`
on every payment that belonged to one. Nulling that column is the trick — once no payment links to
the row being deleted, the cascade cannot reach it, and the payment is left exactly as it is, every
column intact, in the table a revenue report already reads.

**The endpoint.** `?acknowledgeFinancialHistory=true` is now required before a listing with any
financial history can be deleted. Without it the 409 and its counts are exactly what they were —
for an out-of-date page, a script, or anybody calling the API by hand. The flag is an
acknowledgement and never a permission: `listings.delete` is still checked against a super-admin
token first, and a test asserts that ordering. An override is logged under its own action,
`listing.deleted_with_financial_history`, with what was kept, so the log can be read for exactly
those without parsing anybody's JSON.

**R2, which was leaking.** The super-admin delete never deleted a single object: a cascade cannot
carry an `OUTPUT` clause, so the storage keys had to be collected before the delete, and nothing
did. Every photo of every deleted listing stayed in the bucket, paid for and referenced by nothing.
The keys and byte sizes are now read inside the transaction (the listing's own media and any staged
copy's), and after the commit each key that no surviving row still references is deleted and its
bytes given back to the `media_storage_account` ledger — the same order and the same
`StillReferenced` question as deleting one photo.

**The screens.** Both call sites — the Listings table and the listing's own page — now choose
between two confirmations from `listing.hasFinancialHistory`, a boolean computed from the same pair
of `EXISTS` the endpoint blocks on, so the dialog cannot promise something the API will refuse. A
free listing: "Permanently delete this listing?", the name, Cancel / Delete Permanently. A paid one:
the same, plus **"This listing has a Verified subscription or payment history"** and the sentence
that its subscription and payment records are kept. Only that branch posts the acknowledgement, so
what the API is asked for is exactly what was shown and agreed to. No amount, provider id or owner
detail is sent to either screen — a boolean is all the dialog needs.

Cancellation and repeat clicks were already handled by `ConfirmButton` (Cancel is focused first and
is `type="button"`; both buttons disable on `useFormStatus`; Escape is ignored while a request is in
flight) and by the handler's `UPDLOCK, HOLDLOCK, ROWLOCK` plus its 404 on a second attempt, which
the staff app shows as "That listing is already gone."

`SchemaContract.MinimumSchemaVersion` is raised to **46**: the retention path writes the new table
with no probe and no fallback, so against an S0045 database that one action fails with a 500 rather
than deleting anything. **S0046 must be applied before this build is deployed.**

### Verification

`npm run verify`: **0 failures** — 662 script tests, 87 web tests, two production builds, the .NET
build, 1,285 unit and 393 integration tests. Two existing positional guards needed their counts
raised, which is what they are for: `DetailSelect` now selects 30 columns, and `AdminListingDto` no
longer ends at `ManagedBy`.

Fourteen new assertions in `check-super-admin-listing-delete.test.mjs`, five of them
mutation-checked: removing the safeguard entirely, leaving the payments in the cascade, sweeping the
bucket before the commit, serving one dialog for both cases, and adding a subscription column
nobody retains — each caught by the test named for it. The last is a drift guard: every column of
`dbo.subscriptions` except `updated_at` must appear in the retention's SELECT, so a column added
later cannot be erased silently.

`database/sqlserver/checks/super_admin_listing_delete.sql` is new and is the behavioural proof: it
inserts its own listing, subscription and payment, performs the endpoint's exact sequence, asserts
the payment survived with every column and still names the period it paid for, then deletes a
*second* listing the naive way and asserts that payment was destroyed — so the test fails if the
retention is ever simplified away. It rolls back, and it reads nothing it did not insert.

**Applied and verified on the QA database, 2026-12-13.** With approval:
`npm run db:migrate` against `hyderab3_qa2_hl_db` on the approved QA server applied S0046 and
nothing else (`--what-if` listed exactly one pending migration first). The guard printed
`approved QA server / catalogue: hyderab3_qa2_hl_db / resolved from: user-secrets`, no connection
string.

`npm run db:check -- super_admin_listing_delete`: **PASS, 11 assertions**. Then the whole suite,
because the migration touches `subscription_payments`: **all 40 checks pass**, including
`subscription_smoke` and `media_storage_budget`. The check rolls back, and it ran twice (alone and
in the suite) — its owner's `users.phone_e164` is unique, so a leaked first run would have failed
the second with a duplicate key. It did not.

The live API was unaffected, as expected: `MinimumSchemaVersion` is a *lower* bound, so the deployed
build (45) runs against an S0046 database, and S0046 adds only a table and a nullable column.
`/api/v1/public/listings/search` answered 200 afterwards, and
`/api/v1/super-admin/listings` still answers 401 unauthenticated.

**Not deployed.** Commit `8d2da17` is local only. The feature does not exist for a user until it
ships, and that push is an API deployment — it needs its own approval.

## 31s. The Listings section: one shape on both staff surfaces — 2026-12-13

Asked for: the Listings menu row should open All Listings, keep exactly three rows under it — Free
Listings, Verified Listings, Listing Changes — and the Listings page itself should carry exactly
seven status tabs (All, Waiting for Review, Live, Rejected, Draft, Suspended, Listing Changes) and a
separate plan filter of exactly three (All Plans, Free, Verified), on **both** surfaces, with the
previously reported Admin Dashboard button fixed as well.

### What was wrong

Four things, and they were four different shapes of the same problem: the two surfaces had grown
their own answers to "which listings are there?".

- **The Listings row did nothing.** It was a group header and nothing else, so reaching every
  listing took two presses and the first was wasted. Under it, an "All Listings" row did what the
  header should have done.
- **Listing Changes sat under Reviews & Reports**, two groups away from the listings it is about, on
  both menus.
- **The admin Dashboard button was a dead control**, as 31o established: `/admin` is a single
  `redirect("/admin/listings")`, so it could only land on the moderation queue, and pressing it on
  that queue redirected to the page already open. 31o left it alone because removing a row is a
  product decision; the decision has now been made.
- **The two Listings pages asked the same question differently.** `/admin/listings` had two rows of
  filter tabs; `/super-admin/listings` had two `<select>` boxes inside its search form, labelled
  "Any" rather than "All", with no Listing Changes anywhere and with `archived` offered as a status.

### What was done

**The menus.** `Listings` is one row and one group at once on both surfaces: the header opens
`?status=all` and the three rows under it are Free Listings, Verified Listings and Listing Changes.
The `All Listings` child is gone, because that is what the header does; the duplicate Listing Changes
row is gone from Reviews & Reports; the admin `Dashboard` row is gone. The super-admin `Dashboard`
stays — `/super-admin/overview` is a real page — and `/admin` still redirects, so the logo and every
saved link keep working. `visibleNav` now marks a group *header* for the other surface as well as its
children, because a header is a destination now and a cross-surface one would be the 31p fault again.

**The sidebar.** A header that navigates cannot also be the control that expands: a link carries no
`aria-expanded`, and on a phone one tap doing both leaves a submenu open over the page it just left.
So the header is a link beside a chevron button (`aria-expanded`, `aria-controls`, and an
`aria-label` of its own, since it has no text), laid out by `minia-sidebar.css` — 56 lines, the only
part of the sidebar the theme has no markup for.

**Which row is marked** moved into `apps/staff-website/src/lib/staff-nav.ts`, a module with no
imports, so it can be asserted directly. The rule: of the rows whose path covers the page and whose
own filters do not contradict the address, the deepest path wins, then the row naming more of those
filters. `all` is a wildcard, because it is this application's name for the absence of a filter. That
fixed two faults beyond the ones reported — `/super-admin/listings/by-category` used to mark the
Listings header as well as its own row, and the three Moderation rows, which differ only by status,
were all marked at once on every one of them.

**The pages.** `apps/staff-website/src/lib/listing-tabs.ts` holds the seven status tabs and the three
plan tabs once, and the href rule: the other filter survives a change, the search survives, the page
number does not. Both Listings pages draw both rows from it, and so does the staged-edit screen,
which now shows the same row with Listing Changes marked and the other six pointing back at its own
surface's Listings page (`listingsPath`, new beside `moderationPath` — `/admin/listings` is the
moderation queue, `/super-admin/listings` is the directory, and both are "the Listings page"). The
super-admin page's two `<select>` boxes are gone; its search is a GET form carrying the two filters
as hidden fields, as the admin page's already was.

**Listing Changes shows staged edits and never a new submission**, which was already true in the API
and is now asserted: `/api/v1/admin/listing-changes` selects `WHERE s.staged_for_listing_id IS NOT
NULL`, and both listing lists select `IS NULL`. No endpoint, permission or query was changed.

### Two deliberate losses, stated

- **`archived` has no tab**, because the seven were specified. Archived listings are still listed and
  counted under **All**, with "Archived" on the badge, so none is hidden — but there is no longer a
  way to see *only* them on the super-admin page. Say the word and it becomes an eighth tab.
- **The staged-edit tab is not offered on `/super-admin/moderation`**, which shares the queue
  component with `/admin/listings`. That screen is the submission queue, not the surface's Listings
  page, and a tab there would send somebody to a screen whose own All tab returns them to a
  different list than the one they left.

### Verification

`npm run verify`: **exit 0** — 751 script tests, 119 web tests, two production builds, the .NET build
with 0 warnings, 1,316 unit tests and 393 integration tests, 0 failures. One existing script test
needed updating (`check-admin-listing-management`: the line it read had moved into the shared module),
which is the same kind of update 31p needed and for the same reason.

Three new test files, 24 new assertions in total: `listing-tabs.test.mts` (the seven tabs and the
three, in order, by label and by value; the five filterable statuses are exactly
`ModerationQueueQuery.AllowedStatuses`; every tab's href marks that same tab when followed),
`staff-nav.test.mts` (every case above, against the real menus), and
`scripts/check-staff-listings-nav.test.mjs` (the structure: the three rows, the missing Dashboard,
the shared modules, the API's staged/unstaged split).

**Ten mutations, each caught by the test named for it.** The Dashboard row put back; an "All
Listings" row added; Listing Changes moved back under Reviews & Reports; the chevron removed; a copy
of the active-row rule left in the component; a page number carried through a filter change; `all`
sent to the API as a status; the staged-edit queue pointed at unstaged rows; the plan tabs written
out by hand again; and the rule made to ignore the status.

**Not verified, and stated as such: nothing was looked at in a browser.** The sidebar's rendering, the
chevron's rotation and the drawer on a phone are asserted structurally and by the production build,
not by eye — Vercel Deployment Protection answers an unauthenticated fetch with a redirect to its own
sign-in, and a staff password is needed for the rest. No database row was read or written, no API
file was changed, and no API deployment is involved: `deploy-qa-api.yml` triggers on `backend/**`,
which this change does not touch.

### Deployed to QA, 2026-12-13

Commit `d687f39`, pushed to `origin checkpoint/db-target-guard-enforcement` with approval. **No API
deployment was triggered** and none was wanted: `deploy-qa-api.yml` fires on `backend/**`, the push
touched none, and `gh run list` shows no new run — the last QA API deployment is still Phase 5's.
The QA staff website rebuilt on Vercel (team `hyderabad-links`, project
`hyderabad-links-qa-01-staff-website`, build 18s, **Ready**) and holds the stable alias.

Eleven addresses probed unauthenticated on the deployed site: `/admin`, `/admin/listings` with and
without `status=all` and each plan, `/admin/listing-changes`, `/super-admin/listings` with each plan,
`/super-admin/listing-changes` and `/super-admin/moderation`. Every one answers **307** to its own
surface's sign-in — `?tab=admin` for the admin routes, `?tab=super` for the super ones — with the
whole query string preserved in `next`, so a sign-in lands on the filtered page that was asked for.
Nothing 404s, so every row the two sidebars now offer resolves on the deployed build.

That is the end of what can be checked without a staff password: the sidebar's own rendering, the
chevron, the marked row and the drawer on a phone are still asserted only by the tests and the
build. **One signed-in look at `/admin/listings` and `/super-admin/listings` is the remaining step**,
and it is worth doing before this is called finished.

## 31t. The admin surface has a dashboard — 2026-12-13

31o found the admin Dashboard button did nothing and called it correct behaviour; 31s removed the row
because there was nothing for it to open. This is the page that should have been behind it.
`/admin/overview` exists, the sidebar's first row opens it, and `/admin` — which was a single
`redirect("/admin/listings")`, the whole reason the button was dead — now forwards there, as does the
topbar logo. The queue has not moved: it is still `/admin/listings`, one press away.

### Nine figures, none of them computed here

Every count is a filter of the moderation queue, read from the `total` that
`/api/v1/admin/listings` already returns, with `pageSize=1` where only the figure is wanted. The
staged-edit figure counts the rows of `/api/v1/admin/listing-changes`. **Nothing was added to the
API**, so no endpoint, permission, query or SQL statement changed, and `deploy-qa-api.yml` did not
fire.

| Tile | Counts | Opens |
| --- | --- | --- |
| Total listings | `?status=all` | `/admin/listings?status=all` |
| Verified | `?status=all&plan=verified` | the same filter |
| Free | `?status=all&plan=free` | the same filter |
| Waiting for Review | `?status=pending_review` | the same filter |
| Listing changes waiting | `/admin/listing-changes` rows | that screen |
| Live, Rejected, Draft, Suspended | `?status=<status>` | the same filter |

A tile and the screen it opens are therefore **the same query** — the card's href is built by
`listingFilterHref`, the function the Listings page's own filter tabs use, from the same tile that
issued the count. A figure cannot drift from the list behind it, and a test asserts each pairing.

**The cost, stated:** nine reads per page load, issued in parallel. One dashboard endpoint would be
one read, and the super-admin surface has one — but `/api/v1/super-admin/overview` is gated on
`analytics.view` behind a super-admin token, and writing a second counter for this surface is the
same counting in two places that can then disagree. Reusing the queue's own totals was the
instruction and is also the safer trade.

### What else is on it

- **Submitted and waiting for review**, five rows. The card states its order, because it is not the
  obvious one: the queue is first-come-first-served (`ModerationQueueQuery.OldestFirst`), so these
  are the five that have waited **longest**, not the five that arrived last. Newest-first would need
  an `order` parameter on the endpoint — a backend change and an API deployment — which this did not
  do. Say the word if you want it the other way round.
- **Listing changes awaiting review**, five rows, each with how many fields and sections differ. An
  account without `listings.review` is told which permission it needs instead.
- **Recently added or changed**, five rows, newest change first — a submission, an approval or a
  correction all count as a change, so this is where a listing submitted a minute ago appears.
- **Quick links**, six, each gated on the permission the API checks behind it: the queue, listing
  changes, reviews, reports, area and category requests, service requests.

A failed count reads as **—** with one sentence at the top saying what went wrong, and never as a
zero: a dashboard reporting 0 listings because the API was unreachable is worse than one saying it
could not count them. Only the tiles the account can see are reported on, so an account without
`listings.review` is not shown a refusal for a tile it was never offered.

### The Super Admin dashboard is unchanged

Not one line of `/super-admin/overview`, `getOverview` or `/api/v1/super-admin/overview` was
touched, and `StatCard` — which both dashboards draw — keeps its own default width; a test asserts
that, because restyling the shared card would have changed the super-admin page without anybody
editing it. The admin page imports nothing from the super-admin client and links nowhere into that
surface.

### Verification

`npm run verify`: **exit 0** — 764 script tests, 131 web tests, two production builds (`/admin/overview`
server-rendered, `ƒ`), the .NET build with 0 warnings, 1,316 unit and 393 integration tests.

Two new test files: `admin-dashboard.test.mts` (the nine tiles and what each counts and opens, the
labels against the Listings tabs' own, the permission gating, and the grid — every group's columns
must divide its row at phone, tablet and desktop width, which is what caught three tiles laid out
two-and-one on a phone) and `scripts/check-admin-dashboard.test.mjs` (the route and its shell, the
figures' provenance, no hardcoded or zero-defaulted count, `table-responsive` on every table, the
quick links resolving to real routes, the permission codes existing in `AdminPermissions.cs`, and the
super-admin dashboard being untouched).

**Eleven mutations, each caught by the test named for it:** a hardcoded figure; a written-out card
address; an uncountable figure defaulting to zero; every tile asking the same filter; a table losing
its scroll wrapper; the Dashboard row pointed back at `/admin`; a quick link to a screen that does
not exist; a permission the API does not have; the staged-edit tile losing its gate; `StatCard`
restyled; and a tenth tile counting something nothing records.

**Not verified in a browser.** The figures, the links and the layout are asserted by tests and by the
production build; what the page looks like on a phone, and the real counts from the QA database, need
a signed-in look that a staff password is required for.

### Deployed to QA, 2026-12-13

Commit `596103e`, pushed to `origin checkpoint/db-target-guard-enforcement`. **No API deployment was
triggered**: `deploy-qa-api.yml` fires on `backend/**`, the commit's thirteen files touch none of it,
and `gh run list` still shows Phase 5's `49079390682` as the last QA API deployment — the only run
after the push is the scheduled account-deletion job. The Azure App Service was not reached.

The QA staff website rebuilt on Vercel (team `hyderabad-links`, project
`hyderabad-links-qa-01-staff-website`, deployment `…-bwtspwyr3-…`, build 19s, **Ready**), and both
production aliases — `hyderabad-links-qa-01-staff-website.vercel.app` and
`…-staff-website-hyderabad-links.vercel.app` — now resolve to it, so the dashboard is the live build.

Fourteen addresses probed unauthenticated on the live alias: `/admin`, `/admin/overview`,
`/admin/listings` at each of the six statuses a tile opens, `/admin/listings?status=all` with each
plan, `/admin/listing-changes`, `/admin/reviews`, `/admin/reports` and `/super-admin/overview`. Every
one answers **307** to its own surface's sign-in — `?tab=admin` for the admin routes, `?tab=super`
for the super-admin one — with the whole path and query preserved in `next`. So `/admin/overview`
exists on the deployed build, every tile target and every quick link resolves, and nothing 404s.

Probing the per-deployment URL directly answers **302** to `vercel.com/sso-api` instead: Vercel
Deployment Protection guards the immutable URL, not the alias. That is expected, and the reason the
checks above were run against the alias.

That is the end of what can be checked without a staff password. The nine live counts, the recently
submitted and pending-changes tables, and the page on a phone are still asserted only by the tests
and the production build. **One signed-in look at `/admin/overview` remains**, together with the
`/admin/listings` and `/super-admin/listings` look that section 31s is still waiting on.

## 31u. The owner's listing: a contact person, Open always, and a plan on every card — 2026-12-13

Seven things the owner asked for in one pass, and the defect behind the first of them. Committed as
`e770329`, pushed, **deployed to all three QA targets** (GitHub Actions run `49149285120` succeeded;
both QA Vercel projects redeployed Ready from the same push), and **`S0049` is applied to
`hyderab3_qa2_hl_db`** — `SchemaContract.MinimumSchemaVersion` is 49 now, so it had to be, and it
went on before the API did. All **43** database checks pass against it and `npm run verify` is exit
0: 784 script tests, 131 web tests, 1,316 unit tests, 393 integration tests, two production builds,
0 warnings.

### 31u-a. Uploading a video broke the page, and nothing could say why

**The report.** Adding a video to a listing landed on "This page could not be loaded", with a
digest reference and no upload error anywhere.

**The cause, and why it looked like nothing.** Every upload on this site goes through a Next.js
Server Action, and Next.js caps a Server Action body at **1 MB** unless it is configured otherwise.
Neither website configured it. So the request was refused by the framework *before* the action ran:
our code never saw it, `MediaUploader` had no result to report, and the only thing left to render
was the error boundary. A banner image is capped at 500 KB and therefore always worked; a video is
allowed 5 MiB (`MAX_VIDEO_BYTES`) and therefore never did, above a megabyte. The API, the storage
and the allowance were all innocent.

**The fix.** `experimental.serverActions.bodySizeLimit: "8mb"` in both `next.config.ts` files —
staff upload video too, through `/super-admin/listings/{id}/media`, so both had the bug. 8 MB rather
than 5: the body is multipart, so it carries boundaries, headers and the other form fields, and a
limit set exactly at the file limit refuses a file that is exactly at it. **Nothing about the real
control changed**: the API still re-checks the size and walks the container's own bytes, and the
browser-side checks in `lib/media-limits.ts` still refuse a bad file before it is sent.

**Not verified by an upload.** This was found and fixed by reading, and the deployed site was not
walked with a real MP4 — that needs a signed-in owner in a browser. Stated as such.

### 31u-b. The contact person (S0049)

Three new nullable columns on `dbo.listings` — `contact_name`, `contact_phone`, `contact_role` —
with one CHECK refusing a blank string in any of them. Asked of **every** listing on **every** plan,
typed in rather than inferred from the account, and published on the public page as one "Contact
person" fact: the name, the role beside it, and a `tel:` link to the person's own number.

**Why not `managed_by`.** S0041's column already names a person and is deliberately untouched. It is
a Verified-plan field, gated in the public SELECT, dropped on create, preserved on an unverified
save, and pinned on all four surfaces by `scripts/check-managed-by.test.mjs`. Making the contact
person that column meant either ungating what the Verified plan sells or asking a free owner for a
name nobody would ever see. The public page shows the contact block **or** the "Managed by" line,
never both, so a listing never prints two names for the same person.

The staged-copy writer copies all three on the way in and publishes all three on approval — without
that, an owner who corrected their manager's number on a live listing would have been approved and
still be publishing the old one.

**The super-admin listing form was not given these fields.** It still edits `managed_by` only. Said
plainly rather than left to be discovered.

### 31u-c. Open always, and arrows instead of a time box

**Open always** is one switch above the week. It saves 00:00–23:59 on all seven days, which
`listing_opening_hours` has understood since S0019, and it is read **before** the per-day fields in
`saveHoursAction` so a hand-made post carrying both cannot get the days. There is no
`is_always_open` column and deliberately not going to be one: a flag would have meant teaching the
open-now calculation, the staff screens, the moderation copy and the public table a second way for a
business to be open, and the first reader missed would quietly tell a visitor that a 24-hour
pharmacy is shut. What "always" means is stated once, in `lib/always-open.ts`, which the form, the
action and the public panel all import — so the panel recognises the week and prints "Open 24 hours,
every day" instead of "12am–11:59pm" seven times. 23:59 and not 00:00, because
`listing_opening_hours_not_empty` refuses an interval that opens and closes at the same moment.

**`TimeSpinner`** replaces `<input type="time">`, on instruction: hour, minute and am/pm each with
their own up and down arrows. The native control was chosen for good reasons and the complaint was
about how it behaves on a desktop browser — a 24-hour box whose spinner appears only on hover — so
the three things worth keeping were kept: every arrow is a real `<button type="button">` (not
"submit", or pressing up would have saved the week), each carries an `aria-label`, the value sits in
an `aria-live` region, and the hidden input still posts `HH:mm`. Each column wraps on its own, so
correcting the minutes can never move the hour. Minutes step by five; a listing already storing
09:05 keeps it, because the value only ever changes on a press.

### 31u-d. Four smaller things

* **A panel behind the editor's header.** The category line, the business name, the status badge,
  the completion figure and the nav were the one part of the page sitting straight on the dotted
  background while every section below sat on a card. They are on a translucent white panel now —
  70%, so the dots still show through.
* **"Upgrade listing", not "Plan and payment"**, on a listing's own nav. The sidebar keeps that
  name; two screens with one name made the dashboard look as though it had the same page twice. A
  listing that is already verified says "Manage plan" instead — telling somebody to upgrade what
  they have paid for is how they start wondering whether the payment went through.
* **Plans and payment** is one pane per listing rather than a row each, with **Recent transactions**
  underneath: the last twenty payments across every listing, read from `dbo.subscription_payments`
  joined through `business_members`. **Every status, not only `paid`** — the payment somebody comes
  looking for is usually the one that failed. No card, UPI or bank detail is involved; the table
  holds none.
* **My Listings** says *Free listing* or *Verified listing* on each card, with an "Upgrade listing"
  link on the free ones. A plan is per listing, and until now the answer to "is this the one I paid
  for?" lived on a different screen.

### 31u-e. What was not done

* **No owner walk-through in a browser.** The editor, the hours switch, the time arrows, the new
  panes and the video upload were not exercised with a signed-in owner session on the deployed site.
  Builds, types, 784 script tests, 131 web tests and 1,709 .NET tests pass, and the deployed API was
  probed on a real listing — `contactName`, `contactPhone` and `contactRole` come back on
  `/public/listings/...`, which proves the new SELECT runs against the migrated database. None of
  that is the same as pressing the buttons.
* **No payment, no email, no SMS, no upload to a real bucket.** Nothing outward was sent.
* **No Playwright.**

## 31v. The uploaded video played nowhere, and the file was never the problem — 2026-12-14

**The report.** A 3.5 MB MP4 was uploaded to the Anuraagam QA listing
(`/event-organisers/beeramguda/new-97-219347101`, listing 1536). The player appeared and stayed
black at 0:00.

### 31v-a. What was measured before anything was changed

Every layer the file passes through was checked against the live QA environment, in order. All of
them were sound:

| Layer | Measured | Verdict |
|---|---|---|
| Database record | `/public/listings/...` returns the `video` item with its URL | present |
| R2 object | `HTTP 200`, `ETag 486a7caf…` | exists |
| Integrity | downloaded 3,501,710 bytes; **MD5 equals the ETag** | byte-for-byte intact |
| `Content-Type` | `video/mp4` | correct — what `R2MediaStorage` read from the bytes |
| `Content-Length` | 3,501,710 | matches the object |
| Range | `Range: bytes=0-99` → **206**, `Content-Range: bytes 0-99/3501710`, `Accept-Ranges: bytes` | seeking works |
| URL accessibility | public `r2.dev` host, no credential | reachable |
| Container | `ftyp` (mp42/isom) → `moov` → `mdat`, boxes tile the file **exactly** | valid, and faststart: `moov` at offset 48, ahead of `mdat` |
| Codecs | **`avc1.42001F`** — H.264 **Baseline**, level 3.1, 1280×720 — and **`mp4a`** AAC stereo 44.1 kHz | the most widely supported pair there is |
| Sample tables | all 92 chunk offsets inside `mdat`; `stsz` sums to **exactly** the `mdat` payload | nothing truncated or shifted |

Two things that looked like the cause and were not. The non-standard **`beam`** box between `ftyp`
and `moov` is 24 bytes an unknown-box skip steps over, and the offsets prove nothing was displaced
by it. And the video's key is under **`listings/1537/`** while the listing is 1536 — that is S0034
working as designed: the file was uploaded to the staged copy, `NewStorageKey` names the row being
written, and approval carries the key rather than re-uploading. A key is a storage name, not a
lookup path; the object resolves. Cosmetic, not a defect.

The deciding measurement: **the same URL, opened on a page with no CSP, played.** `readyState 1`,
`duration 14.9`, `720×1280`, no error.

### 31v-b. The cause

**The Content-Security-Policy had no `media-src`.** CSP resolves a `<video>` source against
`media-src`, and `media-src` falls back to `default-src` when it is absent. `default-src` is
`'self'`, the file is on `Media:PublicBaseUrl`, so the browser **refused the load before making a
request**. Both engines said so and both were ignored, because the only record was in the visitor's
own console:

* Chromium — `MEDIA_ELEMENT_ERROR: Media load rejected by URL safety check`, and
  `Loading media from '…' violates the following Content Security Policy directive:
  "default-src 'self'". Note that 'media-src' was not explicitly set, so 'default-src' is used as a
  fallback.`
* WebKit — `Refused to load … because it appears in neither the media-src directive nor the
  default-src directive`.

In both, desktop and mobile: `readyState 0`, `networkState 3` (`NETWORK_NO_SOURCE`), `error.code 4`.
The element still rendered, with `controls` and the `bg-black` class — which is the black box, and
why it looked like a broken upload rather than a blocked one.

`img-src` already allows `https:`. **That is why every photo on the same host always worked**, and
why the video looked like the one thing that had failed to store.

This was reachable the whole time section 31u-a raised the Server Action body limit to 8 MB: that
fix let the upload through, and the upload had always been the only part anybody could see failing.
31u-e recorded that no video was exercised in a browser. This is what that was hiding.

### 31v-c. The fix

One directive in `apps/main-website/next.config.ts`:

```
"media-src 'self' https:",
```

Same host and same reasoning as the `img-src` line above it — the public base URL is configured per
environment, so `https:` is as tight as that line can honestly be. **Nothing else changed**: not the
storage provider, not a file limit, not the API's validation, not the player.

**The staff site was deliberately left alone.** It renders no `<video>`: a video is an
`<a href target="_blank">`, which is a navigation and not a media load, so `media-src` does not
apply to it. Adding the directive there would have been guessing.

### 31v-d. Regression test

`scripts/check-media-csp.test.mjs`, 5 tests, asserts the rule **structurally per app**: an app that
renders a `<video>` must name `media-src`, and it may be neither absent nor `'self'`-only. Written
this way, the staff site starts failing on the day somebody gives it a player — the day the
directive is needed. It was **proven to fail with the fix reverted**, naming both affected files;
a test that cannot fail would have been worthless here.

### 31v-e. Verification

* **Playback, measured in a real browser** — `readyState 4` (`HAVE_ENOUGH_DATA`), `duration 14.9`,
  `720×1280`, no error, no CSP block, and `currentTime` **advancing past 2 s** under the exact
  policy string parsed out of `next.config.ts`. Four contexts: **Chromium desktop and Pixel 7,
  WebKit desktop and iPhone 14.** Decoded frames, not just metadata.
* `npm run verify` **exit 0** — 789 script tests, 131 web tests, 1,341 unit tests, 393 integration
  tests, two production builds, 0 warnings, 0 errors.

### 31v-f. Stated plainly

* **No database, migration, API or storage change.** No schema version move. Nothing was uploaded,
  deleted or re-encoded; the existing object is correct and is what now plays.
* **Playwright's bundled Chromium and WebKit, not a physical phone.** WebKit is Safari's engine and
  the iPhone 14 context is an emulation of it. The directive is engine-level and both engines were
  measured, but a real handset was not.
* **The `<video>` carries no `playsInline`**, so on real iOS Safari a tap plays fullscreen rather
  than inline. That is a behaviour, not the fault reported, and was left alone.
* **Five unrelated backend changes** to the slug work were in the working tree and were **not
  committed**: this commit is the CSP directive, its test and this section. Keeping `backend/**`
  out also keeps `deploy-qa-api.yml` from firing, so the QA API was not redeployed and did not need
  to be.

## 32. The business URL slug: the cause, not just the row — 2026-12-14

### 32a. The address

| | |
|---|---|
| Before | `/event-organisers/beeramguda/new-97-219347101` |
| After | `/event-organisers/beeramguda/anuraagam` |
| Old address | **308**, one hop, through `dbo.slug_history` |
| Listing | `#1535`, "Anuraagam", `active` |

### 32b. Why it happened again

Section 22a fixed exactly this for "Rithik automotives" on 2026-12-08, with
`npm run db:reslug --apply`. That corrected **the row and not the cause**, so the next listing
created the same way arrived at the same kind of address. This section is the cause.

Pressing *Add your business* creates a real listing row before the owner has typed anything, so
that row needs a slug immediately: `dbo.listings.slug` is NOT NULL and unique directory-wide
(S0015), and there is no name yet to derive one from. `StagedListings.GetOrCreatePlaceholderAsync`
mints `CONCAT('new-', @user, '-', <seconds since 2020>)` — hence `new-97-219347101`, which is user
97 and a timestamp.

The first real save then wrote the owner's name, cleared the placeholder flag, and **never replaced
the slug**. Nothing in the owner's journey could: `ListingWriter.UpdateListing` deliberately omits
the slug, and `RenameByStaffAsync` is staff-only — both because of decision D63, which protects an
address an owner may have printed on a board. The placeholder slug was therefore the listing's
permanent public address, and no code path existed to mint the real one.

### 32c. What changed

- **`StagedListings.ClearPlaceholderAsync` mints the slug before it clears the flag.** Put inside
  that one method rather than at its three call sites (the owner's save, the owner's submit, the
  super admin's archive), each of which left the slug behind. A path that stops a row being a
  placeholder can no longer leave the address behind.
- **`ListingWriter.MintPlaceholderSlugAsync`** does the work: it finds its row by
  `is_placeholder = 1`, derives the slug with `SlugGenerator.FromName`, and disambiguates with
  `SlugGenerator.NextFree` over live *and* retired slugs.
- **No `slug_history` row, deliberately.** This is the listing's first slug, not a rename.
  `listings_placeholder_is_a_draft` (S0034) guarantees a placeholder row is a `draft`, and a draft
  is served to nobody and absent from the sitemap, so `new-97-219347101` never addressed anything
  while the row was a placeholder. Recording it would reserve a meaningless word for ever and
  advertise a redirect from an address that never existed. **D63 is untouched**: minting a first
  slug is not moving a published one.
- **Two orderings are now load-bearing and both are pinned.** The mint must run *before* the flag
  is cleared, or it matches nothing and silently does nothing; and the caller must write the
  owner's name *before* calling it, or the slug would be derived from the stored placeholder name
  and then frozen by D63.
- **`SlugGenerator.LooksGenerated`** recognises the two internal shapes (`new-…` and `staged-…`).
  It only ever *labels a report line* — the decision to rewrite is still only "does the slug equal
  `FromName` of the name" — which is why it is allowed to be approximate.
- **The `db:reslug` audit now reads every listing that is or could become public**, drafts and
  queued listings included, not just `active` ones. A slug is wrong from creation, which is while
  the listing is a draft, so an active-only report could only ever find the fault after the address
  was indexed. Placeholders and staged copies stay excluded (their generated slugs are correct
  stand-ins for rows with no public page); `archived` stays excluded as gone for good. The report
  now separates an escaped placeholder from a business renamed after creation.

### 32d. What was already right, and left alone

- **Slug generation.** `SlugGenerator.FromName("Anuraagam")` was already `anuraagam`. The generator
  was never the defect; nothing called it at the first save.
- **Routing, redirects and canonical metadata.** `UrlResolver` resolves a retired slug through
  `dbo.slug_history` and rebuilds the target from current slugs, so it is always one hop. The
  canonical tag, the sitemap entry, the social metadata and the structured data all read the API's
  own `url`, built by `PublicUrl.ForListing` over the same row — so they followed the new slug with
  no change.
- **The redirect is a 308, not a 301.** Asked for as a 301; left as a 308 on purpose. Next.js
  `permanentRedirect()` emits 308, the project chose it deliberately (section 25), and search
  engines treat 301 and 308 identically for canonicalisation — 308 additionally preserves the
  method. Changing it would reverse a documented decision for no gain.

### 32e. The audit

`npm run db:reslug`, with the widened scope, over **every** listing in `hyderab3_qa2_hl_db` that is
or could become public:

```
1 listing(s) still carry the placeholder slug they were created with:
  #1535  [active]  new-97-219347101  ->  anuraagam   (Anuraagam)
```

**One, and no others** — no second escaped placeholder, and no draft waiting to go live with one.
Applied with `--apply` against the confirmed QA catalogue; the old slug was recorded in
`dbo.slug_history` first, then `dbo.listings.slug` updated, each listing in its own transaction.
Re-running the report afterwards says *"Every listing's slug matches its business name (drafts and
queued listings included)."* `npm run db:url-map` confirms the canonical address is now
`/event-organisers/beeramguda/anuraagam`, with both legacy shapes redirecting to it.

### 32f. Tests added

| File | What it would catch |
|---|---|
| `scripts/check-placeholder-slug.test.mjs` | the first save leaving the placeholder slug in place; the mint after the flag is cleared; the name written after the mint; the mint writing slug history |
| `database/sqlserver/checks/placeholder_slug.sql` | a placeholder becoming public (the fact that lets the mint skip history); a minted slug colliding; the format constraint |
| `BusinessDirectory.UnitTests/SlugGeneratorTests.cs` | `Anuraagam` not slugging to `anuraagam`; a placeholder shape unrecognised; `new-2` mistaken for one |

`scripts/check-placeholder-slug.test.mjs` was **mutation-checked against the real source**, not only
against synthetic strings: removing the mint from `ClearPlaceholderAsync` makes it fail, and
restoring it makes it pass again.

`placeholder_slug.sql` deliberately does **not** derive a slug from a name. That is
`SlugGenerator.FromName`, and re-implementing it in T-SQL would be a second definition of the one
string the whole URL scheme is built on.

### 32g. Verification

| | |
|---|---|
| `npm run verify` | **exit 0** — 794 script tests, 131 web tests, 1,341 unit tests, 393 integration tests, two production builds, 0 warnings |
| `npm run db:check` | **all 44 passed** against `hyderab3_qa2_hl_db`, including the new `placeholder_slug.sql` (10 assertions) |
| `npm run db:reslug` | clean, over every listing that is or could become public |
| Database written | **yes** — one listing's slug and one `slug_history` row, by `db:reslug --apply`. No migration, no schema change |

**Not done:** no page was browsed on either QA website, because Vercel Deployment Protection answers
an unauthenticated fetch with a redirect to its own sign-in. No real email, SMS, enquiry or payment
was sent. No Playwright. Nothing in DEV or production was read or touched.
