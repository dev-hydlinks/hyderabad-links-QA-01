# HyderabadLinks QA — Project Status

**Updated:** 2026-12-01 — section 5 re-measured and corrected (migration state, connection state),
section 12 item 1 closed. Commissioned 2026-11-30. Branch
`checkpoint/db-target-guard-enforcement`.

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
| **Connected?** | **Yes, read-only, 2026-12-01.** `npm run db:migrate -- --what-if` reads the DbUp journal — one `SELECT` per engine, and the only database access it makes. Nothing else in this repository has opened a connection, and the guard itself still connects to nothing |
| **Migration state** | **Verified, 2026-12-01.** `npm run db:migrate -- --what-if` answered **`No migrations pending.`** Both `S0035__payu_provider_default.sql` and `S0036__page_meta_multiple_configs.sql` are **applied**, so the QA database is at **S0036** |

**Every migration in the repository is applied on QA, S0001 through S0036.** This is worth stating
because `docs/PROJECT_STATUS.md` says S0030–S0034 "have not been run anywhere" — that statement is
about the *original* environment and is not true of this database. The consequence that matters:
`SchemaContract.MinimumSchemaVersion` is **36** (raised from 34 by the multiple-SEO-configuration
work in `3dbc55c`) and it is satisfied, so the API's own `db-verify` would pass here and the deployed
API cannot be running ahead of its schema.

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
| **Azure CLI QA login** | `az account show` reports *not logged in*. No Azure inventory was possible: subscription, resource groups, and whether `hyderabad-links-qa-api-01` exists are all **unknown** | — |
| **GitHub CLI QA login** | `gh auth status` reports *not logged in*. Could not check (existence only) whether the secret `AZURE_WEBAPP_PUBLISH_PROFILE_QA` is set | — |
| HYONWEB SMS credentials | Only if a real SMS test is ever approved. Console provider covers all local work | `Hyonweb:Username`, `Hyonweb:ApiKey`, `Hyonweb:SenderId`, `Hyonweb:TemplateId`, `Hyonweb:MessageTemplate` (optional) |
| Email provider | Only if real email is ever needed | `Email:Provider=resend`, `Email:ApiKey`, `Email:FromAddress` on a DNS-verified domain |
| **PayU merchant key** | Only if payments are to be exercised. The adapter refuses to run without it | `Payments:MerchantKey` |
| **PayU merchant salt** | As above. **A secret** — user-secrets or an App Service setting, never a file | `Payments:MerchantSalt` |
| **PayU test credentials** | The live dashboard's key and salt do **not** work against `test.payu.in`. A test pair is a separate thing to obtain from PayU, and it is what QA needs: without one, the only way to exercise a real payment is to take real money | `Payments:Environment=test` |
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
- **Email.** `Notifications/EmailSender.cs` + `ResendEmailSender.cs`. `console` prints the whole
  message to the API console; anything unconfigured throws
  `"No email provider is configured (Email:Provider)."` and the attempt is recorded as a `failed`
  notification rather than reported as sent. A `resend` provider with no key is caught at startup
  with a warning. A Resend adapter **does** exist here — `PROJECT_STATUS.md` says no adapter was
  written, and is stale on that too.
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

- **Azure CLI and GitHub CLI logins.** Both unauthenticated. The commissioning run did not run
  `az login` or `gh auth login`: choosing which identity to authenticate as is the user's.
- **Any database connection, migration, seed, query or export.** Not attempted.
- **Any deployment.** Not attempted. **`.github/workflows/deploy-qa-api.yml` deploys to
  `hyderabad-links-qa-api-01` on every push to `checkpoint/db-target-guard-enforcement` touching
  `backend/**` — on this branch a push is a deployment, and the four `ci-*.yml` workflows only run
  on `main`, so nothing tests it first.**
- **Any real SMS, email or payment.** Not attempted.

## 11. Deployment readiness

Connectivity audited 2026-11-30, read-only.

| Piece | State |
|---|---|
| QA API workflow | **exists and has run successfully twice** — `deploy-qa-api.yml`, target `hyderabad-links-qa-api-01`, triggered by pushes to `checkpoint/db-target-guard-enforcement` |
| `AZURE_WEBAPP_PUBLISH_PROFILE_QA` | **present**, created 2026-11-24T23:23Z — five minutes before the first deployment, which is what made it work |
| GitHub CLI | **connected** as `dev-hydlinks`, scopes `gist, read:org, repo, workflow`; `dev-hydlinks/hyderabad-links-QA-01` readable |
| Remote branches | **one**: `checkpoint/db-target-guard-enforcement`. There is no `main` on the QA remote, so the four `ci-*.yml` workflows (which trigger on `main`) have never run here — the deploy workflow is the only CI this repository has |
| Azure QA | **connected** via `azqa`: subscription `1aac81fb-…`, `hyderabad-links-qa-api-01` Running on `DOTNETCORE|10.0` in `hyderabad-links-qa-rg` |
| QA Vercel projects | **verified 2026-11-30** via the Vercel CLI as `devhydlinks-7658`, team `hyderabad-links` (Pro). Both exist, both linked to `dev-hydlinks/hyderabad-links-QA-01`, both with the correct root directory and production branch, both **READY**. See the configuration gap below |
| App Service `Payments__*` | **absent.** The deployed API cannot take a payment |

