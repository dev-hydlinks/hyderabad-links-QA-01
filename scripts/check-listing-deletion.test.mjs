import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Deleting a listing is authorised by the token, confirmed before it happens, and keeps the
 * records an owner is not entitled to erase.
 *
 * Three separate things, pinned together because each one on its own is easy to get right and the
 * combination is what makes the feature safe:
 *
 *   - <b>Ownership comes from the token, never the id.</b> The path names a row; it proves nothing
 *     about who is asking. The lookup joins `business_members` on the caller's own user id, so
 *     another owner's listing simply does not match.
 *   - <b>Nothing is deleted on one click.</b> The card asks first, in words that differ for a
 *     draft nobody has seen and a listing that is on the directory.
 *   - <b>Money is not the owner's to erase.</b> A listing carrying a subscription or a payment is
 *     archived rather than removed: `status = 'archived'` is unreachable by every public query, so
 *     it leaves the site exactly as a delete would, while the financial rows stay.
 *
 * <b>Why a source check.</b> Whether the SQL deletes the right rows needs a real database, and the
 * .NET suite is hermetic by design. That behaviour is asserted in
 * `database/sqlserver/checks/owner_listing_delete.sql`, which is run by hand against a chosen
 * target. What can run in CI is that the arrangement is still there.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const endpoints = readFileSync(
  join(root, "backend", "BusinessDirectory.Api", "Endpoints", "OwnerListingEndpoints.cs"),
  "utf8",
);
const button = readFileSync(
  join(root, "apps", "main-website", "src", "components", "account", "DeleteListingButton.tsx"),
  "utf8",
);
const card = readFileSync(
  join(root, "apps", "main-website", "src", "app", "account", "listings", "page.tsx"),
  "utf8",
);

/** The DeleteOwned handler body. */
function handler() {
  const start = endpoints.indexOf("private static async Task<IResult> DeleteOwned(");
  assert.notEqual(start, -1, "DeleteOwned has been renamed or removed");
  const end = endpoints.indexOf("\n    /// <summary>One listing, on its own connection", start);
  return endpoints.slice(start, end === -1 ? start + 8000 : end);
}

test("the route exists and is a DELETE on the owner's own listing", () => {
  assert.match(
    endpoints,
    /group\.MapDelete\("\/\{id:long\}", DeleteOwned\)/,
    "the owner surface must expose DELETE /api/v1/me/listings/{id}",
  );
});

test("ownership is established from the token, not from the id in the path", () => {
  const body = handler();

  assert.match(
    body,
    /TryGetUserId\(principal, out var userId\)/,
    "the caller's identity must come from the token",
  );
  assert.match(
    body,
    /JOIN dbo\.business_members bm ON bm\.business_id = li\.business_id AND bm\.user_id = @user/,
    "the lookup must join business_members on the caller, so another owner's listing cannot match",
  );
  assert.match(
    body,
    /find\.Parameters\.AddWithValue\("user", userId\)/,
    "the membership check must be parameterised with the token's user id",
  );
});

test("a listing that is not the caller's is indistinguishable from one that does not exist", () => {
  // 404 rather than 403: an owner has no business learning that another owner's id is real.
  assert.match(
    handler(),
    /return Results\.NotFound\(\);/,
    "a listing the caller does not own must answer 404",
  );
});

test("the delete runs in a transaction and locks the row it read", () => {
  const body = handler();
  assert.match(body, /BeginSqlTransactionAsync/, "the delete must be transactional");
  assert.match(body, /WITH \(UPDLOCK, HOLDLOCK, ROWLOCK\)/, "the row must be locked as it is read");
  assert.match(body, /await tx\.CommitAsync\(ct\)/, "the transaction must be committed");
});

test("a listing with a subscription or a payment is archived, not deleted", () => {
  const body = handler();
  assert.match(
    body,
    /FROM dbo\.subscriptions s WHERE s\.listing_id = li\.id/,
    "the handler must look for subscriptions before deciding",
  );
  assert.match(
    body,
    /FROM dbo\.subscription_payments p WHERE p\.listing_id = li\.id/,
    "the handler must look for payments before deciding",
  );
  assert.match(
    body,
    /SET status = 'archived'/,
    "the records-kept path must archive, which every public query already excludes",
  );
});

test("the staged copy goes with the listing", () => {
  // staged_for_listing_id carries no foreign key -- SQL Server cannot cascade a self-reference --
  // so this is maintained in the two places that delete a listing, or the copy survives as a draft
  // nothing points at.
  assert.match(
    handler(),
    /DELETE FROM dbo\.listings WHERE staged_for_listing_id = @id/,
    "deleting a listing must take its staged copy with it",
  );
});

test("the delete is written to the audit log before it happens", () => {
  const body = handler();
  const audit = body.indexOf("WriteAudit(");
  const remove = body.search(/DELETE FROM dbo\.listings WHERE id = @id|SET status = 'archived'/);
  assert.notEqual(audit, -1, "the delete must be audited");
  assert.ok(
    audit < remove,
    "the audit row must be written before the change, so a failed delete cannot leave the log " +
      "missing an entry -- the whole transaction goes instead",
  );
});

