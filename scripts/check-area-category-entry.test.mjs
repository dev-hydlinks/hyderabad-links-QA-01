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
 * <b>The sentinel rule.</b> "Not listed" posts `OTHER_VALUE`, which is not a slug and must never
 * reach the API as one. It is declared in `lib/searchable-other.ts` rather than beside the
 * component, because importing it from a `"use client"` module gave the server action a client
 * reference instead of the string: the comparison was never true and `__other__` was sent to the
 * API as an area slug, which answered "Unknown area". That bug is what this file is mostly here to
 * stop happening twice.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, "");

const form = stripComments(read("apps", "main-website", "src", "components", "ListingForm.tsx"));
const actions = stripComments(read("apps", "main-website", "src", "app", "account", "actions.ts"));
const sentinel = read("apps", "main-website", "src", "lib", "searchable-other.ts");

test("both selectors are searchable", () => {
  assert.match(form, /<SearchableSelect/);
  assert.ok(!/<select/.test(form), "a plain select is back in the listing form");
  assert.match(form, /name="categorySlug"/);
  assert.match(form, /name="localitySlug"/);
});

test("both accept an answer that is not in the list", () => {
  assert.match(form, /otherLabel="My category is not listed"/);
  assert.match(form, /otherName="categoryOther"/);
  assert.match(form, /otherLabel="My area is not listed"/);
  assert.match(form, /otherName="localityOther"/);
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

test("the sentinel is answered and never saved", () => {
  assert.match(actions, /if \(values\.categorySlug === OTHER_VALUE\)/);
  assert.match(actions, /if \(values\.localitySlug === OTHER_VALUE\)/);
  // The save is refused before either create or update is called.
  const refusalAt = actions.indexOf("Please fix the fields marked below.");
  const createAt = actions.indexOf("await createListing(input)");
  assert.ok(refusalAt !== -1 && createAt !== -1 && refusalAt < createAt,
    "The sentinel must be caught before the listing is written.");
});

test("the request is recorded rather than only refused", () => {
  assert.match(actions, /await suggestTaxonomy\(\{ kind, name \}\)/);
  assert.match(actions, /already_exists/, "an area we already have under another name is its own answer");
  assert.match(actions, /it is with our team/, "and a queued request is told plainly");
});

test("what the owner typed survives a refused save", () => {
  assert.match(actions, /const OTHER_FIELDS = \["categoryOther", "localityOther"\] as const;/);
  assert.match(actions, /for \(const field of OTHER_FIELDS\) values\[field\] = String\(formData\.get\(field\) \?\? ""\);/);
});

test("the two text boxes are not part of the listing's own fields", () => {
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
