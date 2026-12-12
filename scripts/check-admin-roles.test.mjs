import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Custom roles, and the revocation that used to come back (S0043).
 *
 * The defect worth a test of its own: `R003_roles_permissions.sql` re-runs on every migrate and
 * grants "insert unless already present", which cannot tell a permission nobody has considered from
 * one a super admin deliberately took away. Every revocation was therefore undone by the next
 * deployment -- silently, with the screen showing it as removed until then. A permission system that
 * quietly re-grants is worse than one with no revoke button, because the first one is believed.
 *
 * The behaviour is asserted against the real database by `admin_permissions_smoke.sql`, which runs
 * the seed's own statement. What is asserted here is that the code still says what that check
 * assumes -- the clause in the seed, the tombstone writes in the endpoint, and the two refusals
 * that stop somebody locking every remaining person out of this screen.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");
/** SQL with its `--` comments gone, so an assertion reads the script and not its explanation. */
const sqlCode = (source) => source.replace(/^\s*--.*$/gm, "");

const seed = read("database", "sqlserver", "seeds", "reference", "R003_roles_permissions.sql");
const migration = read("database", "sqlserver", "migrations", "S0043__role_permission_revocations.sql");
const endpoints = read("backend", "BusinessDirectory.Api", "Endpoints", "SuperAdminRoleEndpoints.cs");
const superAdmin = read("backend", "BusinessDirectory.Api", "Endpoints", "SuperAdminEndpoints.cs");
const contract = read("backend", "BusinessDirectory.Api", "Data", "SchemaContract.cs");
const controls = read("apps", "staff-website", "src", "app", "super-admin", "roles", "RoleControls.tsx");
const page = read("apps", "staff-website", "src", "app", "super-admin", "roles", "page.tsx");
const actions = read("apps", "staff-website", "src", "app", "super-admin", "roles", "actions.ts");
const nav = read("apps", "staff-website", "src", "components", "minia", "nav.ts");

