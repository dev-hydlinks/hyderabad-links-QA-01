import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * "Business managed by" -- who may set it, who may clear it, and who gets to see it.
 *
 * `listings.managed_by` (S0041) is a Verified-plan field, and the plan is the owner's purchase, so
 * three different rules apply to the same column on three different surfaces. Each of them has
 * already been got wrong once in a way nothing failed on:
 *
 *   * <b>The owner.</b> Gated on the plan read inside the write, never on the form. A Free owner
 *     who posts the field directly must be ignored rather than refused -- the field is not on their
 *     form, so a 400 would describe something they never saw -- and the stored value must survive,
 *     so that a lapsed subscription hides the name without destroying it and a renewal brings it
 *     straight back. A `null` here instead of the stored value would silently wipe a paying
 *     owner's contact the next time they corrected their address.
 *   * <b>The super admin.</b> Takes the value as sent, blank included. This surface used to
 *     coalesce to the stored value, because its form had no such field and an omitted one could
 *     only mean "not sent". The guard outlived its reason and became the bug: a super admin could
 *     set the name through no route at all and could never remove one.
 *   * <b>The public page.</b> Gated in the SELECT, not in the renderer, so an unverified listing
 *     does not ship the name to the browser at all.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const owner = read("backend", "BusinessDirectory.Api", "Endpoints", "OwnerListingEndpoints.cs");
const superAdmin = read("backend", "BusinessDirectory.Api", "Endpoints", "SuperAdminListingEndpoints.cs");
const adminListings = read("backend", "BusinessDirectory.Api", "Endpoints", "AdminListingEndpoints.cs");
const publicDirectory = read("backend", "BusinessDirectory.Api", "Endpoints", "PublicDirectoryEndpoints.cs");
const validator = read("backend", "BusinessDirectory.Api", "Listings", "ListingValidator.cs");
const stagedListings = read("backend", "BusinessDirectory.Api", "Listings", "StagedListings.cs");

const staffForm = read("apps", "staff-website", "src", "components", "ListingForm.tsx");
const staffApi = read("apps", "staff-website", "src", "lib", "super-admin-api.ts");
const staffActions = read("apps", "staff-website", "src", "app", "super-admin", "listings", "actions.ts");
const staffEditPage = read("apps", "staff-website", "src", "app", "super-admin", "listings", "[id]", "page.tsx");

// ---------------------------------------------------------------- the owner
test("a new listing cannot carry a managed-by name", () => {
  // Nothing has been bought for a row that does not exist yet.
  assert.match(owner, /value = value with \{ ManagedBy = null \};/);
});

test("an owner without the plan keeps the stored name rather than clearing it", () => {
  assert.match(
    owner,
    /if \(!lockResult\.Value\.Verified\)\s*\{\s*value = value with \{ ManagedBy = lockResult\.Value\.ManagedBy \};/,
    "An unverified save must preserve the stored name. Setting null here would wipe a paying " +
      "owner's contact the next time they edited anything else.",
  );
});

test("the write reads the plan and the stored name together, under the row lock", () => {
  // Both come from LockOwned, so the decision cannot be made against a stale plan.
  assert.match(owner, /e\.is_verified, li\.managed_by/);
});

// ---------------------------------------------------------------- the super admin
test("the super admin writes the name exactly as sent", () => {
  assert.ok(
    !/ManagedBy = value\.ManagedBy \?\? storedManagedBy/.test(superAdmin),
    "The super-admin update must not coalesce to the stored value. Its form carries the field " +
      "now, so a blank box means 'clear it' -- coalescing makes the name impossible to remove.",
  );
  assert.ok(
    !/storedManagedBy/.test(superAdmin),
    "storedManagedBy is no longer read; a leftover would mean the coalesce is creeping back.",
  );
});

test("the super-admin form has the field, prefilled, and can be emptied", () => {
  assert.match(staffForm, /name="managedBy"/);
  assert.match(staffForm, /defaultValue=\{v\.managedBy\}/);
  assert.match(staffEditPage, /managedBy: listing\.managedBy \?\? ""/);
});

test("the form's value reaches the API on every save", () => {
  assert.match(staffActions, /"managedBy",/, 'managedBy must be in the action\'s FIELDS list.');
  assert.match(staffApi, /managedBy: orNull\(input\.managedBy\)/);
  assert.match(staffApi, /managedBy: string;/, "ListingFormInput must carry it.");
});

test("the staff surface can read back what is stored", () => {
  // Without this the form could only ever send a blank, which is the bug one step further on.
  assert.match(staffApi, /managedBy: string \| null;/);
  assert.match(adminListings, /li\.featured_at, li\.managed_by/);
  /* Not `ManagedBy);`: S0046 appended `HasFinancialHistory` after it, so the record's last
     parameter is no longer this one. What matters here is that the field is still carried. */
  assert.match(adminListings, /string\? ManagedBy[,)]/);
});

// ---------------------------------------------------------------- the public page
test("an unverified listing never ships the name to the browser", () => {
  assert.match(
    publicDirectory,
    /CASE WHEN e\.is_verified = 1 THEN li\.managed_by END AS managed_by/,
    "The gate belongs in the SELECT. Hiding it in the renderer would still send it.",
  );
});

// ---------------------------------------------------------------- staging
test("an approved edit carries the name onto the published listing", () => {
  // The apply copies a fixed column list; a field left out of it is silently dropped on approval.
  assert.match(stagedListings, /managed_by/);
});

test("the column's length is stated once and checked", () => {
  assert.match(validator, /MaxManagedByLength = 120/);
  assert.match(staffForm, /maxLength=\{120\}/);
});
