import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Deleting a listing as a super admin: who may, what it asks first, and what it keeps.
 *
 * Delete already existed on a listing's own page. What is new is the same control in a row of the
 * Listings table, which is where somebody working through a list of hundreds actually is — and a
 * destructive control reached from a table of rows that look alike is the one most worth pinning
 * down. Four separate things, each easy on its own:
 *
 *   - <b>Authorisation is the API's, and it is super-admin-only.</b> `listings.delete` is in
 *     `AdminPermissions.SuperAdminOnly`, which `AuthorizeSuper` requires *and* `Authorize` refuses:
 *     an administrator holding every admin permission there is cannot delete a listing, and an
 *     admin token fails audience validation before the handler runs. Owner and customer tokens
 *     cannot reach the route at all. The hidden column is presentation, never the control
 *     (CLAUDE.md).
 *   - <b>Nothing is deleted on one click.</b> Both call sites go through `<ConfirmButton>`, which
 *     names the listing. `check-staff-confirmations.test.mjs` enforces that for every destructive
 *     control on the site; this file adds that the table's button carries the listing's own name.
 *   - <b>Money is not erasable.</b> A listing carrying a subscription or a payment is refused with
 *     409 and the counts, because every table pointing at a listing cascades and a financial record
 *     must not vanish with it. Archive is what that case is for.
 *   - <b>The record of the deletion outlives the listing.</b> The audit row is written first and in
 *     the same transaction, and the public address gets a tombstone so a printed URL redirects
 *     instead of 404ing.
 *
 * <b>Why a source check.</b> Whether the SQL deletes the right rows needs a real database, and the
 * .NET suite is hermetic by design — the same reasoning as `check-listing-deletion.test.mjs`, which
 * does this for the *owner's* own delete. What can run in CI is that the arrangement is still
 * there.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const endpoints = readFileSync(
  join(root, "backend", "BusinessDirectory.Api", "Endpoints", "SuperAdminListingEndpoints.cs"),
  "utf8",
);
const permissions = readFileSync(
  join(root, "backend", "BusinessDirectory.Api", "Auth", "AdminPermissions.cs"),
  "utf8",
);
const access = readFileSync(join(root, "backend", "BusinessDirectory.Api", "Auth", "AdminAccess.cs"), "utf8");
const staff = join(root, "apps", "staff-website", "src");
const actions = readFileSync(join(staff, "app", "super-admin", "listings", "actions.ts"), "utf8");
const table = readFileSync(join(staff, "app", "super-admin", "listings", "page.tsx"), "utf8");
const detail = readFileSync(join(staff, "app", "super-admin", "listings", "[id]", "page.tsx"), "utf8");
const notFound = readFileSync(join(staff, "app", "super-admin", "listings", "[id]", "not-found.tsx"), "utf8");

/** The Delete handler's body. */
function handler() {
  const start = endpoints.indexOf("private static async Task<IResult> Delete(");
  assert.notEqual(start, -1, "the Delete handler has been renamed or removed");
  return endpoints.slice(start);
}

// ------------------------------------------------------------------ the API
test("the route is a DELETE on the super-admin surface", () => {
  assert.match(
    endpoints,
    /group\.MapDelete\("\/\{id:long\}", Delete\)/,
    "the super-admin surface must expose DELETE /api/v1/super-admin/listings/{id}",
  );
});

test("deleting is gated on listings.delete, and that permission is super-admin-only", () => {
  assert.match(
    handler(),
    /Gate\(principal, db, AdminPermissions\.ListingsDelete, ct\)/,
    "Delete must gate on AdminPermissions.ListingsDelete",
  );
  assert.match(
    endpoints,
    /AdminAccess\.AuthorizeSuper\(admin, permission\)/,
    "the gate must use AuthorizeSuper, which validates against the super-admin surface",
  );
  // The permission is on the super-admin list, so AuthorizeSuper accepts it...
  assert.match(
    permissions,
    /SuperAdminOnly\s*=\s*\[[^\]]*ListingsDelete/s,
    "listings.delete must be in AdminPermissions.SuperAdminOnly",
  );
  // ...and `Authorize`, the admin-surface gate, refuses anything on that list.
  assert.match(
    access,
    /AdminPermissions\.SuperAdminOnly\.Contains\(permission\)/,
    "AuthorizeSuper must require the permission to be on the super-admin list",
  );
});

test("a refusal is a 403, and an unauthenticated caller a 401", () => {
  assert.match(access, /Status403Forbidden/, "a caller without the permission must get 403");
  assert.match(handler(), /Results\.Unauthorized\(\)/, "no identity at all must be 401");
});

test("money blocks the delete, with the counts and a way forward", () => {
  const body = handler();
  assert.match(body, /FROM dbo\.subscriptions s WHERE s\.listing_id = li\.id/);
  assert.match(body, /FROM dbo\.subscription_payments p WHERE p\.listing_id = li\.id/);
  assert.match(body, /subscriptions > 0 \|\| payments > 0/);
  assert.match(body, /Status409Conflict/, "a listing with payment history must be refused with 409");
  assert.match(body, /Archive it instead/, "the refusal must name the thing to do instead");
});