// ---------------------------------------------------------------- the seed
test("both of the seed's grants skip a revoked permission", () => {
  /* Both, not one. The super admin grant is a CROSS JOIN over every permission there is, so a
     revocation it ignored would be re-granted on the next deployment exactly as before. */
  const clauses = seed.match(
    /NOT EXISTS \(\s*SELECT 1 FROM dbo\.role_permission_revocations rev/g,
  );
  assert.equal(clauses?.length, 2, "the seed must exclude revoked pairs in both grant statements");
});

test("the seed still grants a permission nobody has revoked", () => {
  // The other half of the bargain: a new permission has to reach an existing role, which is what
  // S0021, S0023 and S0025 each failed to do before this seed was taught to grant them.
  assert.match(seed, /INSERT INTO dbo\.role_permissions \(role_id, permission_id\)/);
  assert.match(seed, /WHERE r\.slug = 'admin'/);
  assert.match(seed, /WHERE r\.slug = 'super_admin'/);
});

test("the seed touches no custom role", () => {
  // Every statement is keyed on a slug the seed itself names, so a role made in the panel survives.
  const slugs = [...seed.matchAll(/r\.slug = '([a-z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(slugs)].sort(), ["admin", "super_admin"]);
});

// ---------------------------------------------------------------- the table
test("the tombstone is keyed, cascaded and starts empty", () => {
  assert.match(migration, /CREATE TABLE dbo\.role_permission_revocations/);
  assert.match(migration, /PRIMARY KEY \(role_id, permission_id\)/);
  assert.match(migration, /REFERENCES dbo\.roles \(id\) ON DELETE CASCADE/);
  assert.match(migration, /REFERENCES dbo\.permissions \(id\) ON DELETE CASCADE/);
  assert.match(migration, /THROW 50432/, "it must assert that it revoked nothing");
});

test("the migration grants and revokes nothing", () => {
  // A migration that invented a revocation would take a screen away from somebody on the day it ran.
  // Read past the header, which quotes the seed's own INSERT to explain the defect being fixed.
  const code = sqlCode(migration);
  assert.ok(!/INSERT INTO dbo\.role_permissions/.test(code));
  assert.ok(!/DELETE FROM dbo\.role_permissions/.test(code));
  assert.match(migration, /THROW 50435/, "and it must prove no grant changed");
});

test("the API declares that it needs the table", () => {
  /* At least 43, not exactly: the floor rises as later migrations land, and pinning the number here
     would make this test fail for every unrelated migration. What matters is that S0043 is on the
     required side of it, which `SchemaContractTests` enforces from the other direction. */
  const declared = Number(contract.match(/MinimumSchemaVersion = (\d+)/)?.[1]);
  assert.ok(declared >= 43, `the minimum schema version is ${declared}; S0043 would be optional`);
});

// ---------------------------------------------------------------- revoking
test("a revoked permission is tombstoned in the same transaction as the removal", () => {
  assert.match(endpoints, /DELETE FROM dbo\.role_permissions\s*\n\s*WHERE role_id = @role/);
  assert.match(
    endpoints,
    /INSERT INTO dbo\.role_permission_revocations \(role_id, permission_id, revoked_by_admin_id\)/,
  );
  // One connection, one transaction: a removal that committed without its tombstone would come back.
  assert.match(endpoints, /await using var tx = await conn\.BeginSqlTransactionAsync\(ct\);/);
});

test("granting a permission back clears its tombstone", () => {
  assert.match(endpoints, /DELETE FROM dbo\.role_permission_revocations\s*\n\s*WHERE role_id = @role/);
  assert.match(endpoints, /private static async Task GrantAsync/);
});

test("who revoked it is recorded, and so is the change", () => {
  assert.match(endpoints, /revoked_by_admin_id/);
  assert.match(endpoints, /"role\.permissions_changed"/);
  assert.match(endpoints, /"role\.created"/);
  assert.match(endpoints, /"role\.renamed"/);
});

// ---------------------------------------------------------------- the two refusals
test("the super admin role cannot be narrowed from this screen", () => {
  assert.match(endpoints, /if \(string\.Equals\(slug, "super_admin", StringComparison\.Ordinal\)\)/);
  assert.match(endpoints, /Status409Conflict/);
  assert.match(controls, /The super admin role holds everything, by design/);
});

test("the last role that can manage admins cannot lose that permission", () => {
  /* `admins.manage` is what issues a super-admin token at sign-in, so taking it off the last role
     conferring it on an active account strands the platform -- the same failure `SetRoles` already
     refuses for the last super admin. The question is about people, not roles: a role nobody holds
     may lose it freely. */
  assert.match(endpoints, /WHERE au\.status = 'active' AND aur\.role_id <> @role/);
  assert.match(endpoints, /This is the only role that still lets anyone manage admins/);
});

test("an unknown permission is refused rather than dropped", () => {
  assert.match(endpoints, /Unknown permission: \{string\.Join\(", ", resolved\.Unknown\)\}/);
});

// ---------------------------------------------------------------- the screen
test("the screen says which permission makes somebody a super admin", () => {
  // Granting `admins.manage` through a custom role is a super admin in all but name. Saying so is
  // the difference between a considered decision and a surprise.
  assert.match(endpoints, /code == AdminPermissions\.AdminsManage/);
  assert.match(controls, /makes the holder a super admin/);
});

test("a revoked permission is labelled as revoked, not merely unticked", () => {
  assert.match(controls, /revoked — a deployment will not grant it back/);
  assert.match(superAdmin, /FROM dbo\.role_permission_revocations rev/);
});

test("the screen is gated on admins.manage, in the sidebar and in the page", () => {
  assert.match(nav, /\{ label: "Roles & permissions", href: "\/super-admin\/roles" \}/);
  assert.match(nav, /permission: PERM\.adminsManage,/);
  assert.match(page, /PERMISSION_ADMINS_MANAGE/);
  assert.match(page, /<AccessDenied surface="super" permission=\{PERMISSION_ADMINS_MANAGE\}/);
});

test("the actions decide nothing themselves", () => {
  // Every rule is the API's: a server action is just another caller, and a check made only here is
  // a check a direct API call skips.
  for (const forbidden of ["super_admin", "admins.manage"]) {
    assert.ok(
      !new RegExp(`if \\(.*${forbidden.replace(".", "\\.")}`).test(actions),
      `the action must not make its own ${forbidden} decision`,
    );
  }
  assert.match(actions, /const result = await setRolePermissions\(slug, permissions\);/);
});

test("a role can be created, renamed and re-permissioned, and the routes exist for each", () => {
  assert.match(endpoints, /super\.MapPost\("\/roles", CreateRole\);/);
  assert.match(endpoints, /super\.MapPut\("\/roles\/\{slug\}", UpdateRole\);/);
  assert.match(endpoints, /super\.MapPut\("\/roles\/\{slug\}\/permissions", SetPermissions\);/);
  assert.match(endpoints, /super\.MapGet\("\/permissions", ListPermissions\);/);
  assert.match(superAdmin, /group\.MapSuperAdminRoleEndpoints\(\);/);
});

test("renaming a role keeps its slug", () => {
  // The slug is what assignments and the seed are keyed on; changing it would detach the holders.
  const update = endpoints.match(/UPDATE dbo\.roles SET (.*?) WHERE/);
  assert.ok(update, "the rename must be a single UPDATE on dbo.roles");
  assert.equal(update[1], "name = @name, description = @description");
  assert.match(endpoints, /WHERE slug = @slug;/);
});
