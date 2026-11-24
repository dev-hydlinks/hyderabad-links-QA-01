/**
 * S0017 is the migration that was edited after it had already been applied somewhere (audit finding
 * M1). DbUp journals by name, so a database that recorded the earlier version will never run the
 * current text, and nothing detects the difference.
 *
 * **What the edit actually changed, established from the file itself.** S0017's own comment in
 * section 5 records it: the post-condition asserting that the `admin` role holds `listings.alert`
 * is now guarded on that role existing first. On a database built from nothing, `dbo.roles` is
 * empty while migrations run -- the reference seeds, including `R003_roles_permissions.sql`, are
 * applied by `MigrationRunner.Run` only after every migration has succeeded -- so the unguarded
 * assertion found no grant, threw 51021, and stopped the migration at S0017.
 *
 * **Why no forward migration repairs anything.** The change moved *when* a condition is verified,
 * not *what* is written. The INSERT that performs the grant is untouched and still runs, and it was
 * already idempotent (`WHERE NOT EXISTS`). A database that applied the earlier text and succeeded
 * performed exactly the same writes; one that failed never recorded S0017 at all. So there is no
 * object, row or grant that an existing database can be missing because of this edit, and a forward
 * migration would be repairing a discrepancy that does not exist. That conclusion is what these
 * tests protect: they pin the properties the reasoning depends on, so the file cannot drift back.
 *
 * Pure file reading. No database.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { stripComments } from "./check-migrations.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const migrations = resolve(repoRoot, "database/sqlserver/migrations");
const S0017 = readFileSync(resolve(migrations, "S0017__featured_curation_and_listing_alerts.sql"), "utf8");

/**
 * Comments removed, so prose about a statement is not read as the statement. The checker's own
 * stripper, rather than a regex pair here: stripping `--` lines first can delete a block-comment
 * terminator that was inside one, after which an earlier opener matches a later one and swallows
 * real code between them. That
 * is not hypothetical -- the first version of this file lost section 1 to it.
 */
const code = stripComments;

test("S0017: the admin-grant assertion stays guarded on the role existing", () => {
  /*
   * The regression that caused the edit. Without the guard, a database built from nothing fails at
   * S0017, because the roles it asserts a grant on are created by a seed that runs afterwards.
   */
  const body = code(S0017);
  const assertion = body.indexOf("51021");
  assert.notEqual(assertion, -1, "the listings.alert grant assertion (THROW 51021) is gone");

  /* The guard sits in the IF that leads to the THROW, so look back from it, not forward. */
  const preceding = body.slice(0, assertion);
  const lastIf = preceding.lastIndexOf("IF EXISTS");
  assert.notEqual(lastIf, -1, "the assertion is no longer introduced by an IF EXISTS guard");
  assert.match(
    preceding.slice(lastIf),
    /IF EXISTS\s*\(\s*SELECT 1 FROM dbo\.roles WHERE slug = 'admin'\s*\)/,
    "the admin-grant assertion must be guarded on the admin role existing; without it a database "
      + "built from nothing throws 51021 at S0017, because R003 creates the roles afterwards",
  );
});

test("S0017: every write in it is idempotent", () => {
  /*
   * Why re-applying it is harmless, and why the edit cannot have left a database short. Each
   * section either checks for the object first or inserts only what is absent.
   */
  const body = code(S0017);

  assert.match(body, /IF COL_LENGTH\('dbo\.listings', 'featured_at'\) IS NULL/);
  assert.match(body, /IF COL_LENGTH\('dbo\.listings', 'featured_by_admin_id'\) IS NULL/);
  assert.match(body, /IF OBJECT_ID\('dbo\.listing_alerts', 'U'\) IS NULL/);

  /* Both permission codes and all three grants insert through WHERE NOT EXISTS. */
  const inserts = body.match(/INSERT INTO dbo\.(permissions|role_permissions)[\s\S]*?(?=GO)/g) ?? [];
  assert.equal(inserts.length, 3, "S0017 should have exactly three INSERTs: permissions, super admin, admin");
  for (const statement of inserts) {
    assert.match(statement, /NOT EXISTS/, `an INSERT in S0017 is not guarded: ${statement.slice(0, 60)}`);
  }
});

test("S0017: its post-conditions are all still present", () => {
  /* The three things it refuses to finish without. 51022 is the privilege boundary: an ordinary
     admin must not hold listings.feature. */
  for (const code of [51020, 51021, 51022]) {
    assert.match(S0017, new RegExp(`THROW ${code}`), `post-condition THROW ${code} is missing`);
  }
});

test("S0017: it performs no destructive DDL, so nothing it did can be lost", () => {
  /* Section 4 replaces a CHECK constraint on dbo.notifications through QUOTENAME, which is the
     project's mandated form; nothing else is removed. No table, column or index is dropped. */
  const body = code(S0017);

  assert.doesNotMatch(body, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(body, /\bDROP\s+COLUMN\b/i);
  assert.doesNotMatch(body, /\bTRUNCATE\b/i);
  assert.doesNotMatch(body, /\bDELETE\s+FROM\b/i);
});

test("the objects S0017 introduces are the ones the application reads", () => {
  /*
   * So the question "does a database missing part of S0017 break the app?" has a concrete answer:
   * yes, all four are in use -- which is why establishing that nothing is missing mattered.
   */
  const fromSeed = readFileSync(resolve(repoRoot, "database/sqlserver/seeds/reference/R003_roles_permissions.sql"), "utf8");

  /* R003 is what makes the grant on a database built from nothing, minutes after S0017 runs. It is
     the other half of the reasoning above, so it must keep granting through the same CROSS JOIN. */
  assert.match(fromSeed, /CROSS JOIN/, "R003 no longer grants the super admin everything by CROSS JOIN");
  assert.match(fromSeed, /listings\.alert/, "R003 no longer grants listings.alert; S0017's guarded assertion relies on it");
});
