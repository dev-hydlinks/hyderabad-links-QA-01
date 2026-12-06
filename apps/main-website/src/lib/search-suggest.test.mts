// Run with `npm run test:web`. Node's own test runner and Node's own type stripping; `.mts` for the
// reasons `request-timeout.test.mts` sets out.
//
// These pin the rules the search box's autocomplete is made of. The dropdown itself needs a browser,
// but the decisions do not, and the ones that matter are exactly the ones that are easy to break
// later: how short is too short to suggest anything, which categories a partial word should offer,
// which run of characters gets marked, and where an arrow key moves.
//
// The regression behind the first group is the one the owner reported: clicking the search box
// showed a list of every category and search term in the directory before a single character had
// been typed. `MIN_SUGGEST_LENGTH` is what replaced it, and `isSuggestable` is the only gate — if it
// ever answers true for an empty box, the dropdown comes back.

import test from "node:test";
import assert from "node:assert/strict";
import {
  GROUP_HEADINGS,
  MIN_SUGGEST_LENGTH,
  SUGGEST_DEBOUNCE_MS,
  countSuggestions,
  flatten,
  isSuggestable,
  labelParts,
  matchCategories,
  nextIndex,
  type Suggestion,
  type SuggestionGroup,
} from "./search-suggest.ts";
import type { SearchCategory } from "./types.ts";

const category = (name: string, slug: string, terms: string[] = []): SearchCategory => ({
  slug,
  name,
  terms,
  parentSlug: null,
});

const TREE: SearchCategory[] = [
  category("Restaurants", "restaurants", ["eating out", "dine in"]),
  category("Restaurants and Food", "restaurants-and-food"),
  category("Plumbers", "plumbers", ["tap repair", "leak repair", "plumbing"]),
  category("Supermarkets and Groceries", "supermarkets-and-groceries", ["kirana"]),
  category("Beauty and Salons", "beauty-and-salons", ["haircut"]),
];

test("an empty box suggests nothing at all — this is the reported bug", () => {
  assert.equal(isSuggestable(""), false);
  assert.equal(isSuggestable("   "), false);
  assert.deepEqual(matchCategories(TREE, "", 5), []);
});

test("one character is still not enough", () => {
  assert.equal(MIN_SUGGEST_LENGTH, 2);
  assert.equal(isSuggestable("r"), false);
  assert.deepEqual(matchCategories(TREE, "r", 5), []);
});

test("two characters is the threshold, and whitespace does not count towards it", () => {
  assert.equal(isSuggestable("re"), true);
  assert.equal(isSuggestable(" r "), false);
  assert.equal(isSuggestable("  re  "), true);
});

test("the debounce is 300ms, so one request cannot be sent per keystroke", () => {
  assert.equal(SUGGEST_DEBOUNCE_MS, 300);
});

test("a partial word offers the categories it starts, most precise first", () => {
  const found = matchCategories(TREE, "rest", 5).map((c) => c.slug);
  // "Restaurants" before "Restaurants and Food": both names start with it, the shorter is the
  // more specific answer to what was typed.
  assert.deepEqual(found, ["restaurants", "restaurants-and-food"]);
});

test("a search term matches as well as a name — the words people actually type", () => {
  // "tap repair" is a term on Plumbers and appears nowhere in its name.
  assert.deepEqual(
    matchCategories(TREE, "tap", 5).map((c) => c.slug),
    ["plumbers"],
  );
});

test("a name starting with the word beats a term starting with it", () => {
  const found = matchCategories(
    [category("Plumbing Supplies", "plumbing-supplies"), category("Plumbers", "plumbers", ["plumbing"])],
    "plumb",
    5,
  ).map((c) => c.slug);
  assert.deepEqual(found, ["plumbers", "plumbing-supplies"]);
});

test("a later word in a name matches at its own start", () => {
  assert.deepEqual(
    matchCategories(TREE, "groc", 5).map((c) => c.slug),
    ["supermarkets-and-groceries"],
  );
});

test("letters in the MIDDLE of a word do not match — this was real noise on QA", () => {
  /* Against the real QA taxonomy, anywhere-in-the-string matching made "hy" offer Physiotherapists
     and General Physicians: the letters are there, in the middle of a word nobody was typing. Two
     characters is the commonest query there is, so this mattered more than it looks. */
  const noisy = [
    category("Physiotherapists", "physiotherapists"),
    category("General Physicians", "general-physicians"),
  ];
  assert.deepEqual(matchCategories(noisy, "hy", 5), []);
  // And the useful partial still works, because it starts the word.
  assert.deepEqual(
    matchCategories(noisy, "phys", 5).map((c) => c.slug),
    ["physiotherapists", "general-physicians"],
  );
});

