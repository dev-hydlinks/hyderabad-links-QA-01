# Deployment plan (nothing is provisioned yet)

- Four independent Azure App Services: main, admin, super-admin, API. They may share one App Service *plan* (the paid compute)
  at first to save cost; each still deploys independently.
- Separate staging and production resource groups and databases.
- **Azure SQL Database** (decision D41). Two things are decided when the database is created and
  cannot be changed afterwards, so they have to be right first time:
  - **Collation** must be case-insensitive — `SQL_Latin1_General_CP1_CI_AS`, which is what the local
    container uses. Every query assumes it, with explicit `COLLATE` clauses where a check needs case
    or binary comparison.
  - **Full-text search** must be available on the chosen tier. It is supported on Azure SQL Database;
    semantic search is not, and is not used.
  The API's `ConnectionStrings__Default` is a Key Vault reference and keeps `Encrypt=True`. It must
  **not** carry `TrustServerCertificate=True`, which exists locally only for the container's
  self-signed certificate. Migrations run as a gated deployment step
  (`dotnet run --project backend/BusinessDirectory.Api -- migrate`), never from the running API, and
  the runner never creates the database. Nothing here has yet been pointed at a real Azure SQL
  database: that is untested.
- GitHub Actions: one CI workflow per deployable with path filters, and one deploy workflow for the
  API (`.github/workflows/main_hyderabad-links-api.yml`): build and publish, then **migrate**, then
  deploy to App Service over OIDC with no stored password. The three websites are built by Vercel
  from the same repository and have no workflow here.

  **The migrate job is written and switched off**, so today the API still ships without its
  migrations being applied. Three things switch it on, and all three are deliberate:
    1. A GitHub **environment** named `production-database`. Add required reviewers to it — that is
       what makes this the gated step, and the approval prompt is where someone reads the list of
       pending migrations the job prints before it applies anything.
    2. The secret `DATABASE_CONNECTION_STRING` **on that environment**. It needs rights to create
       and alter this project's objects, which the API's own login neither needs nor should have.
    3. The repository variable `RUN_MIGRATIONS` set to `true`.

  Schema first, code second: the migrations are forward-only and additive, so the running (old)
  code is unaffected by a schema ahead of it, while new code against an old schema is not. A failed
  migration stops the deployment. `migrate --what-if` lists what would be applied and changes
  nothing, which is also the safe way to check this by hand.

  **That rule holds only while a migration is additive, and `S0029` is not.** It changes
  `listing_entitlements.link_limit` from a number to NULL, and the API build before it reads that
  column with `GetInt32`, which throws on a NULL — so applying `S0029` under the old API breaks the
  owner's links screen. See "Deploying S0029" below for the one case where the order is reversed.

  **Untested.** The database is on shared hosting rather than Azure SQL and may only accept
  allow-listed addresses, which a GitHub-hosted runner does not have. If that is how it is
  configured, this needs a self-hosted runner or an allow-list entry, and "Applying a migration by
  hand" below stays the fallback — not `npm run db:migrate`, which the database target guard
  refuses for any production server.
- App Service settings: HTTPS Only on; `ASPNETCORE_FORWARDEDHEADERS_ENABLED=true` on the API; Key Vault references for secrets;
  health check path `/health/live` (API) and `/health` (websites); `APP_ENV` = STAGING or PRODUCTION on each website.
