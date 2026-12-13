import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Listing management on the admin surface.
 *
 * Two things were added: a search box over the moderation queue, and the ability to correct a
 * listing that is already on the site. The second one crosses a line this project has drawn
 * deliberately and more than once -- an admin reviews what owners submit, and writing listings is
 * super-admin work -- so most of this file is about where the new line is and that it holds.
 *
 * The permission is `listings.edit.moderated`, not a relaxation of `listings.edit`. It corrects
 * facts: a wrong number, a wrong category, a missing address. It cannot rename a business, because
 * a staff rename moves the public web address and leaves a permanent redirect behind it (D62, D65);
 * it cannot write `managed_by`, which is part of what the Verified plan sells; and it cannot change
 * the status, which has four routes of its own and sends the owner a notification.
 *
 * The codes are easy to confuse by eye -- one is a prefix of the other -- so several assertions
 * here are about exactly that.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");
/** C# with its comments gone, so a negative assertion reads the code and not its explanation. */
const csCode = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, "");
/** SQL with both kinds of comment gone, for the same reason. */
const sqlCode = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*--.*$/gm, "");
/** TypeScript and TSX, likewise. */
const tsCode = csCode;

const permissions = read("backend", "BusinessDirectory.Api", "Auth", "AdminPermissions.cs");
const adminApi = read("backend", "BusinessDirectory.Api", "Endpoints", "AdminListingEndpoints.cs");
const superApi = read("backend", "BusinessDirectory.Api", "Endpoints", "SuperAdminListingEndpoints.cs");
const queueQuery = read("backend", "BusinessDirectory.Api", "Listings", "ModerationQueueQuery.cs");
const seed = read("database", "sqlserver", "seeds", "reference", "R003_roles_permissions.sql");
const v0003 = read("database", "sqlserver", "checks", "v0003_smoke.sql");
/* The two screens, not the files that mount them. Both are now rendered on `/admin/listings` and on
   `/super-admin/moderation` -- one implementation, two mounts -- so the bodies these tests read
   moved into `*Screen.tsx` and `page.tsx` became four lines that pass a surface. Reading the mount
   would make every assertion below pass against a file that contains none of the markup. */
const queuePage = read(
  "apps", "staff-website", "src", "app", "admin", "listings", "ModerationQueueScreen.tsx",
);
const detailPage = read(
  "apps", "staff-website", "src", "app", "admin", "listings", "[id]", "ListingDecisionScreen.tsx",
);
const form = read("apps", "staff-website", "src", "app", "admin", "listings", "[id]", "CorrectionForm.tsx");
const actions = read("apps", "staff-website", "src", "app", "admin", "listings", "actions.ts");
const client = read("apps", "staff-website", "src", "lib", "admin-api.ts");
/* The filter rows both Listings pages draw, which is where the hrefs the queue's tabs point at are
   built since the super-admin page started drawing the same two rows. */
const tabs = read("apps", "staff-website", "src", "lib", "listing-tabs.ts");

const CORRECT = "listings.edit.moderated";

// ---------------------------------------------------------------- the permission
test("correcting a listing is its own admin-surface permission", () => {
  assert.match(permissions, /public const string ListingsEditModerated = "listings\.edit\.moderated";/);

  // On the admin surface, and the broad write permissions are not.
  const surface = permissions.match(/AdminSurface =\s*\[([\s\S]*?)\];/)[1];
  assert.match(surface, /ListingsEditModerated/);
  for (const forbidden of ["ListingsEdit,", "ListingsCreate", "ListingsDelete", "ListingsFeature"]) {
    assert.ok(!surface.includes(forbidden), `${forbidden} must not be on the admin surface`);
  }

  const superOnly = permissions.match(/SuperAdminOnly =\s*\[([\s\S]*?)\];/)[1];
  assert.match(superOnly, /ListingsEdit,/);
  assert.ok(!superOnly.includes("ListingsEditModerated"), "the narrow code must not be super-admin only");
});

