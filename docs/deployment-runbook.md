# Deployment runbook

Operational procedures: applying migrations, verifying a schema, and the things that go wrong.

For what is deployed and where, see [`deployment.md`](deployment.md). For completed rollouts, see
[`history/`](history/).

---

## Migration prerequisites

- Know which database you are pointed at. Every `db:` script prints the server and catalogue before
  it does anything. **Read that line.** It is as easy to point at the wrong database as the right
  one, which is why the guard exists.
- Know whether the migration is additive. `npm run check:migrations` enforces that anything
  non-additive carries an `approved-destructive` marker with a reason.
- Know the order. Migrations are forward-only and numbered; DbUp applies them in filename order and
  records each in `dbo.SchemaVersions`.

### Schema first or code first

**Schema first, code second — while the migration is additive.** An additive migration leaves the
running build unaffected, because a column it does not read cannot hurt it. New code against an old
schema is the broken direction.

That rule inverts when a migration is *not* additive. `S0029` is the worked example, and it is in
[`history/s0029-rollout.md`](history/s0029-rollout.md) — read it before sequencing anything similar.

---

## Checking what would be applied

Read-only. Changes nothing, writes nothing.

```powershell
npm run db:migrate -- --what-if
```

It prints the target first, then the pending list, then the reference seeds (which are re-applied on
every real run by design, so do not read them as pending migrations).

---

## Applying a migration by hand

QA migrations are applied by hand. There is no migrate step in `deploy-qa-api.yml`, and the
production workflow's migrate job refuses `approved-destructive` scripts by design — so for those,
by hand is the only route that exists.

### For QA

The guarded script is the right tool here, because the QA server is on the guard's approved list and
the catalogue is pinned in the script itself:

```powershell
npm run db:migrate -- --what-if    # read the target and the list first
npm run db:migrate                 # apply
```

### For a production server

**Not through `npm run db:migrate`.** Every `db:` script runs `scripts/check-db-target.mjs` first,
and that guard refuses any server on its production list outright. No flag turns it off. That is
deliberate — it is why a stale connection string can no longer apply a migration to production by
accident — and it means the guarded scripts are not the route for a migration you *do* intend to
apply there.

The supported route supplies the connection string for one command and takes it away again:

```powershell
# This session only. Never in appsettings, user-secrets or a shell profile: a connection string
# that outlives the command is the thing the target guard exists to catch.
$env:ConnectionStrings__Default = '<the connection string>'

# Reads the journal and changes nothing. Read it before running the line below.
dotnet run --project backend/BusinessDirectory.Api --no-launch-profile -- migrate --what-if

dotnet run --project backend/BusinessDirectory.Api --no-launch-profile -- migrate

Remove-Item Env:\ConnectionStrings__Default
```

`migrate` is the one database verb with no local-target check of its own, because this procedure and
the deploy job both need it. `db-reset`, `db-repair` and `seed-dev` refuse without the flag the
wrapper adds — see `Data/LocalOnlyCommands.cs`. It is written out in full here rather than wrapped in
a convenience script, because a convenience script is a thing that gets run by mistake.

---

## The schema contract

The API declares the oldest schema it can run against, and a command checks a database against that
declaration.

**Nothing gates deployment on it yet.** `deploy-qa-api.yml` has no verification step. Wiring one in
needs a read-only database login that does not exist today.

### What is declared, and where

`SchemaContract.MinimumSchemaVersion`, in `backend/BusinessDirectory.Api/Data/SchemaContract.cs`.
**Currently 36**, with `ToleratedAbove` empty.

Read it as **the oldest schema this build can run against**, not the newest migration in the
repository. Keeping those two numbers apart is the whole point:

- A build that tolerates the schema **both before and after** a migration declares the **lower**
  number. That is what lets the API ship first and the migration follow.
- A build that reads a column which does not exist yet declares the **higher** number, and the check
  refuses to call the database ready for it.

A migration above the minimum that the build genuinely does not need goes in
`SchemaContract.ToleratedAbove` with the reason. It lives in C# rather than a data file because it
ships with the artifact, it is reviewed in the same diff as the code that created the requirement,
and the tests can see it.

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
| 2 | it could not tell: no connection string, no journal table, an unreadable filename, or a SQL error |

**1 and 2 are both failures.** "I could not establish this" must never read as "it is fine", which is
why there is no exit code meaning "probably".