test("the refusal arrives as words on the screen, not as 'Something went wrong'", () => {
  /* It did not, for as long as this screen has existed. `DeleteBlockedDto` serialises to
     `{"message": ...}`, and `toFailure` in the staff clients read a ProblemDetails `detail` and a
     validation `errors` map and nothing else -- so the sentence above, the one thing that tells a
     super admin what to do instead, was dropped on arrival and replaced with the generic one. The
     endpoint was right, the test above passed, and the person pressing Delete learned nothing.
     See scripts/check-staff-error-messages.test.mjs for the client's side of this. */
  const client = readFileSync(join(staff, "lib", "super-admin-api.ts"), "utf8");
  assert.match(
    client,
    /typeof body\.message === "string"/,
    "the client must read a { message } body, or this endpoint's 409 cannot be shown",
  );
  assert.doesNotMatch(
    client.slice(client.indexOf("async function toFailure")),
    /let message = "Something went wrong/,
    "a failure with no message must be described by its status, not by one sentence for all of them",
  );
});

test("a listing that is not there is a 404 rather than a silent success", () => {
  assert.match(handler(), /Results\.NotFound\(\)/);
});

test("the audit row is written before the delete and in the same transaction", () => {
  const body = handler();
  const audit = body.indexOf('"listing.deleted_by_super_admin"');
  const remove = body.indexOf('"DELETE FROM dbo.listings WHERE id = @id"');
  assert.ok(audit > 0, "the deletion must be written to the audit log");
  assert.ok(remove > 0, "the listing must actually be deleted");
  assert.ok(audit < remove, "the audit row must be written before the row it describes is removed");
  assert.match(body, /AuditLog\.WriteAsync\(\s*conn, tx,/, "the audit row must share the delete's transaction");
  assert.match(body, /await tx\.CommitAsync\(ct\)/);
});

test("the deleted address is given somewhere to go, and nothing is orphaned", () => {
  const body = handler();
  assert.match(body, /UrlTombstones\.RecordListingDeletionAsync/, "a deleted URL must redirect, not 404");
  assert.match(body, /ListingSeoOverrides\.DeleteForListingAsync/, "the listing's SEO overrides go with it");
  assert.match(body, /DELETE FROM dbo\.listings WHERE staged_for_listing_id = @id/, "a staged copy goes too");
});

// ------------------------------------------------------------------ the screens
test("both surfaces offer Delete, and only to an account holding the permission", () => {
  for (const [name, source] of [["the Listings table", table], ["the listing's own page", detail]]) {
    assert.match(
      source,
      /PERMISSION_LISTINGS_DELETE/,
      `${name} must decide whether to show Delete from listings.delete`,
    );
    assert.match(source, /deleteListingAction/, `${name} must submit to deleteListingAction`);
  }
  assert.match(
    table,
    /mayRemove \? \(\s*<th/,
    "the table's Remove column must be absent for an account that cannot delete",
  );
});

test("the table's confirmation names the listing it is about to delete", () => {
  const at = table.indexOf("deleteListingAction.bind(");
  assert.ok(at > 0);
  const form = table.slice(at, table.indexOf("</form>", at));
  assert.match(form, /<ConfirmButton/, "the table's Delete must go through ConfirmButton");
  assert.match(form, /subject=\{listing\.name\}/, "the dialog must name the listing, not say 'this item'");
  assert.match(form, /confirmLabel="Delete for good"/, "the confirming button must name the act");
});

test("deleting from a row comes back to the same row's list, and only to this site", () => {
  const at = table.indexOf("deleteListingAction.bind(");
  const form = table.slice(at, table.indexOf("</form>", at));
  assert.match(form, /name="returnTo" value=\{returnTo\}/, "the row must say where to go back to");
  assert.match(
    actions,
    /raw\.startsWith\("\/"\) && !raw\.startsWith\("\/\/"\)/,
    "a returnTo read from a form must be refused unless it is a path on this site",
  );
});

test("the action refreshes the table and never returns to the deleted listing", () => {
  const body = actions.slice(actions.indexOf("export async function deleteListingAction"));
  const next = body.indexOf("export async function", 10);
  const own = next === -1 ? body : body.slice(0, next);
  assert.match(own, /revalidatePath\("\/super-admin\/listings"\)/, "the table must be refreshed");
  assert.match(own, /revalidatePublicPages\(pagesAffectedBy\(listing\)\)/, "the public pages must be refreshed");
  assert.doesNotMatch(
    own,
    /redirect\(`\/super-admin\/listings\/\$\{listingId\}\?done=/,
    "it must not redirect to the page of the listing it just deleted",
  );
});

test("a second delete of the same listing is explained rather than reported as a fault", () => {
  const body = actions.slice(actions.indexOf("export async function deleteListingAction"));
  assert.match(body, /result\.status === 404/, "an already-deleted listing must be recognised");
  assert.match(body, /already gone/, "and said in words, not as 'Something went wrong'");
});

test("the detail page has a not-found screen, for an id that has been deleted or mistyped", () => {
  assert.match(detail, /notFound\(\)/);
  assert.match(notFound, /export default function ListingNotFound/);
  assert.match(notFound, /\/super-admin\/listings/, "it must offer the way back to the table");
});

test("the detail page's failure state says what failed, instead of only 'Something went wrong'", () => {
  assert.match(detail, /function ListingUnavailable/);
  assert.match(detail, /HTTP \$\{status\}/, "the status is the detail that makes a report actionable");
  assert.match(detail, /Try again/, "and there must be a way to retry");
});
