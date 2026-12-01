/**
 * Workflow validation for the schema contract — Phase 1.
 *
 * These read the workflow files as fixtures. Nothing is run, no database is opened, no secret is
 * read, and no deployment is affected.
 *
 * **What Phase 1 is.** The API now declares the schema version it requires
 * (`SchemaContract.MinimumSchemaVersion`) and `db-verify` can check a database against that
 * declaration. Neither is wired into the deployment yet: `deploy` gates on exactly what it gated on
 * before. That was the approved scope, and these tests pin it, so "Phase 1 changed no deployment
 * behaviour" is a checkable statement rather than a claim in a commit message.
 *
 * **These tests are meant to be changed by Phase 2.** The two marked `PHASE 1` below assert the
 * absence of the gate that Phase 2 exists to add. When Phase 2 lands, they should fail, and the
 * right response is to rewrite them to assert the new gating — not to delete them. A test that
 * fails loudly at the moment of an intended change is doing its job; the thing being guarded
 * against is the gate moving when nobody meant to move it.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const read = (file) => readFileSync(resolve(repoRoot, file), "utf8");
const DEPLOY_WORKFLOW = ".github/workflows/main_hyderabad-links-api.yml";

// ------------------------------------------------------------------ PHASE 1: deployment untouched
test("PHASE 1: the deploy job's gating is exactly what it was", () => {
  const workflow = read(DEPLOY_WORKFLOW);

  assert.ok(
    workflow.includes("needs: [build, migrate]"),
    "the deploy job's `needs` changed; Phase 1 was not allowed to touch deployment behaviour",
  );
  assert.ok(
    workflow.includes(
      "if: ${{ !cancelled() && needs.build.result == 'success' && (needs.migrate.result == 'success' || needs.migrate.result == 'skipped') }}",
    ),
    "the deploy job's `if` changed; Phase 1 was not allowed to touch deployment behaviour",
  );
});

test("PHASE 1: nothing in the deployment workflow depends on db-verify yet", () => {
  /* The approved scope was explicit: do not add verify-schema as a deployment dependency. If
     `db-verify` or a `verify-schema` job appears here, something has reached beyond Phase 1. */
  const workflow = read(DEPLOY_WORKFLOW);

  assert.ok(!workflow.includes("db-verify"), "db-verify is referenced in the deployment workflow");
  assert.ok(!workflow.includes("verify-schema"), "a verify-schema job exists in the deployment workflow");
});

// ------------------------------------------------------------------ safeguards still in place
test("the migrate job still declines a destructive migration rather than applying it", () => {
  /* Phase 1 must not have weakened the existing additive/non-additive mechanism. Three parts of it:
     the marker is what classifies a script, the apply step runs only when the pending set is
     additive, and the job explains itself when it applies nothing. */
  const workflow = read(DEPLOY_WORKFLOW);

  assert.match(workflow, /grep -q 'approved-destructive'/, "the destructive-migration marker check is gone");
  assert.ok(
    workflow.includes("if: steps.pending.outputs.additive == 'true'"),
    "the apply step no longer requires the pending migrations to be additive",
  );
  assert.ok(
    workflow.includes("if: steps.pending.outputs.additive != 'true'"),
    "the step that explains why nothing was applied is gone",
  );
});

test("the migrate job is still the only thing that applies migrations", () => {
  const workflow = read(DEPLOY_WORKFLOW);

  /* One apply step, still invoked directly rather than through a guarded npm script (which the
     database target guard would refuse for a production server). */
  assert.match(
    workflow,
    /run: dotnet run[^\n]*-- migrate\s*$/m,
    "the migrate apply step is no longer a direct `dotnet run ... -- migrate`",
  );
  assert.ok(!workflow.includes("npm run db:"), "the workflow routes a database command through a guarded npm script");
});