- **Storage for listing media** (needed the moment photos go live). `Media__Provider` picks the service; with nothing
  configured the API refuses uploads with 503 and never records a row for a file it did not store. Either way the files are
  public listing photos, served straight to the browser rather than through the API (decision D33).

  **Cloudflare R2** (`Media__Provider=r2`). Settings on the API: `Media__R2AccountId`, `Media__R2AccessKeyId` and
  `Media__R2SecretAccessKey` (the last two are secrets, so Key Vault references), `Media__BucketName` (default
  `listing-media`) and `Media__PublicBaseUrl`, which is **required** here. Four things are done once in the Cloudflare
  dashboard, and the API deliberately does none of them:
    1. Create the bucket. R2 gives a new bucket no public hostname, so one created automatically would accept uploads and
       serve nothing — and a typo in the name would quietly make a second bucket.
    2. Give it a public address: either a custom domain (`media.hyderabadlinks.com`, the right answer for production) or
       its `r2.dev` development subdomain. That address is `Media__PublicBaseUrl`, and it cannot be derived from the
       account id, which is why it is a setting rather than a default.
    3. Create an R2 API token with **Object Read & Write** on that bucket — not account-wide, and not Admin. Its S3
       credentials are the access key id and secret above.
    4. Set the bucket's CORS policy only if a browser will ever upload directly. Today it will not: every upload goes
       through the API, server to server.

  The API checks all of this on boot by listing one object, and logs what is wrong if it cannot.

  **Azure Blob Storage** (`Media__Provider=azure`, or just a connection string and no provider line) remains supported. One
  Storage Account per environment with a blob container (default name `listing-media`). The API creates the container on
  startup, but can only make it public-read if the account has **"Allow Blob public access" enabled**. Settings:
  `Media__BlobConnectionString` (a secret, so a Key Vault reference), `Media__ContainerName`, and optionally
  `Media__PublicBaseUrl` when a CDN or custom domain fronts it.
- **Owner sign-in by SMS (MSG91)** — `MSG91__AuthKey` and `MSG91__TemplateId` on the API, both
  secrets, so Key Vault references. **Nothing else about the site needs them, and nobody can sign in
  without them:** OTP is the only owner login, so an unset or wrong key means every attempt fails.
  The API writes a startup warning rather than refusing to start, because search, categories and
  every listing page work without SMS.
  - **Verify them in one step, before trusting them:**
    ```powershell
    dotnet run --project backend/BusinessDirectory.Api -- sms-test --phone +91XXXXXXXXXX
    ```
    It sends one real code through the same sender the API uses and prints what MSG91 said,
    including MSG91's own refusal when there is one. It costs money, it never prints the code, and it
    stores no challenge — it tests delivery, not sign-in.
  - **Accepted is not delivered.** The sender passes the code as the `otp` query parameter *and* as
    `Param2`. If the DLT-approved template names its variable something else, MSG91 answers
    `{"type":"success"}` and the SMS arrives with an empty code in it. That is the one failure the
    API cannot detect, so the first real send has to be read on a real phone.
  - A send that fails answers **503** and **deletes the challenge**, so a provider outage does not
    burn the caller's five-codes-an-hour allowance on codes that never arrived.
- **Payments for the Verified plan** (needed the moment the ₹399 plan goes on sale). Settings on the
  API: `Payments__Provider=payu`, `Payments__MerchantKey`, `Payments__MerchantSalt`,
  `Payments__CallbackBaseUrl` and `Payments__ReturnBaseUrl` — the last two are secrets, so Key Vault references. `Payments__PlanSlug`
  and `Payments__PeriodMonths` default to `verified` and `12`; the price itself is read from the
  `plans` table on every request and is never configuration.
  - With no provider set the subscription endpoints answer **503** and write nothing. A key id
    without its secret counts as unconfigured, deliberately: a checkout that opens and cannot then
    be verified ends with a customer charged and no subscription.
  - The **server-to-server callback** must be registered in PayU's dashboard against
    `POST https://<api-host>/api/v1/webhooks/payu`. It needs no separate secret: PayU hashes it
    with the same merchant salt. Without it, a customer who closes the tab mid-payment
    is charged and their listing stays Free — the browser's return trip is not a reliable messenger.
  - Use PayU's **test credentials** with `Payments__Environment=test` in staging. Staging and
    production must not share one PayU account: a callback from either would reach whichever
    endpoint is registered, and the
    other environment's database has no record of that order.
  - **The live environment is refused until it is approved.** PayU does not mark its credentials as
    test or live, so the environment is an explicit setting and ignored unless `Payments__LiveModeApproved=true` is
    also set; until then payments answer 503 exactly as if nothing were configured, and the API says
    so on boot. The flag is permission, not a mode switch: with it on, a test key is still a test
    key, so switching back to test mode needs no second change. Set it on the day live payments are
    approved — the cost of forgetting is a lost sale, and the cost of not having it is real money
    taken through a flow nobody signed off.
  - Nothing in this repository has taken a real payment. The first one to go through should be
    checked against `subscriptions` and `subscription_payments` before the plan is advertised.
