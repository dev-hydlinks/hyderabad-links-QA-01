# QA deployment guide

What is deployed today, where it lives, and what happens when you push.

- Operational procedures — applying migrations, schema verification, troubleshooting — are in
  [`deployment-runbook.md`](deployment-runbook.md).
- Completed rollouts and replaced integrations are in [`history/`](history/).

Everything below was verified by read-only inspection of the QA subscription, the QA Vercel
projects, the live endpoints and `.github/workflows`. Anything not verified says so.

---

## ⚠️ A push to the QA branch is a deployment

`deploy-qa-api.yml` triggers on **every push to `checkpoint/db-target-guard-enforcement` that
touches `backend/**`**. There is no CI gate in front of it: the four `ci-*.yml` workflows run only
on pull requests and on pushes to `main`.

Both Vercel projects have their **Production Branch set to that same branch**, so the same push also
builds and promotes both websites to production.

**One `git push` can therefore deploy three things at once**, untested, with no approval step:

| | |
|---|---|
| `hyderabad-links-qa-api-01` | Azure App Service, Production slot |
| `hyderabad-links-qa-01-main-website` | Vercel, **production** |
| `hyderabad-links-qa-01-staff-website` | Vercel, **production** |

A commit is cheap. A push is not. Treat pushing as a deployment action, and run `npm run verify`
first, because nothing else will.

---

## A. Current QA architecture

```
browser
   |
   |-- hyderabad-links-qa-01-main-website   (Vercel)  public site, /my, /account
   |-- hyderabad-links-qa-01-staff-website  (Vercel)  /login, /admin, /super-admin
                      |
                      |  server-to-server, never from the browser
                      v
          hyderabad-links-qa-api-01   (Azure App Service, Central India)
                      |
          +-----------+------------------------+
          |                                    |
          v                                    v
   SQL Server                      VNet -> NAT -> static public IP
   198.38.93.235,1433                        |
   hyderab3_qa2_hl_db                        v
                                      HYONWEB SMS gateway
```

**Verified state**

| Component | What it is |
|---|---|
| QA main website | Vercel project `hyderabad-links-qa-01-main-website`, root dir `apps/main-website` |
| QA staff website | Vercel project `hyderabad-links-qa-01-staff-website`, root dir `apps/staff-website` |
| QA API | Azure App Service `hyderabad-links-qa-api-01`, Central India, **Running**, HTTPS Only |
| QA database | **SQL Server on shared hosting** at `198.38.93.235,1433`, catalogue `hyderab3_qa2_hl_db` |
| SMS provider | **HYONWEB** (`Sms__Provider` is set on the API) |
| Outbound SMS path | App Service → VNet subnet → NAT gateway → static public IP |

**Planned, not built.** These appear in older plans and are *not* the QA setup:

- **Azure SQL Database** (decision D41) is the intended production database. QA does not use it. The
  collation and full-text requirements below apply when that move happens, not today.
- **Key Vault references** for secrets. QA holds its secrets directly in App Service settings.
- Four separate App Services (one per website). The websites are on Vercel, and admin and
  super-admin are one app, not two.

When Azure SQL is created, two things are fixed at creation and cannot be changed afterwards:
collation must be `SQL_Latin1_General_CP1_CI_AS` (every query assumes case-insensitive), and the
tier must support full-text search (`S0008` needs it; semantic search is not used).

---

## B. QA Azure resources

Resource group **`hyderabad-links-qa-rg`**, subscription `1aac81fb-…`, all in `centralindia`:

| Resource | Type | Role |
|---|---|---|
| `hyderabad-links-qa-api-01` | App Service | The API |
| `ASP-hyderabadlinksqarg-9531` | App Service Plan | Compute for the above |
| `hyderabad-links-qa-vnet` | Virtual network | Holds subnet `appservice-integration`, which the API is integrated into |
| `hyderabad-links-qa-nat` | NAT gateway | Attached to that subnet; gives it one fixed outbound address |
| `hyderabad-links-qa-sms-ip` | Public IP | That address — what the SMS gateway allow-lists |

Those last three exist for one reason: **HYONWEB needs outbound SMS traffic to come from a known
address.** An App Service without VNet integration has no stable egress IP, so the gateway could not
allow-list it. The chain is what makes the IP stable.

The address itself is deliberately not written down here, because this repository is **public**. Read
it from Azure when the gateway needs it:

```powershell
azqa network public-ip show -g hyderabad-links-qa-rg -n hyderabad-links-qa-sms-ip --query ipAddress -o tsv
```

Use the `azqa` helper, never plain `az`, so the QA subscription is the one that answers.

