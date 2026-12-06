import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The search box's autocomplete, in the parts only the source can show.
 *
 * <b>The bug this is aimed at.</b> Clicking the search box used to produce a list of every category
 * name and every search term in the directory — about two hundred words, drawn by the browser from a
 * `<datalist>`, before a single character had been typed. It could not suggest a business, which is
 * what people come here to look for, and there was no way to turn it off: a `datalist` opens on
 * focus and that is the whole of its behaviour.
 *
 * What replaced it is `SearchSuggest`, and the rules that matter about it are arrangement rather
 * than rendering: that the field has no default list, that nothing opens on focus, that the lookup
 * is debounced and drops stale answers, and that no public address is assembled in the browser. A
 * browser would be needed to assert the dropdown's markup; none of these needs one, and each would
 * fail silently — the page would still build, typecheck and render.
 *
 * `search-suggest.test.mts` covers the decisions themselves (the minimum length, the matching, the
 * highlighting, the arrow keys) by calling the real functions.
 */

const here = dirname(fileURLToPath(import.meta.url));
const main = join(here, "..", "apps", "main-website", "src");
const read = (...parts) => readFileSync(join(main, ...parts), "utf8");

/** Comments describe the old behaviour at length, so assertions must not read them. */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, "");
}

const box = stripComments(read("components", "SearchBox.tsx"));
const suggest = stripComments(read("components", "SearchSuggest.tsx"));
const route = stripComments(read("app", "api", "suggest", "route.ts"));

test("the search box offers no default list before anything is typed", () => {
  // The regression, exactly: a datalist is a dropdown of defaults that opens on focus.
  assert.doesNotMatch(box, /<datalist/i, "SearchBox.tsx must not render a <datalist> of defaults");
  assert.doesNotMatch(
    box,
    /\blist=\{/,
    "SearchBox.tsx must not point its field at a browser-drawn list of options",
  );
});

test("the field is the suggesting one, so the box cannot quietly go back to a plain input", () => {
  assert.match(box, /<SearchSuggest\b/, "SearchBox.tsx must render SearchSuggest as its query field");
});

test("nothing opens the suggestions on focus", () => {
  /* Focusing or clicking must show an empty field and nothing else. A combobox that reopens its
     last answer on focus is the usual pattern (LocalityCombobox does it) and is wrong here. */
  assert.doesNotMatch(suggest, /onFocus/, "SearchSuggest.tsx must not handle focus at all");
});

test("the list is driven by what was typed, never by the value handed in", () => {
  /* The search results page puts the current query back in the box. A lookup keyed on that value
     would open a dropdown over a page the visitor has only just loaded. */
  assert.match(suggest, /\[typed\]/, "the lookup effect must depend on the typed text alone");
  assert.match(
    suggest,
    /if \(typed === null\) return;/,
    "SearchSuggest.tsx must do nothing until something has actually been typed",
  );
});

test("the lookup is debounced, and through the shared constant", () => {
  assert.match(suggest, /SUGGEST_DEBOUNCE_MS/, "the debounce must come from lib/search-suggest.ts");
  assert.match(suggest, /setTimeout\(/, "SearchSuggest.tsx must debounce rather than fetch per keystroke");
  assert.doesNotMatch(
    suggest,
    /setTimeout\([\s\S]{0,200}?,\s*\d+\s*\)/,
    "the debounce must not be a number written inline, where it can drift from the tested constant",
  );
});

test("a slow earlier answer cannot replace a newer one", () => {
  // Fast typing produces overlapping requests, and they do not come back in order.
  assert.match(
    suggest,
    /lookup !== latestLookup\.current/,
    "SearchSuggest.tsx must compare its lookup number before setting any state",
  );
  assert.match(
    suggest,
    /controller\.abort\(\)/,
    "SearchSuggest.tsx must abort the request it is replacing",
  );
});

test("the browser's lookup is bounded, so it cannot spin for ever", () => {
  assert.match(
    suggest,
    /AbortSignal\.timeout\(/,
    "SearchSuggest.tsx must bound its fetch; a wedged request would leave 'Searching...' on screen",
  );
});

test("the dropdown is laid out against the viewport, so no hero can clip it", () => {
  /* Both sections that hold this search box — the homepage hero and PageHero — are
     `overflow-hidden`, to contain their decorative gradients, and there are only about 170 pixels of
     hero below the box. An absolutely positioned list of a dozen rows was cut off at the hero's
     edge on the busiest page on the site. A fixed box is laid out against the viewport instead. */
  assert.match(
    suggest,
    /className="fixed z-30/,
    "the suggestions list must be `fixed`; `absolute` is clipped by the hero's overflow-hidden",
  );
  assert.match(
    suggest,
    /getBoundingClientRect\(\)/,
    "a fixed list has to be measured from the field it belongs to",
  );
  assert.match(
    suggest,
    /addEventListener\("scroll", measure, true\)/,
    "it must be re-measured while open: the page can scroll under it",
  );

  // The reason the above is necessary. If this ever stops being true the comment is stale, not the code.
  for (const [file, source] of [
    ["app/page.tsx", read("app", "page.tsx")],
    ["components/PageHero.tsx", read("components", "PageHero.tsx")],
  ]) {
    assert.match(source, /overflow-hidden/, `${file} is expected to clip its content; see this test`);
  }
});

test("the dropdown has a loading, an empty and an error state", () => {
  for (const [state, probe] of [
    ["loading", /Searching/],
    ["nothing matched", /Nothing matched/],
    ["error", /could not load suggestions/],
  ]) {
    assert.match(suggest, probe, `SearchSuggest.tsx must render a ${state} state`);
  }
});

test("no public address is assembled in the browser", () => {
  /* Every href comes from the route handler: a listing carries the canonical url the API built, and
     the other two go through lib/urls, which check-url-parity.test.mjs holds against PublicUrl.cs.
     A path interpolated here would be a fourth generator of the URL scheme. */
  assert.doesNotMatch(
    suggest,
    /href:\s*[`"]/,
    "SearchSuggest.tsx must not build a destination; the route handler sends it",
  );
  assert.doesNotMatch(suggest, /\/hyderabad/, "SearchSuggest.tsx must not name a city in a path");
});

test("the route handler refuses to look up anything shorter than the minimum", () => {
  assert.match(
    route,
    /MIN_SUGGEST_LENGTH/,
    "api/suggest must enforce the same minimum the client does, so a crafted request cannot bypass it",
  );
  assert.match(
    route,
    /text\.length < MIN_SUGGEST_LENGTH/,
    "api/suggest must check the length before it calls the API",
  );
});

test("the three reads are independent, so one failing does not cost the others", () => {
  assert.match(
    route,
    /Promise\.allSettled\(/,
    "api/suggest must settle its three reads rather than await them together",
  );
});

test("the autocomplete adds no API endpoint of its own", () => {
  /* It reuses the reads that already exist. If this ever has to change, it is a backend decision
     and not a side effect of a dropdown. */
  for (const helper of ["searchListings", "searchLocalities", "getCategories"]) {
    assert.match(route, new RegExp(`\\b${helper}\\(`), `api/suggest must reuse ${helper}`);
  }
});

test("the browser never calls the API directly", () => {
  // Architecture principle 1. The dropdown talks to this site's own route handler and nothing else.
  assert.match(suggest, /fetch\(`\/api\/suggest\?q=/, "SearchSuggest.tsx must fetch its own site's route");
  assert.doesNotMatch(suggest, /api\/v1/, "SearchSuggest.tsx must not name an API route");
});