test("the card asks before deleting, in the words each case needs", () => {
  assert.match(button, /window\.confirm\(/, "deletion must not happen on a single click");
  assert.match(
    button,
    /Delete this draft\? This will permanently delete your unfinished listing\. This action cannot be undone\./,
    "the draft wording must be exact",
  );
  assert.match(
    button,
    /Delete this listing\? This will remove the listing from HyderabadLinks\. This action cannot be undone\./,
    "the published wording must be exact",
  );
  assert.match(button, /event\.preventDefault\(\)/, "declining the dialog must cancel the submit");
});

test("the control disables itself while the delete is in flight", () => {
  // A second click would send a second request; the second answers 404, but the owner should not
  // be able to produce it in the first place.
  assert.match(button, /disabled=\{pending\}/, "the button must disable while pending");
});

test("the card labels a draft and a live listing differently", () => {
  assert.match(button, /isDraft \? "Delete draft" : "Delete listing"/, "the label must follow the state");
  assert.match(
    card,
    /isDraft=\{listing\.isPlaceholder \|\| listing\.status === "draft"\}/,
    "an unsaved placeholder counts as a draft: nobody has seen it",
  );
});

/* ------------------------------------------------------------------ the SEO overrides go too
 *
 * `dbo.page_meta` addresses a page by entity_type + entity_id (S0021). That polymorphic key is why
 * one table serves listings, categories, localities and static pages -- and why it carries no
 * foreign key to `dbo.listings` and the database cannot cascade it. So, exactly like
 * `staged_for_listing_id` above, the relationship is maintained in the two places that delete a
 * listing, and this is what fails when a third one is added without it.
 *
 * What it costs to forget: S0036 gave every override an `is_active` flag that backfills to 1, so an
 * orphan goes on being reported by the admin SEO screen as a live configuration for a listing
 * nobody can open, and `page_meta_not_empty` guarantees it holds a real title, description or
 * `noindex` rather than nothing.
 */

const superAdminEndpoints = readFileSync(
  join(root, "backend", "BusinessDirectory.Api", "Endpoints", "SuperAdminListingEndpoints.cs"),
  "utf8",
);
const seoOverrides = readFileSync(
  join(root, "backend", "BusinessDirectory.Api", "Listings", "ListingSeoOverrides.cs"),
  "utf8",
);

test("the helper deletes a listing's overrides and its staged copies' overrides", () => {
  assert.match(
    seoOverrides,
    /DELETE FROM dbo\.page_meta/,
    "the helper must delete from page_meta",
  );
  assert.match(
    seoOverrides,
    /entity_type = 'listing'/,
    "it must only touch listing rows -- a category or locality override shares the table",
  );
  assert.match(
    seoOverrides,
    /entity_id IN \(SELECT id FROM dbo\.listings\s+WHERE staged_for_listing_id = @id\)/,
    "a staged copy's own overrides must go with it",
  );
  assert.match(
    seoOverrides,
    /SqlTransaction tx/,
    "it must run in the caller's transaction, so a failed delete takes the cleanup with it",
  );
});

test("both delete paths clean up the overrides, before the staged copies are gone", () => {
  for (const [name, body] of [
    ["the owner's delete", handler()],
    ["the super admin's delete", superAdminEndpoints],
  ]) {
    const cleanup = body.indexOf("ListingSeoOverrides.DeleteForListingAsync");
    assert.notEqual(
      cleanup,
      -1,
      `${name} must take the listing's SEO overrides with it`,
    );

    /* Order matters, and not cosmetically: the helper finds the staged copies through
       `staged_for_listing_id`, so run after the staged delete it would find none and leave their
       overrides behind. */
    const staged = body.indexOf("DELETE FROM dbo.listings WHERE staged_for_listing_id = @id");
    assert.notEqual(staged, -1, `${name} must delete the staged copies`);
    assert.ok(
      cleanup < staged,
      `in ${name} the override cleanup must run before the staged copies are deleted, or the ` +
        "staged copies' own overrides can no longer be found",
    );
  }
});

test("archiving keeps the overrides, because it keeps the listing", () => {
  /* The owner's records-kept path and the super admin's Archive both leave the row in place, so
     its overrides are still about something that exists. Only the hard-delete branch cleans up --
     this pins that the cleanup was not pasted next to the archive UPDATE by mistake. */
  const body = handler();
  const archive = body.indexOf("SET status = 'archived'");
  const cleanup = body.indexOf("ListingSeoOverrides.DeleteForListingAsync");
  assert.notEqual(archive, -1, "the archive branch must still exist");
  assert.ok(
    archive < cleanup,
    "the override cleanup belongs on the delete branch, which comes after the archive branch " +
      "returns",
  );
});