- No paid resource is created without an itemised cost estimate and explicit approval.

## Applying a migration by hand

The `migrate` job above is the normal route. Two cases still need a person: the job declined a
non-additive migration (it says so and succeeds deliberately), or it cannot reach the database at
all — see "Untested" above.

**Not through `npm run db:migrate`.** Every `db:` script runs `scripts/check-db-target.mjs` before
anything is spawned, and that guard refuses any server on its production list outright; no flag
turns it off. That is deliberate, and it is why a stale connection string can no longer apply a
migration to production by accident. It also means the guarded scripts are not the route for a
migration you *do* intend to apply there.

The supported route is the same command the `migrate` job runs, with the connection string supplied
for that one command and taken away again:

```powershell
# This session only. Never in appsettings, user-secrets or a shell profile: a connection string
# that outlives the command is the thing the target guard exists to catch.
$env:ConnectionStrings__Default = '<the production connection string>'

# Reads the journal and changes nothing. Read it before running the line below.
dotnet run --project backend/BusinessDirectory.Api --no-launch-profile -- migrate --what-if

dotnet run --project backend/BusinessDirectory.Api --no-launch-profile -- migrate

Remove-Item Env:\ConnectionStrings__Default
```

`migrate` is the one database verb with no local-target check of its own, because this procedure and
the deploy job both need it (`db-reset`, `db-repair` and `seed-dev` refuse without the flag the
wrapper adds — see `Data/LocalOnlyCommands.cs`). So it is written out in full here rather than
wrapped in a convenience script, because a convenience script is a thing that gets run by mistake.

## The schema contract

The API declares the database schema it needs, and a command can check a database against that
declaration. **Phase 1: the declaration and the check exist, and nothing gates the deployment on
them yet.** Wiring it into the pipeline is Phase 2, and that needs a read-only database credential
which does not exist today.

### What is declared, and where

`SchemaContract.MinimumSchemaVersion`, in `backend/BusinessDirectory.Api/Data/SchemaContract.cs`.

Read it as **the oldest schema this build can run against**, not the newest migration in the
repository. The two are different numbers, and keeping them apart is the whole point:

- A build written to tolerate the schema **both before and after** a migration declares the
  **lower** number. That is what lets the API ship first and the migration follow, which is the
  order "Deploying S0029" below sets out.
- A build that reads a column which does not exist yet declares the **higher** number, and the
  check refuses to call the database ready for it.

A migration above the minimum that the build genuinely does not need goes in
`SchemaContract.ToleratedAbove` with the reason it is not needed. That list is empty today.

It lives in C# rather than in a data file or a repository variable because it ships with the
artifact, it is reviewed in the same diff as the code that creates the requirement, and it is
visible to the tests that keep it honest.

### Checking a database against it

```powershell
dotnet run --project backend/BusinessDirectory.Api --no-launch-profile -- db-verify
```

Read-only: it reads `dbo.SchemaVersions` and the filenames in `database/sqlserver/migrations`, and
writes nothing. It prints the catalogue, never the server or the login.

| Exit code | Meaning |
|---|---|
| 0 | every migration at or below the declared minimum is recorded as applied |
| 1 | the journal was read, and a required migration is missing — each one is named |
| 2 | it could not tell: no connection string, no journal table, an unreadable migration filename, or a SQL error |

**1 and 2 are both failures.** "I could not establish this" must never read as "it is fine", which
is why there is no exit code meaning "probably".

**It is a set check, not a comparison of highest numbers.** Every migration at or below the minimum
has to be present. A journal holding S0030 to S0033 but not S0034 is a partial application and
fails, and so does one with a gap in the middle — which DbUp can produce if a lower-numbered script
is added after a higher one has already run.

### Why verification is not the migration job