test("a query of more than one word can run across the space after a boundary", () => {
  assert.deepEqual(
    matchCategories(TREE, "tap rep", 5).map((c) => c.slug),
    ["plumbers"],
  );
});

test("matching ignores case and extra spacing", () => {
  assert.deepEqual(
    matchCategories(TREE, "  BEAUTY ", 5).map((c) => c.slug),
    ["beauty-and-salons"],
  );
});

test("nothing matching means no suggestions, never a fallback list", () => {
  // The failure mode worth guarding: "no match" quietly becoming "here is everything".
  assert.deepEqual(matchCategories(TREE, "zzzz", 5), []);
});

test("the limit is honoured, and a limit of zero returns nothing", () => {
  assert.equal(matchCategories(TREE, "re", 1).length, 1);
  assert.equal(matchCategories(TREE, "re", 0).length, 0);
});

test("a category is offered once even if its name and a term both match", () => {
  const twice = [category("Plumbers", "plumbers", ["plumbers", "plumbing"])];
  assert.equal(matchCategories(twice, "plumb", 5).length, 1);
});

test("the marked run is the text that was typed, wherever it falls", () => {
  assert.deepEqual(labelParts("Sri Krishna Tiffins", "krishna"), [
    { text: "Sri ", match: false },
    { text: "Krishna", match: true },
    { text: " Tiffins", match: false },
  ]);
});

test("every occurrence is marked, not just the first", () => {
  assert.deepEqual(labelParts("Tea Time Tea", "tea"), [
    { text: "Tea", match: true },
    { text: " Time ", match: false },
    { text: "Tea", match: true },
  ]);
});

test("a query full of regular-expression characters is still ordinary text", () => {
  // The reason this is indexOf and not a built pattern: "c++" or "(" as a pattern is a syntax
  // error at best, and a match on something else at worst.
  assert.deepEqual(labelParts("C++ Classes", "c++"), [
    { text: "C++", match: true },
    { text: " Classes", match: false },
  ]);
  assert.deepEqual(labelParts("Open (24 hours)", "("), [
    { text: "Open ", match: false },
    { text: "(", match: true },
    { text: "24 hours)", match: false },
  ]);
});

test("a label with nothing to mark comes back whole and unmarked", () => {
  assert.deepEqual(labelParts("Sri Krishna", "zzz"), [{ text: "Sri Krishna", match: false }]);
  assert.deepEqual(labelParts("Sri Krishna", ""), [{ text: "Sri Krishna", match: false }]);
});

const suggestion = (label: string): Suggestion => ({
  kind: "business",
  label,
  detail: null,
  href: `/hyderabad/beeramguda/restaurants/${label}`,
});

const GROUPS: SuggestionGroup[] = [
  { kind: "business", heading: GROUP_HEADINGS.business, items: [suggestion("a"), suggestion("b")] },
  { kind: "category", heading: GROUP_HEADINGS.category, items: [suggestion("c")] },
];

test("the keyboard walks one flat list across the group headings", () => {
  assert.deepEqual(
    flatten(GROUPS).map((item) => item.label),
    ["a", "b", "c"],
  );
  assert.equal(countSuggestions(GROUPS), 3);
  assert.equal(countSuggestions([]), 0);
});

test("nothing is marked to begin with, so Enter runs the full search", () => {
  // The behaviour this protects: typing and pressing Enter must go to /search, not open whichever
  // business happened to be ranked first.
  assert.equal(nextIndex(-1, 1, 3), 0);
  assert.equal(nextIndex(0, 1, 3), 1);
});

test("walking past either end returns to nothing marked", () => {
  assert.equal(nextIndex(2, 1, 3), -1); // past the last row
  assert.equal(nextIndex(-1, -1, 3), 2); // up from nothing marked goes to the last row
  assert.equal(nextIndex(0, -1, 3), -1); // and back off the top again
});

test("with no suggestions there is nothing to mark", () => {
  assert.equal(nextIndex(-1, 1, 0), -1);
  assert.equal(nextIndex(2, -1, 0), -1);
});

test("the group headings are the three the brief names", () => {
  assert.deepEqual(GROUP_HEADINGS, {
    business: "Businesses",
    category: "Categories",
    locality: "Localities",
  });
});