### The QA websites, and the one thing that is actually broken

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


**`hyderabad-links-qa-01-staff-website` has no environment variables, and that breaks staff sign-in
on the deployed site.** `API_BASE_URL` falls back to `http://localhost:5080` in
`apps/staff-website/src/lib/admin-api.ts`, `super-admin-api.ts` and `proxy.ts` — and that fallback is
evaluated **on Vercel's server**, where nothing listens on 5080. The `/login` page renders because it
needs no API; the moment credentials are submitted, every call fails. The main website works because
its `API_BASE_URL` *is* set, which is why one site looks fine and the other does not.

Also missing, in order of how much they matter:

- **`APP_ENV`** on both. The code reads `process.env.APP_ENV ?? "LOCAL"`, so a deployed QA site
  reports itself as `LOCAL` — the main site shows the sign-in page's development hint, and the staff
  chrome displays the wrong environment badge.
- **`SITE_URL`** on main-website. Not urgent: `format.ts` falls back to Vercel's own
  `VERCEL_PROJECT_PRODUCTION_URL`, so canonicals resolve to the `.vercel.app` host rather than to
  localhost — the failure that bit this project before cannot recur here. Setting it is still the
  honest thing once QA has a chosen origin.
- **`MAIN_SITE_URL` + `REVALIDATE_TOKEN`** (the same token on both projects). Without them an
  approved listing refreshes on the public site within 60 seconds instead of immediately. Optional.

**One mismatch worth a decision, not a fix:** both projects build on **Node 26.x**, while the
repository pins `engines.node` to `24.x` and the CI workflows use Node 24 — and `README.md` states
the Vercel projects build on 24.x. Builds are succeeding, so this is drift rather than breakage, but
the repository and the deployment currently disagree about the runtime.


### What is actually running on the QA API, and why it matters

The active deployment is **not** the PayU work. Timeline from the Azure deployment history and the
GitHub Actions runs together:

| When | How | What |
|---|---|---|
| 2026-11-24 23:28Z | GitHub Actions | first deploy |
| 2026-11-25 18:28Z | GitHub Actions | commit *"Replace MSG91 SMS provider with HYONWEB"* |
| 2026-11-25 19:52Z | **by hand** (not Actions) | the deployment currently serving traffic |

Two consequences worth keeping straight:

1. **The deployed API has no PayU in it.** Every PayU change is local and uncommitted, by instruction.
   The remote repository's README still describes Razorpay and MSG91 for the same reason — that is
   expected, not a mistake.
2. **The newest deployment was pushed by hand**, so what is running does not necessarily correspond
   to any commit on the remote. The first thing a future deployment does is replace it, which is
   fine; it just means the running build is not a reliable record of anything.

## 12. Exact remaining tasks

**Awaiting the owner's approval (each is a write, or costs money):**

1. ~~**Apply `S0035`**~~ — **done.** Verified applied on 2026-12-01, along with `S0036`; nothing is
   pending (section 5). A `npm run db:migrate` would now apply no migration and only re-run the four
   idempotent reference seeds, so it is a write with nothing to gain and is **not** a next step.
2. **Run `npm run db:check`** afterwards — 24 transactional checks that insert, assert and roll back.
   `subscription_smoke` now names the provider explicitly, so it passes either side of S0035;
   `payu_payment_verify` reads a real payment and will report none until one exists.
3. **PayU test credentials** into user-secrets (`Payments:MerchantKey`, `Payments:MerchantSalt`). The
   live dashboard pair does **not** authenticate against `test.payu.in`.
4. **`create-admin`** to make the first QA super admin — still the only way to make the first one.

**Then, in order:**

5. Start the API and both websites; walk all four sign-ins. None has been run end to end since
   2026-11-10, and none has ever run against this database.
6. Exercise a PayU test payment from the owner dashboard. The browser-return half is testable
   locally; PayU's server-to-server callback cannot reach `localhost` and needs the deployed API.
7. Set `Payments__*` on `hyderabad-links-qa-api-01` (it currently has none) and register
   `POST <api-host>/api/v1/webhooks/payu` in PayU's dashboard.
8. Identify or create the QA website deployment, so `Payments:ReturnBaseUrl` points somewhere real.
9. `gh auth login` as `dev-hydlinks`, to confirm `AZURE_WEBAPP_PUBLISH_PROFILE_QA` exists.
10. Define the QA objective and acceptance criteria (section 4) — still open, and it decides how much
    of the above is actually wanted.

## 13. Instructions for Status and Next Steps

- `CLAUDE.md` is the mandatory rules file.
- `docs/PROJECT_STATUS.md` provides shared project architecture and historical context. **It is
  stale on SMS (says MSG91; the code is HYONWEB), on email (says no adapter; one exists), and its
  "next step" section describes the original environment, not QA.** Treat its migration table as
  evidence about the *original* production database and about nothing in QA.
- This file (`docs/QA_STATUS.md`) governs QA-specific status, blockers, scope, and next steps.
- Never blindly follow DEV, production, or original-environment next-step instructions from
  `PROJECT_STATUS.md`.
- When instructions conflict or the target environment is unclear, stop and ask the user.
- Do not make assumptions about the QA database or infrastructure.
