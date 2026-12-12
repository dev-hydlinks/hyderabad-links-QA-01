import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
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
const retention = readFileSync(
  join(root, "backend", "BusinessDirectory.Api", "Listings", "RetainedSubscriptions.cs"),
  "utf8",
);
const migration = readFileSync(
  join(root, "database", "sqlserver", "migrations", "S0046__retained_subscriptions.sql"),
  "utf8",
);

/** Every .cs file under a directory, bin and obj aside. */
function csFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "bin" || entry === "obj") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...csFiles(full));
    else if (entry.endsWith(".cs")) out.push(full);
  }
  return out;
}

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

test("the block lifts only for a caller that acknowledged what the listing carries", () => {
  /* The safeguard was not removed, it was given a key. Without `?acknowledgeFinancialHistory=true`
     the 409 and its counts are exactly what they were, which is what an out-of-date page, a script
     or anybody calling the API by hand still meets. */
  const body = handler();
  assert.match(
    body,
    /hasFinancialHistory && acknowledgeFinancialHistory != true/,
    "the refusal must still fire for anybody who did not acknowledge the history",
  );
  assert.match(
    endpoints,
    /bool\? acknowledgeFinancialHistory = null/,
    "nullable with a default: a missing non-nullable value type is a 400 before the handler runs, " +
      "and not sending this has to mean no rather than bad request (31o)",
  );
  assert.doesNotMatch(
    body,
    /acknowledgeFinancialHistory == true \|\||\|\| acknowledgeFinancialHistory/,
    "the acknowledgement must never be able to stand in for the permission check",
  );
});

test("the acknowledgement is not authorisation", () => {
  // It says the person was told what the listing carries. What may delete a listing is still
  // listings.delete on a super-admin token, read before anything else in the handler.
  const body = handler();
  const gate = body.indexOf("AdminPermissions.ListingsDelete");
  const ack = body.indexOf("acknowledgeFinancialHistory != true");
  assert.ok(gate > 0, "the handler must still check listings.delete");
  assert.ok(gate < ack, "the permission must be checked before the acknowledgement is read");
});

test("the money is lifted out of the cascade before the listing goes", () => {
  const body = handler();
  const retain = body.indexOf("RetainedSubscriptions.RetainForListingAsync");
  const remove = body.indexOf('"DELETE FROM dbo.listings WHERE id = @id"');
  assert.ok(retain > 0, "a listing with financial history must be retained before it is deleted");
  assert.ok(retain < remove, "the retention must happen before the delete, not after");
  assert.match(
    body,
    /RetainForListingAsync\(conn, tx, id, admin\.Id, ct\)/,
    "the retention must share the delete's own transaction, or a rollback leaves a stray copy",
  );

  // Two cascades, and the second is the one that eats the payments. Both have to be defeated.
  assert.match(retention, /INSERT INTO dbo\.retained_subscriptions/);
  assert.match(
    retention,
    /p\.subscription_id = NULL/,
    "nulling the payment's subscription_id is what takes it out of the cascade's reach",
  );
  assert.match(
    retention,
    /p\.retained_subscription_id = m\.retained_id/,
    "a surviving payment must still name the period it paid for",
  );
});

test("the retention copies every column of a subscription that is not pure bookkeeping", () => {
  /* A drift guard. `dbo.subscriptions` has grown twice already -- S0033 added source,
     granted_by_admin_id and grant_reason -- and a column added later that nobody copies would be
     erased by the next delete with nothing to say it had ever existed. */
  const migrations = join(root, "database", "sqlserver", "migrations");
  const schema = readdirSync(migrations)
    .filter((f) => f.endsWith(".sql"))
    .map((f) => readFileSync(join(migrations, f), "utf8"))
    .join("\n");

  const create = /CREATE TABLE dbo\.subscriptions \(([\s\S]*?)\n    \);/.exec(schema)?.[1] ?? "";
  const declared = new Set(
    [...create.matchAll(/^\s{8}(\w+)\s+(?:bigint|nvarchar|varchar|datetimeoffset|int|bit|char)/gm)]
      .map((m) => m[1]),
  );
  for (const m of schema.matchAll(/ALTER TABLE dbo\.subscriptions\s*\n?\s*ADD (\w+)\s/g)) {
    declared.add(m[1]);
  }

  assert.ok(declared.size >= 10, `only found ${declared.size} columns on dbo.subscriptions`);

  /* `updated_at` is the only one deliberately not copied: it records when the live row was last
     touched, and the retention row has `retained_at` for the same question about itself. */
  const notCopied = new Set(["updated_at"]);
  const missing = [...declared].filter(
    (column) => !notCopied.has(column) && !retention.includes(`s.${column}`),
  );
  assert.deepEqual(
    missing,
    [],
    "these columns of dbo.subscriptions would be erased by a delete with no record kept:\n  " +
      missing.join("\n  "),
  );
});

test("nothing anywhere deletes a retained subscription", () => {
  // The one guarantee the table exists to give. The foreign key from subscription_payments is
  // NO ACTION in both directions, and no code may work around it.
  assert.match(
    migration,
    /ON DELETE NO ACTION ON UPDATE NO ACTION/,
    "the payment's link to a retained period must not cascade",
  );
  assert.doesNotMatch(
    migration,
    /REFERENCES dbo\.listings/,
    "the retention table must not depend on the row it outlives",
  );

  const api = join(root, "backend", "BusinessDirectory.Api");
  const offenders = [];
  for (const file of csFiles(api)) {
    const source = readFileSync(file, "utf8");
    if (/DELETE\s+(?:FROM\s+)?(?:\w+\s+)?dbo\.retained_subscriptions/i.test(source)) {
      offenders.push(relative(api, file));
    }
  }
  assert.deepEqual(offenders, [], "these delete retained periods:\n  " + offenders.join("\n  "));
});

