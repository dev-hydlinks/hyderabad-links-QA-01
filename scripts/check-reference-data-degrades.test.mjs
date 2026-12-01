import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A reference list being briefly unavailable must not take a screen down.
 *
 * The listing editor gathers nine requests in one `Promise.all`. Seven are the owner's own data and
 * return a result object; two are public reference reads from `api.ts`. `getCategories` caught its
 * own failures. `getLocalities` did not — it called `getJson` bare, and `getJson` throws on any
 * non-ok status. One rejection rejects the whole `Promise.all`, so a 500 on a *public* taxonomy
 * endpoint killed the owner's editor outright: "This page could not be loaded", with their listing,
 * hours, photos, links and questions all having loaded perfectly.
 *
 * That is the page "Add your business" lands on. Press Start, the listing is created, the redirect
 * arrives at the editor, and the editor dies for a reason that has nothing to do with the listing.
 * It is why Add Listing still looked broken after the SQL fix in bca9360 made the creation itself
 * work: the POST succeeded and the next page failed.
 *
 * Not hypothetical. On 2026-12-01 at 12:09 UTC the API logged
 * `SqlException: Execution Timeout Expired` from `PublicDirectoryEndpoints.GetLocalities`,
 * `GetCategories`, `GetHighlights` and `GetHomepage` — the shared database is on shared hosting and
 * intermittently slow. `search/page.tsx` had already wrapped this one call in its own `.catch`,
 * which is the tell: a hazard patched at one call site is still live at the other eight.
 *
 * These reads are options in a form and choices in a filter. Nothing on a page needs them to exist,
 * `null` and `[]` are already what they return for a city or a tree that is empty, and every caller
 * already handles that. So they degrade; they do not throw.
 */

const here = dirname(fileURLToPath(import.meta.url));
const mainSrc = join(here, "..", "apps", "main-website", "src");
const api = readFileSync(join(mainSrc, "lib", "api.ts"), "utf8");

/** The body of a named exported function, up to the next top-level export. */
function bodyOf(source, name) {
  const start = source.indexOf(`export async function ${name}(`);
  assert.notEqual(start, -1, `api.ts no longer exports an async function named ${name}`);
  const next = source.indexOf("\nexport ", start + 1);
  return source.slice(start, next === -1 ? source.length : next);
}

/**
 * Reference fetchers that pages await alongside data that returns results rather than throwing.
 * Each must contain its own try/catch.
 */
const MUST_DEGRADE = ["getCategories", "getLocalities"];

for (const name of MUST_DEGRADE) {
  test(`${name} handles its own failure instead of throwing`, () => {
    const body = bodyOf(api, name);
    assert.match(
      body,
      /try\s*{/,
      `${name} must catch its own failure: it is awaited inside a Promise.all beside calls that ` +
        `return results, so a throw here rejects the whole screen`,
    );
    assert.match(body, /catch\s*(\(|\{)/, `${name} has a try with no catch`);
    assert.match(
      body,
      /return\s+(null|\[\])/,
      `${name} must fall back to an empty answer, which its callers already handle`,
    );
  });
}

test("the listing editor gathers only calls that cannot reject", () => {
  const editor = readFileSync(
    join(mainSrc, "app", "account", "listings", "[id]", "edit", "page.tsx"),
    "utf8",
  );

  /* Anchored on the gather that loads the listing, not merely the first `Promise.all` in the file
     — the page awaits `[params, searchParams]` higher up, which is what this first matched. */
  const anchor = editor.indexOf("getMyListing(");
  assert.notEqual(anchor, -1, "the editor no longer calls getMyListing — update this check");

  const open = editor.lastIndexOf("Promise.all([", anchor);
  assert.notEqual(open, -1, "getMyListing is no longer gathered in a Promise.all");

  const block = editor.slice(open, editor.indexOf("]);", anchor));
  const calls = [...block.matchAll(/^\s*(\w+)\(/gm)].map((m) => m[1]);

  assert.ok(calls.length >= 8, `read only ${calls.length} calls from the editor's gather`);

  /* Everything in the gather is either the owner's own data, which returns an ApiResult, or one of
     the reference reads pinned above. A tenth call added here that throws would reintroduce exactly
     the failure this file exists for, so the list is named rather than inferred. */
  const ownerReads = [
    "getMyListing",
    "getOpeningHours",
    "getListingFaqs",
    "getListingContent",
    "getListingAttributes",
    "getListingLinks",
    "getListingMedia",
  ];

  const unknown = calls.filter((c) => !ownerReads.includes(c) && !MUST_DEGRADE.includes(c));
  assert.deepEqual(
    unknown,
    [],
    "these are awaited in the editor's Promise.all and are not known to be non-throwing. If one " +
      "rejects, the whole editor becomes 'This page could not be loaded':\n  " + unknown.join("\n  "),
  );
});