---

## C. Deployment workflow

Six workflows exist. Only one deploys QA.

| Workflow | Trigger | What it does |
|---|---|---|
| **`deploy-qa-api.yml`** | push to `checkpoint/db-target-guard-enforcement` touching `backend/**` or itself; or manual | **Deploys the QA API.** The only QA deployment workflow |
| `main_hyderabad-links-api.yml` | push to `main` touching `backend/**` or `database/sqlserver/**`; or manual | Production API: build → optional migrate → deploy. **Not used by QA** |
| `ci-api.yml` | pull request; push to `main` | Build and test. Deploys nothing |
| `ci-database.yml` | pull request; push to `main` | Migration guard and script tests |
| `ci-main-website.yml` | pull request; push to `main` | Typecheck and build |
| `ci-staff-website.yml` | pull request; push to `main` | Typecheck and build |

### What `deploy-qa-api.yml` does

Two jobs, `build` then `deploy`:

1. `actions/checkout@v4`, `actions/setup-dotnet@v4` with `dotnet-version: "10.x"`
2. `dotnet restore` → `dotnet build --configuration Release` → `dotnet publish` to `./publish`
3. Upload that as artifact `qa-api-package`
4. `deploy` downloads it and runs `azure/webapps-deploy@v3` against app `hyderabad-links-qa-api-01`,
   slot `Production`, authenticating with the `AZURE_WEBAPP_PUBLISH_PROFILE_QA` secret

Concurrency group `deploy-hyderabad-links-qa-api` with `cancel-in-progress: false`, so two pushes
queue rather than race.

**It runs no tests.** `dotnet build` failing is the only thing that stops it.

**Success and failure.** The workflow is green when the publish and the App Service deployment both
return success. That means *the code shipped* — not that it works. Check the API itself afterwards
(section F), and expect `[Previous Container]` lines in the logs for a minute or so while the
container swaps; a probe during that window can answer for the old build.

**Migrations are not part of it.** There is no migrate step in `deploy-qa-api.yml` at all. QA
migrations are applied **by hand** — see the runbook. Note also that both pending migrations were
marked `approved-destructive`, and the production workflow's migrate job refuses those by design, so
no automation would have applied them either.

### Where the website functions run

Both projects pin `"regions": ["bom1"]` in their own `vercel.json`. That is not a preference, it is
the difference between a fast page and a slow one.

Vercel was placing the functions in **`iad1` (Washington DC)** — visible in the `x-vercel-id`
response header, whose middle field is the function region, and in the runtime logs, which also
showed `sfo1`. It was never pinned, so it followed the account default. The API is in Azure
**Central India**, so every server-to-server call this app makes — and the browser never calls the
API directly, so that is all of them — crossed the planet and came back.

The edge region (the first field of `x-vercel-id`) was already `bom1`; that only decides where the
request lands, not where the server component runs.

`bom1` is Mumbai, about 150km from Azure's Central India region. To check the current placement:

```powershell
curl -s -D- -o /dev/null https://hyderabad-links-qa-01-main-website.vercel.app/login | findstr /i x-vercel-id
# x-vercel-id: bom1::bom1::...
#              edge  function
```

Both fields should read `bom1`. If the second one drifts back to `iad1` or `sfo1`, the `vercel.json`
is not being read — check that each project's Root Directory still points at its own app folder,
because that is where Vercel looks for it.

### How the websites deploy

Through Vercel's own GitHub integration, not through any workflow in this repository. Each project
is linked to `dev-hydlinks/hyderabad-links-QA-01` with **Production Branch =
`checkpoint/db-target-guard-enforcement`**. A push to that branch builds both projects and promotes
them to production.

`vercel redeploy <url>` rebuilds an existing deployment without a push, which is the way to pick up
an environment-variable change.

---

## D. QA configuration

**Names only. No value, secret or connection string belongs in this file or any other file here.**

### API — Azure App Service settings

These 20 names are set on `hyderabad-links-qa-api-01` today. Double underscore is .NET's separator
for a nested key: `Sms__Provider` is `Sms:Provider`.