test("a delete that overrode the safeguard is logged as its own act", () => {
  const body = handler();
  assert.match(
    body,
    /"listing\.deleted_with_financial_history"/,
    "an override must be findable in the audit log without parsing anybody's JSON",
  );
  assert.match(body, /retainedSubscriptions = retention\.Subscriptions/, "the log must say what was kept");
  assert.match(body, /paymentsRepointed = retention\.PaymentsRepointed/);
  const audit = body.indexOf("AuditLog.WriteAsync");
  const remove = body.indexOf('"DELETE FROM dbo.listings WHERE id = @id"');
  assert.ok(audit < remove, "the audit row must still be written before the row it describes is gone");
});

test("the listing's files leave the bucket, and the ledger hears about it", () => {
  /* They did not, until S0046: a cascade cannot be given an OUTPUT clause, so the storage keys had
     to be read before the delete or they were unrecoverable -- and nobody did. Every photo of every
     deleted listing stayed in R2, paid for and referenced by nothing. */
  const body = handler();
  const collect = body.indexOf("SELECT m.storage_key");
  const remove = body.indexOf('"DELETE FROM dbo.listings WHERE id = @id"');
  const commit = body.indexOf("await tx.CommitAsync(ct)");
  const sweep = body.indexOf("storage.DeleteAsync(key, ct)");

  assert.ok(collect > 0, "the storage keys must be collected");
  assert.ok(collect < remove, "they must be collected before the rows that name them are deleted");
  assert.ok(commit < sweep, "the bytes must go only after the delete has committed");
  assert.match(
    body,
    /li\.id = @id OR li\.staged_for_listing_id = @id/,
    "a staged copy's media belongs to the same listing and must be swept too",
  );
  assert.match(
    body,
    /OwnerMediaEndpoints\.StillReferenced\(db, key, ct\)/,
    "a key a surviving row still names belongs to that row (S0034)",
  );
  assert.match(
    body,
    /MediaBudget\.RecordDeletionAsync\(db, byteSize, ct\)/,
    "the storage ledger must be given the room back, or the cap drifts shut",
  );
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
  assert.match(form, /confirmLabel="Delete Permanently"/, "the confirming button must name the act");
});

test("a paid listing is confirmed by a warning that says what it carries", () => {
  /* Two deletions, so two dialogs. The ordinary one names the listing and what goes with it. The
     other one has to say, before anything is pressed, that this listing has been paid for -- a
     dialog that reads the same either way is how somebody deletes a year of Verified by habit. */
  for (const [name, source] of [["the Listings table", table], ["the listing's own page", detail]]) {
    const at = source.indexOf("deleteListingAction.bind(");
    const form = source.slice(at, source.indexOf("</form>", at));

    assert.match(
      form,
      /listing\.hasFinancialHistory \?/,
      `${name} must choose its dialog from the listing's own financial history`,
    );
    assert.match(
      form,
      /Verified subscription or payment\s*\n?\s*history/,
      `${name}'s warning must say what the listing carries`,
    );
    assert.match(
      form,
      /cannot\s*\n?\s*be\s*\n?\s*undone/,
      `${name}'s warning must say the deletion cannot be undone`,
    );
    assert.match(
      form,
      /payment records are kept|payment\s*\n?\s*records are kept/,
      `${name} must not imply the payment history is being erased, because it is not`,
    );
    assert.match(
      form,
      /name="acknowledgeFinancialHistory"\s*\n?\s*value="true"/,
      `${name} must post the acknowledgement the API asks for`,
    );
  }
});

test("the acknowledgement is only ever sent for a listing that needs it", () => {
  /* It is in the form, on the branch the warning is on, rather than decided in the action: what the
     API is asked for is then exactly what was shown and agreed to. A row with no financial history
     cannot send it at all. */
  for (const [name, source] of [["the Listings table", table], ["the listing's own page", detail]]) {
    const at = source.indexOf("deleteListingAction.bind(");
    const form = source.slice(at, source.indexOf("</form>", at));
    const flags = [...form.matchAll(/name="acknowledgeFinancialHistory"/g)].length;
    assert.equal(flags, 1, `${name} must carry the acknowledgement exactly once, on the warning branch`);
    assert.ok(
      form.indexOf("listing.hasFinancialHistory ?") < form.indexOf('name="acknowledgeFinancialHistory"'),
      `${name} must put the acknowledgement inside the financial-history branch`,
    );
  }

  assert.match(
    actions,
    /formData\.get\("acknowledgeFinancialHistory"\) === "true"/,
    "the action must read the acknowledgement from the form rather than deciding it",
  );
  assert.match(
    actions,
    /deleteListing\(listingId, acknowledged\)/,
    "and pass it through to the API, which is where it is actually enforced",
  );
});

test("the flag the dialog branches on is the condition the API blocks on", () => {
  /* If the page and the handler ever disagreed about what counts as financial history, the page
     would offer a plain confirmation for a listing the API then refuses -- which is the bug this
     whole change came out of. Both read the same pair of EXISTS. */
  const api = readFileSync(
    join(root, "backend", "BusinessDirectory.Api", "Endpoints", "SuperAdminListingEndpoints.cs"),
    "utf8",
  );
  assert.match(api, /bool HasFinancialHistory\);/, "the row DTO must carry the flag");
  assert.match(
    api,
    /EXISTS \(SELECT 1 FROM dbo\.subscriptions s WHERE s\.listing_id = li\.id\)/,
    "the flag must be computed from the subscriptions the delete counts",
  );
  assert.match(
    api,
    /EXISTS \(SELECT 1 FROM dbo\.subscription_payments sp WHERE sp\.listing_id = li\.id\)/,
    "...and from the payments it counts",
  );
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
