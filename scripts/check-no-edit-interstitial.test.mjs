import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Pressing Edit on a live listing opens the editor, not a page about the editor.
 *
 * <b>What was there.</b> A listing on the site is edited on a complete copy of itself (S0034), and
 * the copy used to be arranged by a screen: a card headed "This listing is on the site", a sentence
 * counting what it held, and one button reading "Edit this listing". Every edit any owner ever made
 * started by reading that card and pressing that button -- to be told something the editor then
 * repeated. Removed on the owner's instruction.
 *
 * <b>What replaced it.</b> Two redirects. If a copy exists the editor's address sends you to it; if
 * not, one is taken and you are sent to that. `POST /me/listings/{id}/pending-changes` is
 * idempotent -- it takes the listing's row lock, and returns the existing copy rather than making a
 * second -- which is what makes it safe to do this on the way through.
 *
 * <b>The two rules worth guarding.</b>
 *
 *   * The most-used controls post rather than link. A `<Link>` is prefetched when the pointer
 *     crosses it, and the address that takes a copy would then have taken one for a listing the
 *     owner merely looked at -- which the owner would see as a "changes waiting" banner on a card
 *     they never touched.
 *   * Discarding must not come back to that address. It used to, and with the copy now being taken
 *     on arrival that redirect would have made a fresh copy in the same breath as throwing one
 *     away: the button would have appeared to do nothing at all.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const editor = read("apps", "main-website", "src", "app", "account", "listings", "[id]", "edit", "page.tsx");

/* The code with its commentary removed. These files explain the bug they fixed, so the removed
   screen is necessarily quoted in a comment -- and a test reading the prose would fail on the very
   note that records why the screen went. */
const code = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
const editorCode = code(editor);
const listings = read("apps", "main-website", "src", "app", "account", "listings", "page.tsx");
const actions = read("apps", "main-website", "src", "app", "account", "actions.ts");
const nav = read("apps", "main-website", "src", "components", "account", "ListingNav.tsx");
const owner = read("backend", "BusinessDirectory.Api", "Endpoints", "OwnerListingEndpoints.cs");

test("the interstitial is gone", () => {
  assert.ok(
    !editorCode.includes("This listing is on the site"),
    "The card that stood between Edit and the editor is back.",
  );
  assert.ok(!editorCode.includes("Edit this listing"), "So is its button.");
  assert.ok(
    !editorCode.includes("startChangesAction"),
    "The editor should not offer to start editing: it is the editor.",
  );
});

test("a live listing's editor address resolves to the copy", () => {
  assert.match(editor, /if \(published\) \{/);
  assert.match(
    editor,
    /if \(staged\) \{\s*redirect\(`\/account\/listings\/\$\{staged\.listingId\}\/edit`\);/,
    "An existing copy is opened rather than offered.",
  );
  assert.match(
    editor,
    /const started = await startPendingChanges\(listing\.id\);/,
    "And one is taken when there is none.",
  );
});

test("taking a copy is idempotent, which is what makes that safe", () => {
  // Without this, a refresh or a second render would make a second copy.
  assert.match(
    owner,
    /var existing = await StagedListings\.ForListingAsync\(conn, tx, id, ct\);\s*if \(existing is not null\)/,
    "StartPendingChanges must return the existing copy rather than creating another.",
  );
  // And the row is locked before that look, so two at once queue instead of racing.
  const lockAt = owner.indexOf("var lockResult = await LockOwned(conn, tx, userId, id, ct);");
  const lookAt = owner.indexOf("var existing = await StagedListings.ForListingAsync(conn, tx, id, ct);");
  assert.ok(lockAt !== -1 && lookAt !== -1 && lockAt < lookAt);
});

test("a failure to take the copy is said, not retried silently", () => {
  assert.match(editor, /We could not open this listing for editing/);
});

test("the controls an owner actually presses post rather than link", () => {
  // My Listings: both the card's name and its Edit button, for a live listing with no copy yet.
  const posts = [...listings.matchAll(/startChangesAction\.bind\(null, listing\.id\)/g)];
  assert.equal(posts.length, 2, "Expected the name and the Edit button to post the action.");
  assert.match(listings, /listing\.status === "active" && !listing\.pendingChanges/);

  /* And the per-listing nav row. It sits on the plan screen alone now: Promote and Ads were two
     rows in every listing's navigation until S0044 moved them into the Services section, and both
     routes are redirects there. */
  assert.match(nav, /item\.key === "edit" && editAction \?/);
  assert.match(nav, /editAction\?: \(\) => Promise<void>;/);
});

test("the nav row points at the copy when there is one", () => {
  // The plan screen is the only one left carrying the nav; see the note above.
  for (const screen of ["subscription"]) {
    const page = read("apps", "main-website", "src", "app", "account", "listings", "[id]", screen, "page.tsx");
    assert.match(page, /editAction=\{/, `${screen} must pass the action`);
    assert.match(page, /listing\.pendingChanges \? `\/account\/listings\/\$\{listing\.pendingChanges\.listingId\}\/edit`/,
      `${screen} must send an owner to their copy when one exists`);
  }
});

test("promote and ads are one place now, not two screens per listing", () => {
  /* Both were screens of their own in every listing's navigation, which put a service we sell where
     somebody was editing their phone number. They are panels in the Services section (S0044), and
     the old addresses redirect so a bookmark still works. */
  for (const screen of ["ads", "promote"]) {
    const page = read("apps", "main-website", "src", "app", "account", "listings", "[id]", screen, "page.tsx");
    assert.match(page, /redirect\("\/account\/services"\)/, `${screen} must send an owner to Services`);
    assert.ok(!/ListingNav/.test(page), `${screen} is a redirect and should render nothing`);
  }
  assert.ok(
    !/key: "ads"|key: "promote"/.test(nav),
    "neither may be a row in the per-listing navigation any more",
  );
});

test("discarding does not land on the address that takes a copy", () => {
  assert.ok(
    !/\/account\/listings\/\$\{listingId\}\/edit\?discarded=1/.test(actions),
    "Discarding must not return to the published listing's editor: that address now takes a " +
      "copy, so the discard would be undone by its own redirect.",
  );
  assert.match(actions, /export async function discardChangesAction/);
  assert.match(actions, /\/account\/listings\?done=/);
});

test("the editor no longer reads a discarded flag it can never be sent", () => {
  assert.ok(!/\bdiscarded\b.*\?:/.test(editor) || !editor.includes("discarded?: string"));
});