`migrate` reports what it applied. `db-verify` reports what the database holds. Those are different
claims, and only the second one can gate anything safely:

- A `migrate` job that was **skipped** (`RUN_MIGRATIONS` unset) applied nothing and proves nothing.
- A `migrate` job that **declined** a destructive migration succeeded deliberately, having applied
  nothing. Also not proof.
- A `migrate` job that **succeeded** proves it applied what it was willing to apply, which is not
  the same as the schema this build needs being present.

### Keeping the declaration from going stale

`SchemaContractTests` fails when a migration exists that is neither at or below the minimum nor
listed in `ToleratedAbove`. Adding `S0035` therefore turns the build red until somebody either
raises the minimum or writes down why the API does not need it. Those tests cannot check that the
declaration is *true* — only that the decision was made rather than forgotten.

`.github/workflows/ci-api.yml` also triggers on `database/sqlserver/migrations/**` for this reason:
otherwise a pull request that only added a migration would not run the test whose job is to notice
it.

### What Phase 2 would add

A `verify-schema` job running `db-verify`, with `deploy` gated on that job succeeding instead of on
the `migrate` job's result. It needs a read-only login holding `SELECT` on `dbo.SchemaVersions` —
not the migration credential — and an environment without required reviewers, or every deployment
would stop for an approval. It fails closed, so if a GitHub runner cannot reach the database, which
is the open question under "Untested" above, every deployment is blocked until that is resolved.

## Deploying S0029 (Verified limits and unlimited links)

`S0029__verified_limits_and_unlimited_links.sql` is the first migration in this project that is not
additive, and the API, the migration and the three Vercel websites all deploy independently. So the
order matters — but **ordering alone is not the plan**, because there is no order in which all four
are consistent at once. Each side is built to tolerate the other's previous version, and the order
below only shortens the window:

| Step | What it is | Why it is safe |
|---|---|---|
| 1 | **Deploy the API** | It reads `link_limit` as a nullable: a number is a cap it still enforces (old schema), NULL is no limit (new). It also still *sends* the old `linkLimit` and `limit` fields, so the three live websites keep rendering what they always did. |
| 2 | **Run the migration** | By hand, by the route in "Applying a migration by hand" above, `--what-if` first — not `npm run db:migrate`, which the target guard refuses for a production server. The API from step 1 already handles the NULL this introduces. Its own post-conditions refuse to leave the database half-changed. |
| 3 | **Deploy the websites** | They read `unlimited` and `canNameLinks`, and fall back when those are absent — `canNameLinks ?? verified` on the owner screens, `canNameLinks ?? grantsVerifiedBadge` on the pricing pages — so a website deployed *before* step 1 is also correct. |

What each window actually looks like, which is the part worth knowing before starting:

- **Between 1 and 2** (new API, old schema): links are still capped at five and a free listing still
  cannot add one, because the database still says so and the API honours it. The refusal is the
  old 402 wording. Nothing is broken; the feature is simply not on yet.
- **Between 2 and 3** (new API and schema, old websites): links are unlimited and free in the API,
  but the old owner screen still hides its form at five and the old pricing page still prints
  "Website and social links (5)". Both are stale rather than wrong, because the API keeps sending
  the legacy numbers for exactly this window.
- **A website deployed early**, before step 1: `unlimited` and `canNameLinks` are absent, which the
  fallbacks read as "there is a cap" and "naming follows the badge" — the old API's own rules. A
  paying owner keeps the naming field.

**Rolling back.** Deploy the previous API build *after* running
`database/sqlserver/manual/S0029_down.sql` sections 1 and 2, never before: the older build cannot
read a NULL `link_limit`. Section 3 of that script restores the five-link cap and is expected to
fail once owners have added a sixth link — read the file's header, and the note in
`database/sqlserver/manual/README.md`, before deciding.

**Deleting the legacy fields.** `linkLimit` (owner subscription and public plans) and `limit`
(owner links) exist only for this rollout. They can go once every deployed website reads `unlimited`
and `canNameLinks`; nothing in this repository reads them. Each is marked `Legacy` in the DTO it
lives on.
