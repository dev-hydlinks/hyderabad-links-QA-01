import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Starting a new listing works for any registered owner, and opens an empty form.
 *
 * Two defects, one flow.
 *
 * <b>Registration.</b> `StartNewListing` derived the owner's business by joining `dbo.listings`,
 * with a comment that a registered owner always has both because onboarding creates the business
 * and the first listing. Owners can delete listings now, so an owner who removed their last one
 * still had a business and matched nothing — and was told "Finish registering your business
 * first." They needed a listing in order to be allowed to create a listing. Against the QA
 * database the old derivation refuses exactly one owner today.
 *
 * <b>Pre-filled name.</b> The placeholder row carries an internal name, and the editor rendered it
 * straight into the name field, so a brand new listing opened with words the owner had not typed.
 * It cannot simply be stored blank: `listings_name_not_blank` requires
 * `LEN(LTRIM(RTRIM(name))) > 0`, which the database check found by failing. The blank belongs in
 * the form, keyed on `is_placeholder` — a fact the server owns, not a `?started=1` that survives a
 * refresh or a shared link.
 *
 * The second half of that rule is the one worth guarding hardest: an *existing* draft must keep its
 * saved name. Blanking by flag is one typo away from blanking everything.
 *
 * Behaviour that needs real rows is in `database/sqlserver/checks/owner_new_listing_start.sql`,
 * which runs the derivation as a SELECT against live data and writes nothing.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const endpoints = readFileSync(
  join(root, "backend", "BusinessDirectory.Api", "Endpoints", "OwnerListingEndpoints.cs"),
  "utf8",
);
const staged = readFileSync(
  join(root, "backend", "BusinessDirectory.Api", "Listings", "StagedListings.cs"),
  "utf8",
);
const editor = readFileSync(
  join(root, "apps", "main-website", "src", "app", "account", "listings", "[id]", "edit", "page.tsx"),
  "utf8",
);
const card = readFileSync(
  join(root, "apps", "main-website", "src", "app", "account", "listings", "page.tsx"),
  "utf8",
);
const form = readFileSync(
  join(root, "apps", "main-website", "src", "components", "ListingForm.tsx"),
  "utf8",
);
const actions = readFileSync(
  join(root, "apps", "main-website", "src", "app", "account", "actions.ts"),
  "utf8",
);

/** Comments explain the old behaviour at length; assertions must not read them. */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*(\/\/|--).*$/gm, "");

function startNewListing() {
  const start = endpoints.indexOf("private static async Task<IResult> StartNewListing(");
  assert.notEqual(start, -1, "StartNewListing has been renamed or removed");
  return stripComments(endpoints.slice(start, start + 6000));
}

test("the business comes from membership, not from owning a listing already", () => {
  const body = startNewListing();

  assert.match(
    body,
    /FROM dbo\.business_members bm\s+WHERE bm\.user_id = @user/,
    "the business must be derived from membership alone",
  );
  assert.doesNotMatch(
    body,
    /FROM dbo\.business_members bm\s+JOIN dbo\.listings/,
    "joining listings here is the bug: an owner with no listings cannot then create one",
  );
});

