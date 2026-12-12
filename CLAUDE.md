# CLAUDE.md — instructions for every session

Read `docs/PROJECT_STATUS.md` first. It holds the current state and the exact next step.
This file holds the rules that do not change.

## What this is

HYDERABAD LINKS: a location-first business directory for Hyderabad (https://hyderabadlinks.com).
Three independent Next.js websites, one ASP.NET Core API, one SQL Server database
(Azure SQL Database in production).

## Stack rules (do not change without asking)

- **Frontend:** Next.js App Router, React, TypeScript, Tailwind. No other UI framework.
- **Backend:** ASP.NET Core minimal APIs, C#. **No ORM** — raw parameterised SQL through
  Microsoft.Data.SqlClient (decisions D6 and D41). Not EF Core, Dapper, Prisma or anything similar.
- **Database:** Microsoft SQL Server, and Azure SQL Database in production (decision D41). Spatial
  (`geography`), full-text search and a stored trigram table for typo tolerance (D42, D43).
  Migrations are forward-only SQL files under `database/sqlserver/migrations/`, applied by DbUp.
  `database/migrations/` holds the original **PostgreSQL** migrations as history: never run them.
  The conversion from PostgreSQL is **done**: schema, seeds, driver, every query and every check.
  `database/migrations`, `database/seeds` and `database/checks` are history only; each has a README
  saying so. There is no PostgreSQL left in development, runtime, testing, CI or deployment.
- **Infrastructure:** Azure App Service, Azure SQL Database, Blob Storage, Key Vault,
  Application Insights, GitHub Actions. No Kubernetes, Redis or message brokers without approval.

## Architecture rules

- The browser never calls the API directly. It calls its own Next.js server, which calls the API
  server-to-server. Frontends never connect to the database.
- Route groups follow the audience: `/api/v1/public`, `/api/v1/customer` (customers),
  `/api/v1/me` (business owners), `/api/v1/admin`,
  `/api/v1/super-admin`. Separate token audiences keep them apart.
- Every permission is enforced in the API. Hiding a button in the UI is never the control.
- Owners may only touch businesses they are authorised for. A matching phone number is not proof
  of ownership.
- **A customer is not a business owner** (decision D56). They are separate identities in separate
  tables, `customers` and `users`, with separate OTP purposes, sessions, token audiences and
  cookies. The same mobile number may hold both, independently. Signing in to one must never create
  or open the other. See `docs/customer-identity-split.md`.

## How to work here

- Keep the code readable: the owner is learning. Plain code with clear names beats clever
  abstraction. Comment the *why*, not the *what*.
- Do not add an interface, service, package or folder without a real use for it today.
- Never claim a feature works because the code exists. Run it.
- Report test results honestly: passed, failed, not run, or blocked.
- Never print OTPs, tokens, passwords or keys into logs, reports or commits.
- Ask before: destructive migrations, deleting data, production operations, paid cloud resources,
  and any major architectural migration.

## Verifying changes

```powershell
npm run verify     # migration check, script tests, typechecks, 2 production builds,
                   # .NET build + tests
```

Targeted checks while working:

```powershell
npm run typecheck -w apps/main-website
dotnet test backend/BusinessDirectory.sln
```

Database behaviour is checked by the transactional scripts in `database/sqlserver/checks/` — they
insert, assert and roll back, so they are safe to re-run. All of them at once:

```powershell
npm run db:check
```

One of them, by any part of its name:

```powershell
npm run db:check -- review
```

They need a database with the schema on it, so this is a local command, not a CI one. It runs against
whatever `ConnectionStrings:Default` points at and prints the server and database first — read that
line before running it, because it is as easy to point at production as at anything else.

`npm run db:check` is `dotnet run --project backend/BusinessDirectory.Api -- db-check`, which uses
the same connection string, the same driver and the same GO-splitting as the migration runner. It
replaced a script that piped each file into sqlcmd inside a Docker container; that script stopped
working the moment the database moved, which is the argument against tools that can only talk to one
kind of host.

Two things to know before adding a check. A **full-text index cannot see uncommitted rows**, so a
`CONTAINSTABLE` assertion inside one of these transactions matches nothing — or matches a leftover
committed row and passes for the wrong reason; full-text is asserted against committed rows in
`v0002_smoke`. The **trigram table is ordinary rows** written by a trigger, so typo tolerance can be
asserted inside the transaction, through `hl_similarity` against 0.3 (`pg_trgm`'s old threshold).
Give each check a slug prefix of its own, so it does not depend on the dev database being pristine.

The .NET integration tests deliberately need **no** database, because CI runs them without one.
Anything that needs real rows belongs in `database/sqlserver/checks/`. They do need
`ConnectionStrings:Default` to *exist*, though — `Program.cs` registers `SqlDatabase` only when it
does, and a handler taking an unregistered type has it inferred as a request body, which throws
while the endpoints are being built. `TestEnvironment.cs` sets a deliberately unusable value in a
module initializer so the suite stays hermetic; nothing connects.

## Backing up and adopting an existing database

```powershell
npm run db:export      # live schema + every row to database/backups/<timestamp>/ (SELECT only)
npm run db:baseline    # report what is already applied; --apply writes the DbUp journal
```

`db:export` exists because `BACKUP DATABASE` needs permissions a shared-hosting login usually does
not have. It reads the catalogue views and the tables, writes `schema.txt`, `data.sql` and
`manifest.txt`, and compares the live schema against what the migration scripts create. Exports hold
real rows and are git-ignored.

`db:baseline` adopts a database whose schema was applied outside DbUp: with no `dbo.SchemaVersions`,
DbUp starts at S0001 and fails on tables that already exist. It marks a script applied only when
every table that script creates is present, refuses on a partially applied script, and writes
nothing without `--apply`.

## Running locally

See `README.md`. In short: copy `appsettings.Development.json.example` over
`appsettings.Development.json` (git-ignored), set `ConnectionStrings:Default` with
`dotnet user-secrets` — never in a file, ignored or not — then `npm run db:migrate`, `npm run db:seed-dev`,
then `npm run dev:api` and `npm run dev:main`.

**There is no Docker in this project.** No Dockerfile, no compose file, no container in CI or
deployment. The API is published to Azure App Service as a zip and the three websites are built by
Vercel. Do not reintroduce a container to solve a local problem.

## Where things are

```
apps/main-website         public site (home, search, locality pages, listings),
                          /my (customer account) and /account (business owner dashboard)
apps/staff-website        one staff app: /login with two tabs, /admin (moderation),
                          /super-admin (staff accounts, roles, audit log)
backend/BusinessDirectory.Api   the API: Endpoints/, Listings/, Auth/, Data/
database/sqlserver/migrations   versioned T-SQL, forward-only (the live path)
database/sqlserver/seeds        reference and dev seed data
database/sqlserver/checks       transactional smoke checks
database/sqlserver/manual       scripts DbUp must never run: a rollback, and a finalising migration
                                applied by hand after a deployment is verified. See its README
database/migrations             the original PostgreSQL migrations, kept as history; never run
database/seeds, database/checks the original PostgreSQL seeds and checks, likewise
docs/                     requirements, architecture, decisions, security, deployment
```

Decisions already made (and which were assumed rather than approved) are in `docs/decisions.md`.
Check it before changing behaviour it covers.

---

# QA ENVIRONMENT ISOLATION — STRICT RULES

## Project boundary

- This repository is the QA environment only.
- Work exclusively within this QA repository and its explicitly approved QA resources.
- The separate DEV repository is off-limits. Never open, inspect, read, search, modify, copy from, or execute code from the DEV repository.
- Never access the DEV project directory, DEV configuration files, DEV secrets, DEV environment files, or DEV infrastructure.
- Do not compare QA code against DEV code.
- Do not assume QA and DEV share files, Git history, configurations, credentials, or deployment resources.

## GitHub identity

- QA Git operations must use the `dev-hydlinks` GitHub account.
- QA remote must remain `dev-hydlinks/hyderabad-links-QA-01`.
- Never use the DEV GitHub account or DEV credentials in this repository.
- Before any Git push, verify the current directory, branch, remote and QA identity.

## Database isolation

- The SQL Server host may be shared by DEV and QA, but their databases are separate.
- Connect only to the designated QA database when working in this project.
- Never query, modify, migrate, seed, export, delete, or inspect the DEV database.
- Never assume the database selected in a connection is QA. Verify the server and database name before executing SQL.
- Do not perform destructive database operations without explicit user approval.

## Azure and deployment isolation

- Azure CLI commands for QA must use the QA configuration.
- Use the QA subscription and QA resources only.
- Never deploy, modify, restart, delete, or change settings in DEV Azure resources.
- Verify the subscription, resource group, and target resource before any Azure operation.
- **The `claude.ai Vercel` MCP connector reaches the DEV account, not QA.** It is authenticated to
  team *"chayjob04's projects"*, which holds `hyderabad-links-main`, `hyderabad-links-staff` and
  `hyderabad-links-super-admin` — DEV. Do not read or write Vercel through it in this repository.
  Use the `vercel` CLI, which is logged in as `devhydlinks-7658`; QA is team `hyderabad-links`,
  projects `hyderabad-links-qa-01-main-website` and `hyderabad-links-qa-01-staff-website`. Confirm
  with `vercel whoami` and `vercel teams ls` before any Vercel command. (Found 2026-12-06.)
- The QA App Service is `hyderabad-links-qa-api-01` in `hyderabad-links-qa-rg`, subscription
  `1aac81fb-e137-4f54-9cd8-15c9323d32ad`, and it is the **only** App Service in that subscription.
  Changing its app settings restarts it, which is an outward-facing action and needs approval.

## Tool and permission safety

- Do not access resources outside QA scope merely because they are technically accessible.
- Do not attempt to bypass access restrictions.
- Ask the user if the target environment or resource is ambiguous.
- Stop immediately if an operation could affect DEV or if environment isolation cannot be confirmed.

## QA SESSION STARTUP REQUIREMENT

At the start of every session in this QA repository:

1. Read `docs/QA_STATUS.md` completely.
2. Read `docs/PROJECT_STATUS.md` completely for shared architecture and historical context.
3. Treat `docs/QA_STATUS.md` as authoritative for QA objectives, QA blockers, QA resources, QA status, and QA next steps.
4. Treat `CLAUDE.md` as authoritative for project rules, architecture constraints, and environment isolation.
5. Do not follow `PROJECT_STATUS.md` next steps blindly if they refer to DEV, production, or an unconfirmed environment.
6. Before taking any action, confirm that it is within the QA scope and that its target is explicitly identified.
7. If the QA objective or target resource is unknown, stop and ask the user.
8. Do not modify files, execute commands, access external resources, or perform any work until the user approves the specific task.

These requirements apply to every Claude Code session opened in this QA repository.

## QA OUTBOUND ACTIONS AND DEPLOYMENT — APPROVAL REQUIRED

These are the actions that reach outside this machine. Each one needs the user's explicit approval
for the specific action, every time. Approval for one does not carry to another, and approval given
once does not carry to a later session.

- **No deployment, ever, without approval.** Not to QA, not anywhere. **Note the trap:**
  `.github/workflows/deploy-qa-api.yml` triggers on every push to
  `checkpoint/db-target-guard-enforcement` that touches `backend/**`. On that branch a `git push`
  *is* a deployment to `hyderabad-links-qa-api-01`, with no CI in front of it — the four `ci-*.yml`
  workflows only run on `main`. Say so before pushing backend changes, and get approval for the
  deployment that the push will cause.
- **No real SMS.** `Sms:Provider` stays `console` locally, which prints the login code to the API
  console. Setting it to `hyonweb` sends a real message through a paid gateway to a real phone:
  approval first, for that one test.
- **No real email.** `Email:Provider` stays `console`. `resend` sends to real inboxes.
- **No payments.** The QA App Service carries a complete Cashfree **sandbox** configuration:
  `Payments__Provider=cashfree`, `Payments__Environment=sandbox`, and sandbox credentials. There is
  no `Payments__LiveModeApproved`, so `PaymentSettings.LiveModeBlocked` would make the whole payment
  path refuse if the environment were ever switched to production. Keep it that way: never
  `Payments:Environment=production`, and never set `Payments:LiveModeApproved`. Sandbox credentials
  only, and no real payment. (Verified 2026-12-12; this line previously said `Payments:Provider` was
  empty, which was out of date.)
- **No media uploads to a real bucket** without approval. Unconfigured storage answers 503, which
  is the correct state for QA.
- **No live or production credential** for any integration, under any circumstance.

**Secrets.** Never print, log, echo, commit or paste a connection string, API key, password, token
or OTP — not into a report, a status file, a commit message or a terminal. Report a credential's
*presence*, never its value. The database guard is written to report a verdict without echoing the
connection string; keep anything new to that standard.

**Never weaken a safety control.** The database target guard
(`scripts/check-db-target.mjs`, `scripts/with-db-guard.mjs`, `Data/LocalOnlyCommands.cs`) is not to
be bypassed, disabled or loosened to make a command work. If it genuinely blocks approved QA work,
propose the change, explain what it would still refuse, and stop for approval.