test("the seed creates the permission and gives it to the admin role only", () => {
  const code = sqlCode(seed);
  assert.match(code, /\('listings\.edit\.moderated',/, "the permission row is not seeded");

  // The admin grant list names it; the three write permissions are still absent from that list.
  const grant = code.match(/JOIN dbo\.permissions p ON p\.code IN \(([\s\S]*?)\)\s*\nWHERE r\.slug = 'admin'/)[1];
  assert.match(grant, /'listings\.edit\.moderated'/);
  for (const forbidden of ["'listings.create'", "'listings.edit'", "'listings.delete'", "'listings.feature'"]) {
    assert.ok(!grant.includes(forbidden), `the admin role must not be granted ${forbidden}`);
  }
});

test("the database check tells the two codes apart", () => {
  /* The set assertion in v0003 would pass if the two were swapped for each other, so the check has
     to name them separately -- and must not do it with a LIKE, because one is a prefix of the
     other and a prefix match would read a correct database as a leak. */
  assert.match(v0003, /p\.code = 'listings\.edit\.moderated'/);
  assert.match(v0003, /p\.code = 'listings\.edit'/);
  const leak = v0003.match(/AND p\.code IN \('admins\.manage'[\s\S]*?\)\)/)[0];
  assert.match(leak, /'listings\.edit'/);
  assert.ok(!/LIKE\s*'listings\.edit/.test(v0003), "a prefix match here would be a false alarm");
});

// ---------------------------------------------------------------- the endpoint
test("the correction route is gated on the narrow permission and nothing else", () => {
  assert.match(adminApi, /group\.MapPut\("\/\{id:long\}", ModeratedEdit\);/);

  const handler = adminApi.match(/private static async Task<IResult> ModeratedEdit\(([\s\S]*?)\n    \/\/ -+ approve/)[1];
  assert.match(handler, /AdminAccess\.Authorize\(admin, AdminPermissions\.ListingsEditModerated\)/);
  // Never the super-admin gate, and never the broad code: Authorize refuses it here anyway, but a
  // handler that asks for it would be a 403 nobody can explain.
  assert.ok(!/AuthorizeSuper/.test(handler));
  assert.ok(!/AdminPermissions\.ListingsEdit\b/.test(csCode(handler)));
});

test("the request cannot carry the name, the status or what the plan sells", () => {
  const record = adminApi.match(/public sealed record ModeratedEditRequest\(([\s\S]*?)\);/)[1];
  /* The field *names*, not a substring search over the whole declaration: `CategorySlug` contains
     "Slug", so looking for the forbidden words inside the text reported a correct record as wrong.
     The first version of this test did exactly that. */
  const fields = [...record.matchAll(/^\s*[\w?<>,\[\] ]+?\s(\w+)\s*,?\s*$/gm)].map((m) => m[1]);
  assert.ok(fields.length >= 7, `the record's fields were not parsed: ${fields.join(", ")}`);

  for (const forbidden of ["Name", "ManagedBy", "Status", "Slug", "FeaturedAt", "LocalitySlug", "CitySlug"]) {
    assert.ok(!fields.includes(forbidden), `${forbidden} must not be a field of the correction request`);
  }
  for (const expected of ["Description", "AddressLine", "Pincode", "PhonePrimary", "PhoneWhatsapp", "WebsiteUrl", "CategorySlug"]) {
    assert.ok(fields.includes(expected), `${expected} should be correctable`);
  }
});

test("the name, the area and the contact name are read from the row, not from the caller", () => {
  const handler = csCode(adminApi).match(/ModeratedEdit\(([\s\S]*?)\n    private static Task<IResult> Approve/)[1];

  // The stored values go into the validator, so UpdateListing writes them back unchanged.
  assert.match(handler, /storedName/);
  assert.match(handler, /storedManagedBy/);
  assert.match(handler, /storedCity/);
  assert.match(handler, /storedLocality/);
  // Nothing on the request is read for any of them.
  assert.ok(!/request\.Name/.test(handler));
  assert.ok(!/request\.ManagedBy/.test(handler));
});

test("a correction does not move the public URL", () => {
  const handler = csCode(adminApi).match(/ModeratedEdit\(([\s\S]*?)\n    private static Task<IResult> Approve/)[1];
  /* RenameByStaffAsync is what writes a URL tombstone and moves the page. The super-admin edit
     calls it; this one must not, or every corrected address would leave a redirect behind. */
  assert.ok(!/RenameByStaffAsync/.test(handler), "a correction must not rename the listing");
  assert.match(superApi, /RenameByStaffAsync/, "the super-admin edit is still the one that renames");
  // And no status is written here: approve, reject, suspend and reinstate own that column.
  assert.ok(!/SET[\s\S]{0,200}status\s*=/.test(handler));
});

test("an archived listing is refused, and a staged copy is not reachable", () => {
  const handler = csCode(adminApi).match(/ModeratedEdit\(([\s\S]*?)\n    private static Task<IResult> Approve/)[1];
  assert.match(handler, /storedStatus == "archived"/);
  // Staged edits and unsaved placeholders are not businesses (S0034); correcting one would write
  // to somebody's proposed next version instead of to the listing on the site.
  assert.match(handler, /staged_for_listing_id IS NULL/);
  assert.match(handler, /is_placeholder = 0/);
  // The row is locked, so a correction and a suspension cannot interleave.
  assert.match(handler, /WITH \(UPDLOCK, HOLDLOCK, ROWLOCK\)/);
});

test("every correction is audited in the same transaction as the change", () => {
  const handler = csCode(adminApi).match(/ModeratedEdit\(([\s\S]*?)\n    private static Task<IResult> Approve/)[1];
  const audit = handler.indexOf("AuditLog.WriteAsync");
  const commit = handler.indexOf("tx.CommitAsync");
  assert.ok(audit > 0, "the correction is not audited");
  assert.ok(commit > audit, "the audit row must be written before the commit, not after");
  assert.match(handler, /"listing\.corrected_by_admin"/);
  /* The field names, not their values: an audit row is read by people, and copying a phone number
     into a second table is not what "what did they change" needs answering with. */
  assert.match(handler, /fields = changed/);
});

// ---------------------------------------------------------------- the search
test("the queue can be searched by name, address or phone, through a parameter", () => {
  assert.match(queueQuery, /string\? Search = null/);
  assert.match(queueQuery, /MaxSearchLength = 80/);

  const sql = adminApi.match(/WITH matches AS \(([\s\S]*?)\n              \),/)[1];
  assert.match(sql, /li\.name LIKE '%' \+ @q \+ '%'/);
  assert.match(sql, /li\.slug LIKE '%' \+ @q \+ '%'/);
  assert.match(sql, /li\.phone_primary LIKE '%' \+ @q \+ '%'/);
  // Parameterised, never concatenated: the term comes from a query string.
  assert.ok(!/\+ q \+|\$"{[^}]*q/.test(sql), "the search term must never be concatenated into the SQL");
  assert.match(adminApi, /new SqlParameter\("q", SqlDbType\.NVarChar, ModerationQueueQuery\.MaxSearchLength\)/);
});

test("a blank search means no search, and an over-long one is trimmed rather than refused", () => {
  const create = queueQuery.match(/var term = search\?\.Trim\(\);([\s\S]*?)return new ModerationQueueQuery/)[1];
  assert.match(create, /term = null;/);
  assert.match(create, /term\[\.\.MaxSearchLength\]/);
});

test("the search travels with the filters and the page number", () => {
  /* A term that vanishes when you change the status filter, or when you turn the page, is a term
     somebody types three times.

     The screen used to build its own tab hrefs, and this read the line that carried the term. That
     rule is `listingFilterHref` in lib/listing-tabs.ts now, shared with the super-admin Listings
     page and asserted against real addresses in listing-tabs.test.mts; what is checked here is that
     this screen still hands it the term. */
  assert.match(queuePage, /listingFilterHref\(paths, state, next\)/);
  assert.match(queuePage, /const state = \{ status, plan: plan \?\? "", q: search \?\? "" \}/);
  assert.match(tabs, /if \(state\.q\) query\.set\("q", state\.q\);/);
  const paging = queuePage.match(/params=\{\{([\s\S]*?)\}\}/)[1];
  assert.match(paging, /q: search/);
  // `plan` was missing from the paging parameters, so page two of Verified Listings showed
  // every plan. Pinned so it cannot come back.
  assert.match(paging, /plan/);
  // And a search that found nothing says so, rather than claiming the queue is empty.
  assert.match(queuePage, /Nothing matches/);
});

// ---------------------------------------------------------------- the screen
test("the form offers no control the API would ignore", () => {
  const code = tsCode(form);
  for (const forbidden of ['name="name"', 'name="managedBy"', 'name="status"', 'name="localitySlug"', 'name="slug"']) {
    assert.ok(!code.includes(forbidden), `the form must not offer ${forbidden}`);
  }
  // It does offer the ones a correction is made of.
  for (const expected of ['name="phonePrimary"', 'name="categorySlug"', 'name="addressLine"', 'name="description"']) {
    assert.ok(code.includes(expected), `the form should offer ${expected}`);
  }
  // And the screen says plainly what it cannot change, rather than leaving somebody to find out.
  assert.match(detailPage, /are not editable here/);
});

test("the form is hidden without the permission, and the API is still the control", () => {
  assert.match(detailPage, /me\.data\.permissions\.includes\(PERMISSION_CORRECT\)/);
  assert.match(client, /export const PERMISSION_CORRECT = "listings\.edit\.moderated";/);
  // Hiding a form is never the control (CLAUDE.md): the action checks nothing itself.
  assert.match(actions, /the API decides whether this admin holds/);
  assert.ok(!/permissions\.includes/.test(actions), "a server action must not decide permissions itself");
});

test("a stored category that is no longer offered is still an option", () => {
  /* Otherwise opening the form on a listing filed under a switched-off category would silently
     re-file the business under whatever happens to be first in the list. */
  assert.match(form, /options\.some\(\(option\) => option\.slug === values\.categorySlug\)/);
  // A listing with no category at all has to be representable too.
  assert.match(form, /Not filed under a category/);
});

test("a saved correction refreshes the public pages it changed", () => {
  const action = actions.match(/export async function correctListingAction\(([\s\S]*?)\n\}/)[1];
  assert.match(action, /revalidatePublicPages\(pagesAffectedBy\(result\.data\)\)/);

  /* Both mounts of the queue, not the literal `/admin/listings` this used to name. The queue is
     rendered on two surfaces now, and they are separate cache entries over the same rows: a
     correction made by a super admin that refreshed only the admin mount would leave their own
     screen showing the old phone number. `bothModerationPaths` is what covers both, and
     `check-staff-parity.test.mjs` pins that every write here uses it. */
  assert.match(action, /bothModerationPaths\(\)/);
  assert.match(action, /bothModerationPaths\("\/" \+ listingId\)/);
  // The client type carries no name either, so the form and the caller agree with the API.
  const type = client.match(/export type ListingCorrection = \{([\s\S]*?)\};/)[1];
  for (const forbidden of ["name", "status", "managedBy"]) {
    assert.ok(!new RegExp(`\\b${forbidden}\\??:`).test(type), `${forbidden} must not be sendable`);
  }
});
