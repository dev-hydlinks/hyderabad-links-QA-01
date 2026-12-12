import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Approving an owner's edit must refresh every page it changed -- including the one it moved.
 *
 * <b>What was wrong.</b> `POST /admin/listing-changes/{id}/approve` answered 204, so the only thing
 * the caller had to work from was the URL the compare screen happened to be showing. It passed that
 * to `reviewPages`, which asks for the listing's page and the homepage. Search, the category page
 * and both area pages all list the listing and all show details an edit can change; none of them
 * was refreshed. The listing and the super-admin equivalents of this action had used
 * `pagesAffectedBy` for exactly that reason since the day it was written.
 *
 * <b>Why it is worse than one stale page.</b> `StagedListings.ApproveAsync` replaces
 * `listing_categories` along with everything else, so an approved edit can change the business's
 * canonical URL. A 204 could not say that it had. The one page the caller did refresh was therefore
 * the *old* address -- which had just become a redirect -- while the new address, never rendered,
 * was the only one a visitor would now reach.
 *
 * So two things are pinned here: the endpoint returns the listing as it now stands, and the caller
 * refreshes the pages that listing affects plus the address it used to live at.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const endpoint = read("backend", "BusinessDirectory.Api", "Endpoints", "AdminPendingChangeEndpoints.cs");
const client = read("apps", "staff-website", "src", "lib", "admin-api.ts");
const action = read("apps", "staff-website", "src", "app", "admin", "listing-changes", "actions.ts");
const revalidate = read("apps", "staff-website", "src", "lib", "revalidate.ts");

test("approve answers with the listing, read inside the same transaction", () => {
  assert.match(
    endpoint,
    /var dto = await AdminListingEndpoints\.LoadDetail\(conn, tx, listingId, ct\);/,
    "The published listing must be read inside the transaction that applied the edit, so the " +
      "body describes what was committed rather than a later state.",
  );
  assert.match(endpoint, /return dto is null \? Results\.NoContent\(\) : Results\.Ok\(dto\);/);
});

test("the read happens before the commit, not after", () => {
  const readAt = endpoint.indexOf("var dto = await AdminListingEndpoints.LoadDetail(conn, tx, listingId, ct);");
  const commitAt = endpoint.indexOf("await tx.CommitAsync(ct);", readAt === -1 ? 0 : readAt - 2000);
  assert.ok(readAt !== -1 && commitAt !== -1 && readAt < commitAt,
    "LoadDetail takes the transaction, so it has to run before the commit.");
});

test("the client expects a listing rather than nothing", () => {
  assert.match(
    client,
    /export const approveListingChanges = \(listingId: number\) =>\s*authed<AdminListing>/,
    "A void here is what made the caller guess at the pages to refresh.",
  );
});

test("the action refreshes from the returned listing, not from the old URL", () => {
  assert.match(action, /approvedChangePages\(approved\.data, listingUrl\)/);
  /* The call, not the word: the comment above it necessarily names the function it replaced, and
     a test that read the prose would fail on its own explanation. */
  assert.ok(
    !/reviewPages\(/.test(action),
    "reviewPages is the review-decision set (the listing page and home). An approved *edit* " +
      "changes the lists the listing appears on too, which is what pagesAffectedBy covers.",
  );
  assert.ok(
    !/import \{[^}]*reviewPages[^}]*\}/.test(action),
    "reviewPages should no longer be imported here.",
  );
});

test("a refusal still refreshes nothing", () => {
  // Rejecting leaves the published listing exactly as it was; that is the point of staging.
  assert.match(action, /if \(approved\?\.ok\) \{/);
});

test("the helper covers the new address and the old one", () => {
  assert.match(revalidate, /export function approvedChangePages\(/);
  assert.match(revalidate, /const moved = previousUrl !== null && previousUrl !== listing\.url;/);
  assert.match(revalidate, /\.\.\.pagesAffectedBy\(listing\), moved \? previousUrl : null/);
});
