import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A page only links to the locality-plus-subcategory pages that have something on them.
 *
 * <b>The defect this exists for.</b> `/hyderabad/{area}` rendered a link to every subcategory in
 * the directory, unconditionally — `tree.flatMap(parent => parent.children.map(...))`. Measured on
 * deployed QA, `/hyderabad/alwal` emitted **134** of them, and with 103 areas that is **13,802**
 * addresses of the form `/hyderabad/{area}/{subcategory}`, of which **3** had a listing. The rest
 * answered 200 with an empty result and `noindex, follow`: not indexed, but fetched — two internal
 * links each, against the 25 URLs in the sitemap.
 *
 * The subcategory page had the same fault more quietly: it offered 24 areas (`AREAS_SHOWN`) whether
 * or not this category had a business in any of them.
 *
 * <b>Why this is a source scan.</b> The filter depends on the eligibility verdicts the API returns,
 * so asserting the rendered output needs a database and a deployment. What is checkable without
 * either is that neither page builds these links from the full taxonomy or the full locality list —
 * which is the thing that was wrong, and the thing somebody would undo by reaching for `tree` again
 * when adding a heading to that nav.
 *
 * Mutation-checked: restoring either unconditional list fails this test and names the file.
 */

const here = dirname(fileURLToPath(import.meta.url));
const file = join(
  here,
  "..",
  "apps",
  "main-website",
  "src",
  "app",
  "[...path]",
  "listings-view.tsx",
);
const shared = join(here, "..", "apps", "main-website", "src", "app", "[...path]", "shared.ts");

/** Source with comments stripped, so prose about the old behaviour is not read as the behaviour. */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("the pair links are filtered by the same verdicts the sitemap is filtered by", () => {
  const source = code(readFileSync(file, "utf8"));

  assert.match(
    source,
    /eligiblePairKeys\(\)/,
    "both list pages must ask which locality-plus-subcategory pairs exist before linking to them",
  );

  /* Twice: once on the locality page, which chooses subcategories, and once on the subcategory
     page, which chooses areas. One of the two having it is how this comes back by halves. */
  const calls = source.match(/eligiblePairKeys\(\)/g) ?? [];
  assert.equal(
    calls.length,
    2,
    `expected the locality page and the subcategory page each to filter; found ${calls.length} ` +
      "call(s). Both navs produce pair URLs, so both need the filter.",
  );
});

test("neither nav is built from the whole taxonomy or the whole locality list", () => {
  const source = code(readFileSync(file, "utf8"));

  assert.doesNotMatch(
    source,
    /parent\.children\.map\(/,
    "mapping every subcategory of every parent into a nav is the 13,802-link version. Filter the " +
      "pairs through eligiblePairKeys first.",
  );

  assert.doesNotMatch(
    source,
    /\(localities \?\? \[\]\)\.slice\(/,
    "slicing the locality list offers areas that may have nothing in this category. Filter first, " +
      "then cap.",
  );
});

test("an unreadable verdict list links nothing rather than everything", () => {
  /* The fail-safe direction. Linking all 134 again on an outage would restore the defect at exactly
     the moment the sitemap also stops advertising those pages, so the two would disagree. */
  const source = code(readFileSync(shared, "utf8"));

  assert.match(
    source,
    /if \(!result\.available\) \{\s*return null;/,
    "eligiblePairKeys must answer null when the verdicts cannot be read, so callers can tell " +
      "'no pairs' from 'no answer'",
  );

  const view = code(readFileSync(file, "utf8"));
  const nulls = view.match(/eligible === null\s*\?\s*\[\]/g) ?? [];
  assert.equal(
    nulls.length,
    2,
    `both pages must fall back to an empty list, not a full one; found ${nulls.length}`,
  );
});

test("a paged list is its own canonical", () => {
  /* Pointing page two at page one says the two addresses are the same page, and they are not --
     page two holds different businesses. `noindex` is what keeps it out of the results. */
  const source = code(readFileSync(shared, "utf8"));

  assert.match(
    source,
    /export function canonicalForPage\(/,
    "the paged canonical belongs in one helper, so the three list pages cannot disagree",
  );
  assert.match(
    source,
    /pageNo > 1 \? `\$\{basePath\}\?page=\$\{pageNo\}` : basePath/,
    "page one is the bare path; every later page is itself",
  );

  const view = code(readFileSync(file, "utf8"));
  const used = view.match(/canonicalForPage\(/g) ?? [];
  assert.equal(
    used.length,
    3,
    `all three paged list pages must use it; found ${used.length}. A page that keeps pointing at ` +
      "page one is the case this check exists for.",
  );
});