**It is a set check, not a comparison of highest numbers.** Every migration at or below the minimum
has to be present. A journal holding S0030–S0033 but not S0034 is a partial application and fails,
and so does one with a gap in the middle — which DbUp can produce if a lower-numbered script is
added after a higher one has already run.

### Why verification is not the migration job

`migrate` reports what it applied. `db-verify` reports what the database holds. Only the second can
gate anything safely:

- A migrate job that was **skipped** applied nothing and proves nothing.
- A migrate job that **declined** a destructive migration succeeded deliberately, having applied
  nothing. Also not proof.
- A migrate job that **succeeded** proves it applied what it was willing to apply — which is not the
  same as the schema this build needs being present.

### Keeping the declaration honest

`SchemaContractTests` fails when a migration exists that is neither at or below the minimum nor
listed in `ToleratedAbove`, so adding one turns the build red until somebody either raises the
minimum or writes down why the API does not need it. Those tests cannot check that the declaration is
*true* — only that the decision was made rather than forgotten.

`.github/workflows/ci-api.yml` also triggers on `database/sqlserver/migrations/**` for this reason:
otherwise a pull request that only added a migration would not run the test whose job is to notice
it.

---

## Backups and recovery

`BACKUP DATABASE` needs permissions a shared-hosting login usually does not have, which is why this
project has its own export:

```powershell
npm run db:export
```

`SELECT` only. It reads the catalogue views and the tables and writes `schema.txt`, `data.sql` and
`manifest.txt` to `database/backups/<timestamp>/`, then compares the live schema against what the
migration scripts create.

**Exports contain real rows** — including phone numbers, customer and owner records, enquiries and
reviews. They are git-ignored for that reason. Treat an export as personal data: keep it local, and
do not attach it to anything.

### Before applying a migration

Take an export when the migration cannot be undone. Not every one can:

- `database/sqlserver/manual/` holds a `_down.sql` for most migrations, including `S0036_down.sql`.
- **`S0035` has no rollback script, deliberately.** It changes a column default, and a down script
  would be the one place that reinstated the name of a payment gateway this project has removed.
  Nothing depends on the default — the API always writes `provider` explicitly — so there is nothing
  to restore but a string nobody wants. Going forward is the only direction.

A `_down.sql` is a script DbUp must never run. Read its header before deciding: some sections are
expected to fail once real data exists, and `database/sqlserver/manual/README.md` says which.

---

## Database checks

The transactional checks insert, assert and roll back, so they are safe to re-run:

```powershell
npm run db:check              # all of them
npm run db:check -- review    # the ones matching "review"
```

They need a database with the schema on it, so this is a local command, not a CI one. It runs
against whatever `ConnectionStrings:Default` points at and **prints the server and database first —
read that line before running it.**

Two things to know before adding a check:

- A **full-text index cannot see uncommitted rows**, so a `CONTAINSTABLE` assertion inside one of
  these transactions matches nothing — or matches a leftover committed row and passes for the wrong
  reason. Full-text is asserted against committed rows in `v0002_smoke`.
- The **trigram table is ordinary rows** written by a trigger, so typo tolerance can be asserted
  inside the transaction, through `hl_similarity` against 0.3.

Give each check a slug prefix of its own, so it does not depend on the dev database being pristine.

---

## Adopting a database whose schema was applied outside DbUp

With no `dbo.SchemaVersions`, DbUp starts at S0001 and fails on tables that already exist.

```powershell
npm run db:baseline            # report what is already applied
npm run db:baseline -- --apply # write the journal
```

It marks a script applied only when every table that script creates is present, refuses on a
partially applied script, and writes nothing without `--apply`.

---

## Troubleshooting

**A deployment succeeded but the API answers 500, or answers as the old build.** The container swaps
for a minute or so after a deployment and the logs tag the old one `[Previous Container]`. Retry
before concluding anything.

**`db-verify` exits 2.** Usually no connection string in the environment you ran it from. It reads
the same `ConnectionStrings:Default` as everything else.

**A `db:` script refuses to run.** That is the target guard, and it is working. Read what it printed:
it names the server it refused and why. Do not reach for a flag to silence it — propose the change
instead.

**Sign-in fails with the SMS provider configured.** The gateway answers HTTP 200 with a campaign id
even when the operator will drop the message. See the three silent failures in
[`deployment.md` → SMS](deployment.md#e-sms--hyonweb).
