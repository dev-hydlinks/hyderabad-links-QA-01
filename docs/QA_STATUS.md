# HyderabadLinks QA — Project Status

**Updated:** 2026-12-05 — the **city-first URL and SEO architecture** was implemented locally: see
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
3. **PayU test credentials** into user-secrets (`Payments:MerchantKey`, `Payments:MerchantSalt`). The
   live dashboard pair does **not** authenticate against `test.payu.in`.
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

## 14. City-first URL and SEO architecture (2026-12-05)

Implemented locally, on `checkpoint/db-target-guard-enforcement`, **uncommitted**. The scheme and
its reasoning are in `docs/seo-architecture.md`; the decisions are **D61–D77** in
`docs/decisions.md`.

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

### Run against the QA database, and what it found

Two read-only commands were run against the QA database (`hyderab3_qa2_hl_db`, on the approved QA
server; the guard printed its verdict first, and neither command writes):

| Command | Result |
|---|---|
| `npm run db:slug-collisions` | **No collisions.** No locality/category clash, no duplicate slug, no reserved word. |
| `npm run db:url-map` | not run yet — it reads `dbo.url_slugs`, which does not exist until S0038 is applied |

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

### Still not run, and why

- **`npm run db:check -- url_slugs` has not been run.** The new check is written but unexecuted, so
  it is **unverified against a real database** — it has not even been parsed by SQL Server. The
  checks insert, assert and roll back, which is write SQL, and no write SQL has been executed from
  this session.
- **`npm run db:url-map` has not been run.** It needs `dbo.url_slugs`, so it needs S0038 applied
  first.
- **S0038 is not applied.** The corrected script has not been run; the one run that was attempted
  failed and rolled back.

### Before S0038 is applied

In this order. Each needs the owner's explicit approval for that step. Steps 1 and 2 are done.

1. ~~`npm run db:slug-collisions`~~ — done, and it now checks the format rule as well. Clean.
2. ~~Resolve whatever it reports~~ — nothing to resolve in the data; the constraint was corrected
   instead.
3. `npm run db:migrate` to apply S0038, with the corrected CHECK. Additive: it creates one table
   and inserts; it drops nothing, alters no existing constraint, and contains no UPDATE of any slug
   column. The previous failure left nothing behind, so this is a first attempt, not a retry on a
   dirty database.
4. `npm run db:check -- url_slugs`, which is also the first time that file will have been parsed.
5. `npm run db:url-map`, to see the old-to-new mapping for every active row.

`SchemaContract.MinimumSchemaVersion` is now **38**, so `db-verify` will refuse the QA database
until step 3 has run. That is the intended order for a *deployment*: the declaration is what turns a
late failure into an early one.

### The deployment trap, restated

`.github/workflows/deploy-qa-api.yml` fires on any push to `checkpoint/db-target-guard-enforcement`
touching `backend/**`, with no CI in front of it. This work touches 32 backend files, so **a push
is a deployment** to `hyderabad-links-qa-api-01`. It also raises the schema contract to 38, so
deploying before S0038 is applied leaves the API refusing its own database. Nothing has been pushed.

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
