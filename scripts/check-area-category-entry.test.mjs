import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Choosing an area or a category in the listing editor: searchable, and answerable.
 *
 * <b>What was wrong.</b> Both were plain `<select>`s. A `<select>` cannot be typed into, so finding
 * one area among 103 or one trade among 158 meant scrolling -- and when the right answer was not in
 * the list at all there was nothing to do but pick something wrong, which is how a directory fills
 * up with businesses filed under "Other". The same searchable control with a "not listed" answer
 * has been on `/onboarding` since it was built. This was the screen it was missing from, and it is
 * the screen an owner uses for the rest of the listing's life.
 *
 * <b>Autocomplete and select, which is the rule now.</b> The owner types, matching options appear,
 * and they choose one. Only something already in the directory can be saved. The listing editor's
 * "not listed" row is gone: it recorded a taxonomy request and then refused the save anyway, which
 * is the worst of both, and an existing listing has a public address built from its category and
 * its area so it cannot wait in limbo for a new taxonomy row. Nothing is created automatically.
 * `/onboarding` still offers that path, because a business with no listing yet has nothing to lose
 * by waiting -- so the two screens are asserted separately here, on purpose.
 *
 * <b>The sentinel rule, which still holds.</b> `OTHER_VALUE` is not a slug and must never reach the
 * API as one. It is declared in `lib/searchable-other.ts` rather than beside the component, because
 * importing it from a `"use client"` module gave the server action a client reference instead of
 * the string: the comparison was never true and `__other__` was sent to the API as an area slug,
 * which answered "Unknown area". The editor no longer renders the row that produces it, but a stale
 * tab or a hand-made post still can, so the refusal stays and so does this assertion.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, "");

const form = stripComments(read("apps", "main-website", "src", "components", "ListingForm.tsx"));
const actions = stripComments(read("apps", "main-website", "src", "app", "account", "actions.ts"));
const sentinel = read("apps", "main-website", "src", "lib", "searchable-other.ts");
const selector = stripComments(
  read("apps", "main-website", "src", "components", "account", "SearchableSelect.tsx"),
);
const onboarding = stripComments(
  read("apps", "main-website", "src", "app", "onboarding", "OnboardingForm.tsx"),
);

test("both selectors are searchable", () => {
  assert.match(form, /<SearchableSelect/);
  assert.ok(!/<select/.test(form), "a plain select is back in the listing form");
  assert.match(form, /name="categorySlug"/);
  assert.match(form, /name="localitySlug"/);
});

test("the listing editor offers no answer that is not in the list", () => {
  assert.ok(
    !/otherLabel/.test(form),
    "The listing editor must not offer a 'not listed' row: it would post OTHER_VALUE and queue a " +
      "taxonomy request this screen no longer makes.",
  );
  assert.ok(!/otherName/.test(form), "and so no text box behind one");
});

test("onboarding keeps its 'not listed' path, which was not the screen being changed", () => {
  assert.match(onboarding, /otherLabel="My area is not listed"/);
  assert.match(onboarding, /otherLabel="My category is not listed"/);
});

test("typing filters the options, case-insensitively, on the label and the hint", () => {
  assert.match(selector, /const needle = query\.trim\(\)\.toLowerCase\(\)/);
  assert.match(selector, /option\.label\.toLowerCase\(\)\.includes\(needle\)/);
  assert.match(
    selector,
    /\(option\.hint \?\? ""\)\.toLowerCase\(\)\.includes\(needle\)/,
    "the hint carries the parent category and the city, so typing either must find its children",
  );
});

test("choosing a suggestion stores its slug, and the owner reads its name", () => {
  // The hidden input is what the form posts; the visible box carries the label.
  assert.match(selector, /<input type="hidden" name=\{name\} value=\{value\} \/>/);
  assert.match(selector, /setValue\(option\.value\)/);
  assert.match(selector, /setQuery\(option\.value === OTHER_VALUE \? "" : option\.label\)/);
});

test("typing again clears the stored slug, so the box cannot read one thing and post another", () => {
  assert.match(selector, /if \(value !== ""\) setValue\(""\);/);
});

test("an unmatched word is named as unmatched, per field", () => {
  assert.match(form, /noMatchText="No matching category found\."/);
  assert.match(form, /noMatchText="No matching area found\."/);
  assert.match(selector, /\{noMatchText\}/, "the component must render what the caller named");
});