| Setting | Kind | Notes |
|---|---|---|
| `ConnectionStrings__Default` | **secret**, required | The QA database |
| `Auth__JwtSigningKey` | **secret**, required | Token signing |
| `Auth__OtpEncryptionKey` | **secret**, required | OTP at rest |
| `Auth__OtpHmacKey` | **secret**, required | OTP lookup |
| `Auth__TotpEncryptionKey` | **secret**, required | Staff MFA secrets |
| `Sms__Provider` | required | `console` prints the code and sends nothing; `hyonweb` sends real messages |
| `Hyonweb__Username` | required for sending | Account username |
| `Hyonweb__ApiKey` | **secret**, required for sending | |
| `Hyonweb__SenderId` | required for sending | The DLT-registered header |
| `Hyonweb__TemplateId` | required for sending | The DLT template id |
| `Hyonweb__MessageTemplate` | optional | Must match the approved template exactly; unset falls back to `HyonwebSmsSender.DefaultMessageTemplate` |
| `Payments__Provider` | required for payments | `cashfree` |
| `Payments__Environment` | required for payments | `sandbox` in QA. Only the exact word `production` selects the live Cashfree host; anything else uses the sandbox host |
| `Payments__ClientId` | **secret** | Cashfree app client id |
| `Payments__ClientSecret` | **secret** | Cashfree app client secret. Also the key the webhook signature is verified with |
| `Payments__ApiVersion` | optional | Cashfree `x-api-version`; defaults to `2025-01-01` |
| `Payments__CallbackBaseUrl` | required for payments | This API's own public base URL. Cashfree's `notify_url` and the browser `return_url` are built under it |
| `Payments__ReturnBaseUrl` | required for payments | The website the browser comes back to |
| `OpenApi__Enabled` | optional | Serves `/openapi/v1.json`; on in Development by default |
| `WEBSITE_RUN_FROM_PACKAGE` | platform | Set by the deployment |
| `WEBSITE_HTTPLOGGING_RETENTION_DAYS` | platform | |

**Not set, deliberately:**

- `Media__*` — media storage is unconfigured, so uploads answer **503** and no row is written for a
  file that was never stored. That is the correct QA state.
- `Payments__LiveModeApproved` — without it, `Payments__Environment=production` is refused
  outright. Never set it in QA. QA stays on the Cashfree **sandbox**, with sandbox credentials.
- `Hosting:TrustForwardedHeaders` — **not needed.** It defaults to true outside Development
  (`ClientIpForwarding.ShouldTrust`), so the API already reads the caller's real address and the
  per-IP OTP, enquiry and report limits work. Older notes said to set
  `ASPNETCORE_FORWARDEDHEADERS_ENABLED=true`; that is optional, and the code handles either route.

### Websites — Vercel environment variables

| Project | Variable | Scope today | Kind |
|---|---|---|---|
| main-website | `API_BASE_URL` | Production, Preview, Development | required |
| main-website | `REVALIDATE_TOKEN` | Production | **secret**, required |
| staff-website | `API_BASE_URL` | Production | required |
| staff-website | `MAIN_SITE_URL` | Production | required |
| staff-website | `REVALIDATE_TOKEN` | Production | **secret**, required |

`REVALIDATE_TOKEN` must be the **same value** on both projects and match the API side, or the staff
site's save-then-refresh call is rejected and public pages go stale until their timer expires.

**`APP_ENV` is not set on either project, and only the staff site reads it.** It is consumed at
`AdminChrome.tsx` and `SuperAdminChrome.tsx`, both `process.env.APP_ENV ?? "LOCAL"`, and shown as the
environment badge next to "Admin" / "Super Admin". Unset, the deployed staff site therefore labels
itself **LOCAL**. Setting `APP_ENV=QA` on the staff project's Production scope fixes the badge.

The main website does **not** read `APP_ENV` any more. It previously used it to decide whether to
show a local-development SMS notice on the login page; that notice has been removed, so the login
screen no longer depends on this variable at all.

### Media storage, when it is configured

Unconfigured is correct for QA. When photos are needed, `Media:Provider` chooses the service and the
files are public listing photos served straight to the browser, not through the API (decision D33).

**Cloudflare R2** (`Media__Provider=r2`): `Media__R2AccountId`, `Media__R2AccessKeyId` and
`Media__R2SecretAccessKey` (the last two **secret**), `Media__BucketName` (default `listing-media`)
and `Media__PublicBaseUrl`, which is **required** here. Four things are done once in the Cloudflare
dashboard, and the API deliberately does none of them:

1. **Create the bucket.** R2 gives a new bucket no public hostname, so one created automatically
   would accept uploads and serve nothing — and a typo in the name would quietly make a second one.
2. **Give it a public address** — a custom domain, or its `r2.dev` development subdomain. That
   address is `Media__PublicBaseUrl`, and it cannot be derived from the account id, which is why it
   is a setting rather than a default.
3. **Create an R2 API token** with **Object Read & Write** on that bucket — not account-wide, not
   Admin. Its S3 credentials are the access key id and secret above.