// ------------------------------------------------------------------ the contract test actually runs
test("the API CI workflow runs on a migration-only change", () => {
  /*
   * SchemaContractTests is what notices a migration added above the declared minimum, and it runs
   * in the .NET suite — which ci-api.yml triggers. Before this path was added, a pull request that
   * only added a migration file matched none of ci-api's paths, so the one test whose job is to
   * notice that migration would not have run on the change that created it.
   */
  const ci = read(".github/workflows/ci-api.yml");
  const triggers = ci.split("jobs:")[0];

  const occurrences = triggers.split('- "database/sqlserver/migrations/**"').length - 1;
  assert.equal(
    occurrences,
    2,
    "both the pull_request and push triggers of ci-api.yml must include database/sqlserver/migrations/**",
  );

  assert.ok(
    triggers.includes('- "backend/**"'),
    "ci-api.yml must still run on backend changes",
  );
});

test("ci-api.yml still only builds and tests", () => {
  /* Adding a trigger path must not have turned a CI workflow into something that deploys. */
  const ci = read(".github/workflows/ci-api.yml");

  assert.ok(!ci.includes("azure/webapps-deploy"), "ci-api.yml deploys something");
  assert.ok(!ci.includes("azure/login"), "ci-api.yml logs in to Azure");
  assert.ok(!/--\s*migrate/.test(ci), "ci-api.yml runs the migrate verb");
  assert.ok(!ci.includes("ConnectionStrings__Default"), "ci-api.yml takes a connection string");
});

// ------------------------------------------------------------------ the declaration is reachable
test("the schema contract and the verification command exist where the workflow will look", () => {
  /* Phase 2 will run `dotnet run ... -- db-verify`. This fails early and in a readable place if the
     verb or the declaration is renamed or removed in the meantime. */
  const program = read("backend/BusinessDirectory.Api/Program.cs");
  assert.ok(program.includes('args.Contains("db-verify")'), "Program.cs no longer dispatches db-verify");
  assert.ok(program.includes("SchemaVerification.Run"), "Program.cs no longer calls SchemaVerification.Run");

  const contract = read("backend/BusinessDirectory.Api/Data/SchemaContract.cs");
  assert.match(
    contract,
    /public const int MinimumSchemaVersion = \d+;/,
    "SchemaContract no longer declares MinimumSchemaVersion as a plain constant",
  );
});

// ------------------------------------------------------------------ the QA deployment workflow
const QA_DEPLOY_WORKFLOW = ".github/workflows/deploy-qa-api.yml";

test("the QA deploy job is gated on the test job", () => {
  /*
   * This workflow deploys to QA on every push to the checkpoint branch that touches `backend/**`,
   * and the `ci-*.yml` workflows trigger on `main`, which does not exist on the QA remote. The test
   * job is therefore the only thing standing between a push and a QA deployment. Removing it, or
   * dropping it from the deploy job's `needs`, puts the repository back to deploying untested code
   * without anybody noticing -- so both halves are pinned here, not just the job's existence.
   */
  const workflow = read(QA_DEPLOY_WORKFLOW);

  assert.match(workflow, /^\s{2}test:$/m, "the QA deploy workflow has no test job");
  assert.match(
    workflow,
    /run: dotnet test backend\/BusinessDirectory\.sln/,
    "the QA test job no longer runs the .NET solution's tests",
  );
  assert.ok(
    workflow.includes("needs: [build, test]"),
    "the QA deploy job is no longer gated on both build and test",
  );
});

test("the QA deploy workflow still applies no migrations and takes no connection string", () => {
  /*
   * The QA database lives on a shared host alongside the production catalogue, so automating a
   * migration from a runner is exactly the thing not to do here. This pins the absence: adding a
   * migrate step, or a connection string for one to use, should fail loudly rather than arrive as a
   * convenience. Schema drift on QA is caught by running `db-verify` or `--what-if` deliberately
   * against a target someone chose.
   */
  const workflow = read(QA_DEPLOY_WORKFLOW);

  assert.ok(!/--\s*migrate/.test(workflow), "the QA deploy workflow runs the migrate verb");
  assert.ok(
    !workflow.includes("ConnectionStrings__Default"),
    "the QA deploy workflow takes a database connection string",
  );
  assert.ok(!workflow.includes("npm run db:"), "the QA deploy workflow routes a database command through npm");
});