test("the area is a seed with a fallback, not a requirement", () => {
  const body = startNewListing();
  assert.match(body, /COALESCE\(/, "the area must fall back when the owner has no listing to copy one from");
  assert.match(
    body,
    /SELECT TOP \(1\) lo\.id FROM dbo\.localities lo ORDER BY lo\.id/,
    "the fallback must be deterministic, so two calls agree",
  );
});

test("a missing area is reported rather than left to fail on a NOT NULL column", () => {
  assert.match(
    startNewListing(),
    /IsDBNull\(1\)/,
    "the handler must notice an absent area and say so",
  );
});

test("the placeholder keeps a legal name, because the column refuses a blank one", () => {
  // listings_name_not_blank: LEN(LTRIM(RTRIM(name))) > 0. Storing '' throws on every Start.
  const insert = stripComments(staged);
  assert.doesNotMatch(
    insert,
    /N'',\s*lo\.center/,
    "an empty stored name is not a legal row: the blank belongs in the form, not the column",
  );
});

test("the editor's name field starts empty for a new listing", () => {
  assert.match(
    stripComments(editor),
    /name: listing\.isPlaceholder \? "" : listing\.name,/,
    "a new listing must open with a blank name field rather than the internal placeholder name",
  );
});

test("an existing draft keeps its saved name", () => {
  /* The other half, and the one that matters more: the ternary must fall through to the stored
     name for anything that is not a placeholder. A flag-driven blank is one typo away from
     wiping every draft's name on open. */
  const body = stripComments(editor);
  const match = body.match(/name: listing\.isPlaceholder \? "" : ([^,]+),/);
  assert.ok(match, "the name initial value no longer has the expected shape");
  assert.equal(
    match[1].trim(),
    "listing.name",
    "a listing that is not a placeholder must show its own saved name",
  );
});

test("the new-versus-existing distinction comes from the server, not the URL", () => {
  const body = stripComments(editor);
  assert.doesNotMatch(
    body,
    /started\s*===?\s*["']1["']|searchParams.*\bstarted\b.*\?\s*""/,
    "a query-string flag survives a refresh and a shared link; is_placeholder does not",
  );
  assert.match(body, /listing\.isPlaceholder/, "the editor must read the server's own flag");
});

test("the heading and the card label the state instead of printing the internal name", () => {
  assert.match(
    stripComments(editor),
    /const displayName = listing\.isPlaceholder \? "Your new listing" : listing\.name;/,
    "the heading must not print a name the owner never typed",
  );
  assert.match(
    stripComments(card),
    /listing\.isPlaceholder \? \(/,
    "the listing card must label an unnamed listing rather than print the placeholder name",
  );
});

// ---------------------------------------------------------------- the area is asked for, not assumed

test("a new listing opens with no area chosen", () => {
  /* The row carries one from the moment it is created -- locality_id is NOT NULL -- but that seed
     is a placeholder for the column, not an answer. Shown as the owner's, it is a wrong area
     submitted by somebody who was never asked. */
  assert.match(
    stripComments(editor),
    /localitySlug: listing\.isPlaceholder \? "" : listing\.localitySlug,/,
    "a new listing must open with the area unselected",
  );
});

test("an existing draft keeps the area it was saved with", () => {
  const match = stripComments(editor).match(/localitySlug: listing\.isPlaceholder \? "" : ([^,]+),/);
  assert.ok(match, "the area initial value no longer has the expected shape");
  assert.equal(
    match[1].trim(),
    "listing.localitySlug",
    "resuming a draft must not reset its area to the placeholder",
  );
});

test("the area selector starts on nothing, so a seeded area cannot be saved by accident", () => {
  /* It was a `<select>` with an empty `<option>` and `required`. It is a `SearchableSelect` now --
     typeable, and able to say "not listed" -- so the guarantee is stated against that control
     instead of against markup it no longer has: it starts on no value and shows a prompt rather
     than the first area in the list.

     The browser-side half is a convenience either way. The control that matters is the server, and
     it is asserted in the next test: a listing nobody has saved yet must name an area. */
  const body = stripComments(form);
  assert.match(body, /name="localitySlug"/);
  assert.match(body, /placeholder="Start typing your area"/, "the selector must begin empty");
  assert.match(body, /defaultValue=\{v\.localitySlug \?\? ""\}/, "and on no value, not on the first area");
});

test("the first save of a new listing must name an area", () => {
  /* The client-side `required` is a convenience and can be bypassed. The server is the control:
     an ordinary edit may omit the area and keep the one it has, but a listing nobody has saved yet
     has nothing worth keeping, so omitting it there would silently preserve the seed. */
  assert.match(
    stripComments(endpoints),
    /requireLocality: lockResult\.Value\.IsPlaceholder/,
    "the save must require an area for a listing that has never been saved",
  );
  /* Not anchored to the end of the tuple. It was `bool IsPlaceholder\)\?> LockOwned` and broke the
     day S0041 added `Verified` and `ManagedBy` after it -- a true failure about nothing, because
     what this test is for is that the flag is reported at all. The bounded gap keeps it reading the
     same tuple rather than two unrelated matches. */
  assert.match(
    stripComments(endpoints),
    /bool Staged, bool IsPlaceholder[\s\S]{0,160}?\)\?> LockOwned/,
    "LockOwned must report whether the row has ever been saved, or the rule above cannot be applied",
  );
});

test("the completion list does not call the area done before it is chosen", () => {
  // It read `listing.localityName` -- the seeded area has a name, so this showed done immediately.
  assert.match(
    stripComments(editor),
    /\{ label: "area", done: filled\(shown\.localitySlug\) \}/,
    "the area is only done once the owner has chosen it",
  );
});

// ---------------------------------------------------------------- the workflow is in the address

test("Start opens the creation route, not the edit route", () => {
  /* The sidebar marks the item whose href is the longest prefix of the path, and
     /account/listings/123/edit has exactly one prefix in that list: /account/listings. So pressing
     Start opened the editor and jumped the sidebar to My Listings, in the middle of creating
     something. The nav was reading the URL correctly; the URL was describing the wrong workflow.

     The behaviour of the rule itself is asserted properly in account-nav.test.mts against the real
     function. What is pinned here is the redirect that puts the owner on the right path in the
     first place -- the half that would regress silently, because the nav would still be right. */
  assert.match(
    stripComments(actions),
    /\/account\/listings\/new\/\$\{result\.data\.id\}\?started=1/,
    "Start must open /account/listings/new/{id}, or the sidebar jumps to My Listings",
  );
});

test("the creation route renders the same editor rather than a copy of it", () => {
  /* One editor, one set of forms, one place to fix any of them. A second implementation is how the
     two drift until a bug is fixed in whichever one the reporter was not using. */
  const page = readFileSync(
    join(root, "apps", "main-website", "src", "app", "account", "listings", "new", "[id]", "page.tsx"),
    "utf8",
  );
  assert.match(
    page,
    /export \{ default \} from "\.\.\/\.\.\/\[id\]\/edit\/page"/,
    "the creation route must re-export the editor, not reimplement it",
  );
});

test("submitting a draft for review ends on My Listings", () => {
  /* The one navigation the creation workflow should make. A staged copy is excluded on purpose:
     that is an edit to a listing already on the site, and its message says the public page has not
     changed -- which the listings page does not say. */
  const body = stripComments(actions);
  assert.match(
    body,
    /if \(submitted && !isStagedCopy\) \{\s*redirect\("\/account\/listings\?submitted=1"\);/,
    "a submitted draft must end on the listings page",
  );
});

test("saving a draft navigates nowhere", () => {
  /* saveListingAction returns state for an existing listing, so a save and a validation error both
     leave the owner exactly where they were. If this ever grew a redirect, saving would throw the
     owner out of the workflow mid-edit -- which is the complaint this whole change answers. */
  const body = stripComments(actions);
  const save = body.slice(body.indexOf("export async function saveListingAction"));
  const end = save.indexOf("\nexport async function");
  const inSave = save.slice(0, end === -1 ? save.length : end);

  const redirects = [...inSave.matchAll(/redirect\(/g)].length;
  assert.equal(
    redirects,
    2,
    "saveListingAction should redirect in exactly two places: the create-from-blank path and a " +
      "submitted draft. A third means an ordinary save navigates, which it must not",
  );
});
