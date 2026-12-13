import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Every cache tag is declared once, carried by a fetch, and accepted by the refresh endpoint.
 *
 * <b>Why a tag and not just a path.</b> `revalidatePath` re-renders a page, and the re-render then
 * reads the same still-valid shared fetch — so refreshing a page does not refresh the data on it.
 * The category tree, the sitemap's contents and the indexing verdicts are each one fetch shared by
 * the whole site, and only a tag can expire those. That is not theory: a published blog post took
 * eleven minutes to appear on an index that had been "refreshed", because the refresh dropped the
 * page and not the list.
 *
 * <b>Why this is checked by reading the source.</b> A tag is a string in three places — declared in
 * `lib/api.ts`, passed to a fetch there, and allowed by `app/api/revalidate/route.ts` — and a
 * mismatch between any two of them fails silently in the worst way available: the call returns 204,
 * the staff member sees success, and the page stays stale until its own window expires. There is no
 * runtime error to catch and no type to check, because they are all just strings.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");
const read = (...parts) => readFileSync(join(repoRoot, ...parts), "utf8");

const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, "");

const api = stripComments(read("apps", "main-website", "src", "lib", "api.ts"));
const revalidateRoute = stripComments(
  read("apps", "main-website", "src", "app", "api", "revalidate", "route.ts"),
);
const staffRevalidate = stripComments(read("apps", "staff-website", "src", "lib", "revalidate.ts"));

/** `export const SITEMAP_TAG = "sitemap";` -> { SITEMAP_TAG: "sitemap" }. */
function declaredTags() {
  const tags = {};
  for (const match of api.matchAll(/export const (\w+_TAG)\s*=\s*"([^"]+)"/g)) {
    tags[match[1]] = match[2];
  }
  return tags;
}

/** The constant names inside `export const CACHE_TAGS = [...]`. */
function cacheTagList() {
  const block = /export const CACHE_TAGS\s*=\s*\[([\s\S]*?)\]/.exec(api);
  assert.ok(block, "could not find CACHE_TAGS in lib/api.ts");
  return [...block[1].matchAll(/(\w+_TAG)/g)].map((match) => match[1]);
}

const declared = declaredTags();
const inCacheTags = cacheTagList();

test("both lists are readable, so the rest of this file means something", () => {
  assert.ok(Object.keys(declared).length >= 4, `only read ${Object.keys(declared).length} tag constants`);
  assert.ok(inCacheTags.length >= 4, `only read ${inCacheTags.length} entries in CACHE_TAGS`);
});

test("every declared tag is in CACHE_TAGS", () => {
  /* CACHE_TAGS is what `/api/revalidate` allows and what it always expires. A tag declared and
     left out of it is a tag carried by a fetch that nothing can ever refresh — which is worse than
     no tag at all, because it looks like the fetch is invalidatable. */
  const missing = Object.keys(declared).filter((name) => !inCacheTags.includes(name)).sort();

  assert.deepEqual(
    missing,
    [],
    "these are declared in lib/api.ts but absent from CACHE_TAGS, so no refresh can expire " +
      "them:\n  " + missing.join("\n  "),
  );
});

test("every entry in CACHE_TAGS is actually carried by a fetch", () => {
  /* The other direction. A tag nothing passes to `getJson` is a word the refresh endpoint accepts
     and then expires nothing with — a staff member pressing Save gets a 204 and a stale page. */
  /* Matched as `[NAME]`, the third argument to `getJson`, which is how a tag reaches a fetch. The
     entry in `CACHE_TAGS` is a bare `NAME,` and so is not counted by this — which is the point:
     being listed is not being used. */
  const uncarried = inCacheTags
    .filter((name) => !new RegExp(`\\[${name}\\]`).test(api))
    .sort();

  assert.deepEqual(uncarried, [], "no fetch carries these tags:\n  " + uncarried.join("\n  "));
});

test("the refresh endpoint's allow-list is CACHE_TAGS rather than a copy of it", () => {
  /* A second hand-written list is the defect this whole file is about. Derived, so adding a tag is
     one edit in one place. */
  assert.match(revalidateRoute, /import \{ CACHE_TAGS \} from "@\/lib\/api"/);
  assert.match(revalidateRoute, /ALLOWED_TAGS = new Set<string>\(CACHE_TAGS\)/);
  assert.match(revalidateRoute, /PAGE_TAGS = CACHE_TAGS/);
});

test("the endpoint expires tags immediately, not with a lifetime", () => {
  /* `revalidateTag(tag)` alone is not valid in Next 16, and a named cache-life profile would set a
     lifetime rather than end one — the opposite of what somebody who just pressed Save needs. */
  assert.match(revalidateRoute, /revalidateTag\(tag, \{ expire: 0 \}\)/);
});

test("the tags are always expired, whatever the caller asked for", () => {
  /* The two websites deploy independently and the staff site is frozen for this release, so it
     sends one tag and knows nothing of the other three. The paths it sends are not enough on their
     own, so the endpoint adds every tag itself rather than trusting the caller to name them. */
  assert.match(revalidateRoute, /const wanted = new Set<string>\(PAGE_TAGS\)/);
});

test("the one tag the staff site names is spelled the same on both sides", () => {
  /* The staff site has its own copy of this string, because it cannot import from the public site.
     A typo in either would make the SEO panel's Save refresh the page and keep the old title. */
  const staffTag = /export const PAGE_META_TAG = "([^"]+)"/.exec(staffRevalidate);
  assert.ok(staffTag, "could not find PAGE_META_TAG in the staff site's revalidate.ts");
  assert.equal(
    staffTag[1],
    declared.PAGE_META_TAG,
    "the staff site and the public site disagree about the page-meta tag's name",
  );
});

test("the reads a staff change can invalidate each carry the right tag", () => {
  /* Named individually, because "has a tag" is not the property — having the *right* tag is. A
     taxonomy rename that expired the sitemap tag and not the tree would leave the menu pointing at
     the old slug. */
  const expectations = [
    [/categories",\s*\d+,\s*\[TAXONOMY_TAG\]/, "the category tree"],
    [/segments",\s*\d+,\s*\[TAXONOMY_TAG\]/, "the segment list"],
    [/localities`,\s*\n?\s*\d+,\s*\n?\s*\[TAXONOMY_TAG\]/, "the locality list"],
    [/sitemap",\s*\d+,\s*\[SITEMAP_TAG\]/, "the sitemap"],
    [/page-eligibility",\s*\n?\s*\d+,\s*\n?\s*\[PAGE_ELIGIBILITY_TAG\]/, "the indexing verdicts"],
    [/\d+,\s*\[PAGE_META_TAG\]/, "the SEO overrides"],
    [/resolve\?path=\$\{encodeURIComponent\(path\)\}`,\s*\n?\s*\d+,\s*\n?\s*\[TAXONOMY_TAG\]/, "path resolution"],
    [/highlights\?\$\{query\.toString\(\)\}`,\s*\n?\s*\d+,\s*\n?\s*\[HOMEPAGE_TAG\]/, "the homepage shelves"],
    [/public\/homepage",\s*\n?\s*\d+,\s*\n?\s*\[HOMEPAGE_TAG\]/, "the popular categories and the strip"],
  ];

  for (const [pattern, what] of expectations) {
    assert.match(api, pattern, `${what} must be cached and carry its tag`);
  }
});