test("a save with nothing chosen is refused, and nothing is queued", () => {
  assert.match(actions, /values\.categorySlug === "" \|\| values\.categorySlug === OTHER_VALUE/);
  assert.match(actions, /Choose a category from the list\./);
  assert.match(actions, /Choose an area from the list\./);
  assert.ok(
    !/suggestTaxonomy/.test(actions),
    "The listing editor must not record a taxonomy request for text nobody chose.",
  );
});

test("a listing that may not move is not told to choose an area it was never offered", () => {
  /* `localities` is null for a listing in review or suspended, and that form posts no localitySlug
     at all. Refusing it as blank would make the save impossible on exactly the listings that are
     waiting for somebody else to act. */
  assert.match(actions, /const areaOffered = formData\.has\("localitySlug"\)/);
  assert.match(actions, /if \(areaOffered && \(values\.localitySlug === ""/);
});

test("a category is found by typing its parent or its segment", () => {
  // Flattened with the path as a hint, so "food" finds the trades under Food.
  assert.match(form, /hint: parent\.segmentName \? `in \$\{parent\.segmentName\} · \$\{parent\.name\}`/);
});

test("the sentinel lives in a plain module, not in the client component", () => {
  assert.match(sentinel, /export const OTHER_VALUE = "__other__";/);
  assert.match(
    actions,
    /import \{ OTHER_VALUE \} from "@\/lib\/searchable-other";/,
    "The server action must import the string itself. Importing it from SearchableSelect.tsx " +
      "gives it a client reference, the comparison never matches, and __other__ goes to the API " +
      "as a slug.",
  );
  // It cannot collide with a real slug: the API's slugs have no underscore.
  assert.match(sentinel, /nothing it accepts contains an underscore/);
});

test("the sentinel is still refused, and never reaches the API as a slug", () => {
  assert.match(actions, /values\.categorySlug === OTHER_VALUE/);
  assert.match(actions, /values\.localitySlug === OTHER_VALUE/);
  // The refusal happens before either create or update is called.
  const refusalAt = actions.indexOf("Please fix the fields marked below.");
  const createAt = actions.indexOf("await createListing(input)");
  const updateAt = actions.indexOf("await updateListing(listingId, input)");
  assert.ok(refusalAt !== -1 && createAt !== -1 && updateAt !== -1,
    "could not find the refusal and both writes");
  assert.ok(refusalAt < createAt && refusalAt < updateAt,
    "The sentinel must be caught before the listing is written, on both paths.");
});

test("no taxonomy row is created by saving a listing", () => {
  /* The rule the whole change turns on. An area or a category invented by whoever signed up last
     is one the whole directory then has to live with, so this screen creates neither -- and it no
     longer queues a request either, which is the part that changed. */
  assert.ok(!/suggestTaxonomy/.test(actions));
  assert.ok(!/already_exists/.test(actions));
  assert.ok(!/OTHER_FIELDS/.test(actions), "the two text boxes are gone with the row that revealed them");
});

test("what the owner chose survives a refused save", () => {
  // `values` is handed back on every refusal, so a save stopped by one field does not empty the rest.
  assert.match(actions, /return \{ rev, values, message: "Please fix the fields marked below\.", fieldErrors \};/);
  assert.match(actions, /for \(const field of FIELDS\) values\[field\] = String\(formData\.get\(field\) \?\? ""\);/);
});

test("the listing's own fields carry no leftover 'other' box", () => {
  // `ListingFormInput` has no `categoryOther`; sending one would be a field the API does not know.
  const fields = /const FIELDS = \[([^\]]*)\]/.exec(actions);
  assert.ok(fields, "could not read FIELDS");
  assert.ok(!fields[1].includes("Other"), "categoryOther/localityOther must stay out of FIELDS");
});

test("the sitemap is refreshed when an approved move changes the address", () => {
  /* Not by naming a tag: `/api/revalidate` starts from every tag in CACHE_TAGS and adds whatever
     the caller asked for, so any refresh expires the sitemap. Asserted here because the area
     change relies on it -- if that endpoint ever stops expiring tags unconditionally, the approval
     has to start naming this one. */
  const route = stripComments(
    read("apps", "main-website", "src", "app", "api", "revalidate", "route.ts"),
  );
  assert.match(route, /const wanted = new Set<string>\(PAGE_TAGS\)/);
  assert.match(route, /const PAGE_TAGS = CACHE_TAGS/);
  const api = stripComments(read("apps", "main-website", "src", "lib", "api.ts"));
  assert.match(api, /SITEMAP_TAG,/, "SITEMAP_TAG must be in CACHE_TAGS for that to include it");
});