4. **Set the bucket's CORS policy** only if a browser will ever upload directly. Today it will not:
   every upload goes through the API, server to server.

The API checks all of this on boot by listing one object, and logs what is wrong if it cannot.

**Azure Blob Storage** (`Media__Provider=azure`) remains supported: one storage account per
environment with a container (default `listing-media`). The API creates the container on startup but
can only make it public-read if the account has "Allow Blob public access" enabled. Settings:
`Media__BlobConnectionString` (**secret**), `Media__ContainerName`, and optionally
`Media__PublicBaseUrl` when a CDN or custom domain fronts it.

---

## E. SMS — HYONWEB

HYONWEB replaced MSG91. Nothing in the code refers to MSG91 any more; the old integration notes are
in [`history/msg91-integration.md`](history/msg91-integration.md).

- **Adapter:** `backend/BusinessDirectory.Api/Auth/HyonwebSmsSender.cs`
- **Provider switch:** `Sms:Provider` — `console` (prints to the API console, sends nothing) or
  `hyonweb` (real messages, real money)
- **Settings:** `Hyonweb:Username`, `Hyonweb:ApiKey`, `Hyonweb:SenderId`, `Hyonweb:TemplateId`,
  `Hyonweb:MessageTemplate`
- **Egress:** through the NAT gateway's static IP, so the gateway can allow-list QA

### Three ways this fails silently, and what they look like

1. **The message text must match the DLT-approved template exactly** — down to a word or a full
   stop. The operator compares them and drops anything that differs **while the gateway still
   answers HTTP 200 with a campaign id**. Unset, `Hyonweb:MessageTemplate` falls back to
   `HyonwebSmsSender.DefaultMessageTemplate`, which is the approved wording. Three things in it are
   deliberate and must not be tidied: the newline before the sender name, the apostrophe in
   "don't", and the URL.
2. **A wrong or missing `SenderId`** is accepted by the gateway and dropped by the operator. The
   startup warning names whichever of the four credentials is missing.
3. **Success is a campaign id**, not the absence of the word "Error". The adapter requires `campid`
   in the response, because a false success leaves somebody waiting for a code that never comes.

A send that fails answers **503** and deletes the challenge, so an outage does not burn the caller's
allowance on codes that never arrived.

### Testing delivery

> **Do not run this without explicit authorization.** It sends a **real SMS** to a real phone
> through a paid gateway. It never prints the code, and it stores no challenge — it tests delivery,
> not sign-in.

```powershell
dotnet run --project backend/BusinessDirectory.Api -- sms-test --phone +91XXXXXXXXXX
```

Delivery has never been proven on this project. Proving it needs the four credentials, confirmation
that the template text matches the portal character for character, and one approved run — which is
also the only way to settle whether the gateway wants `91XXXXXXXXXX` or a bare 10-digit number,
since `smslogin.co` publishes no documentation for `v3/api.php`.

---

## F. Health checks

The API and the websites answer on different paths. Verified by request:

| Target | Path | Verified |
|---|---|---|
| API | `/health/live` | **200** — process is up |
| API | `/health/ready` | **200** — dependencies answer |
| API | `/health` | **404** — not a path on the API |
| main website | `/health` | **200** |
| staff website | `/health` | **200** |

Use `/health/live` as the App Service health-check path. `/health` on the API is the wrong one and
would mark a healthy app unhealthy.

A quick post-deployment check, which touches nothing:

```powershell
curl -s -o /dev/null -w "%{http_code}`n" https://<api-host>/health/ready
curl -s -o /dev/null -w "%{http_code}`n" https://hyderabad-links-qa-01-main-website.vercel.app/health
```

---

## Applying a migration by hand

Moved, not removed: the procedure is
[`deployment-runbook.md` → Applying a migration by hand](deployment-runbook.md#applying-a-migration-by-hand),
together with schema verification and the rollback notes.

This heading is kept here because `.github/workflows/main_hyderabad-links-api.yml` points at it by
name — twice in comments and twice in output the migrate job prints when it declines a destructive
migration. An operator sent here by that message finds the pointer rather than a dead end.

---

## G. Before the next push

1. `npm run verify` — nothing in CI will run it for this branch.
2. Check `git status` and make sure `global.json` is **not** staged. Its working copy carries a
   machine-specific SDK path, and this repository is public.
3. If the change touches `backend/**`, know that the push deploys the API.
4. If it needs a schema change, apply the migration **first** — see the runbook.
5. Say out loud which of the three deployables this push will deploy. If that list is a surprise,
   stop.

No paid resource is created without an itemised cost estimate and explicit approval.
