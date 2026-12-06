import type { SearchCategory } from "./types";

/**
 * The rules behind the search box's autocomplete, with no React and no `fetch` in them.
 *
 * Why a module of its own: the dropdown itself is a `"use client"` component full of JSX, which
 * Node's test runner cannot load, and the route handler that feeds it imports the whole API client.
 * The parts that decide *what* is suggested — how short is too short, which categories match what
 * was typed, and which run of characters gets highlighted — are pure functions of their arguments
 * and are asserted directly by `search-suggest.test.mts`.
 *
 * Only type-only imports here, deliberately: a value import written without a file extension is
 * resolved by Next's bundler and not by Node's type stripping, which is what makes this module
 * loadable by `npm run test:web` at all (the same reasoning `robots-verdict.ts` records).
 */

/**
 * How many characters must be typed before anything is suggested.
 *
 * Two, matching the locality autocomplete and the API's own minimum, so one keystroke never becomes
 * a request. Below this the dropdown is not merely empty — it is not rendered at all. Clicking into
 * the box shows an empty field and nothing else: no categories, no popular searches, no defaults.
 */
export const MIN_SUGGEST_LENGTH = 2;

/**
 * How long to wait after the last keystroke before asking the server.
 *
 * Longer than the locality field's 250ms because this lookup is three reads rather than one
 * (businesses, categories and areas), so a request per keystroke costs three times as much.
 */
export const SUGGEST_DEBOUNCE_MS = 300;

/** The three kinds of thing the box can suggest, in the order they are shown. */
export type SuggestionKind = "business" | "category" | "locality";

/** The heading above each group. One place, so the route handler and the tests cannot disagree. */
export const GROUP_HEADINGS: Record<SuggestionKind, string> = {
  business: "Businesses",
  category: "Categories",
  locality: "Localities",
};

export type Suggestion = {
  kind: SuggestionKind;
  /** The primary line, and the only text the match is highlighted in. */
  label: string;
  /** The second line: the area and category for a business, the city for an area. */
  detail: string | null;
  /**
   * Where choosing it goes.
   *
   * Always built on the server — from the listing's own canonical `url`, or from `lib/urls` — so the
   * browser never assembles a public address and there is one fewer copy of the URL scheme to drift.
   */
  href: string;
};

export type SuggestionGroup = { kind: SuggestionKind; heading: string; items: Suggestion[] };

/** What `/api/suggest` answers with. An empty `groups` means "nothing matched", not "not ready". */
export type Suggestions = { groups: SuggestionGroup[] };

/** True when what has been typed is long enough to look up. */
export function isSuggestable(text: string): boolean {
  return text.trim().length >= MIN_SUGGEST_LENGTH;
}

/** Lowercased, with runs of whitespace collapsed, so "  Sri   Krishna " matches "sri krishna". */
function normalise(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

/** A letter or a digit in any script. Anything else is a boundary between words. */
const WORD_CHARACTER = /[\p{L}\p{N}]/u;

/**
 * True when the query begins a word in `text`. Both are already normalised.
 *
 * Every occurrence is considered, not just the first: "car" begins a word in "repair car service"
 * at the third word even though its first appearance is inside "repair". Written against the string
 * rather than a list of split words so that a query of more than one word — "tap rep" — can match
 * from a boundary and run across the space after it.
 */
function startsAWord(text: string, query: string): boolean {
  for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + 1)) {
    const before = at === 0 ? undefined : text[at - 1];
    if (before === undefined || !WORD_CHARACTER.test(before)) return true;
  }
  return false;
}

/**
 * The categories worth offering for what was typed, best first.
 *
 * Matching is deliberately looser than {@link exactCategory} in `lib/categories.ts`, and for the
 * opposite purpose. That function answers "should this text *become* a filter?", where a partial
 * match is a bug — it once hid the very business being searched for. This one answers "did they
 * perhaps mean a category?", which is a suggestion the visitor has to click, so a partial match is
 * the whole point: "rest" should offer Restaurants.
 *
 * Search terms count as well as names, because they are the words people actually type — "tap
 * repair" is a term on Plumbers and appears nowhere in its name.
 *
 * <b>A match has to start a word.</b> Anywhere-in-the-string matching was tried first and was
 * visibly wrong on the shortest queries, which are the ones that matter: against the real QA
 * taxonomy, "hy" offered Physiotherapists and General Physicians — the letters are in there, in the
 * middle of a word nobody was typing. Starting a word keeps every useful partial ("groc" →
 * Supermarkets and Groceries, "rest" → Biryani Restaurants) and drops the coincidences.
 *
 * Ranked so the most precise match leads: the whole name starting with what was typed beats a word
 * inside it, which beats a search term. Ties go to the shorter name, which is the more specific of
 * two categories that both contain the word.
 */
export function matchCategories(
  categories: SearchCategory[],
  text: string,
  limit: number,
): SearchCategory[] {
  const query = normalise(text);
  if (query.length < MIN_SUGGEST_LENGTH) return [];

  const scored: { category: SearchCategory; score: number }[] = [];
  const seen = new Set<string>();

  for (const category of categories) {
    if (seen.has(category.slug)) continue;

    const name = normalise(category.name);
    const terms = category.terms.map(normalise);

    const score = name.startsWith(query)
      ? 0
      : startsAWord(name, query)
        ? 1
        : terms.some((term) => term.startsWith(query))
          ? 2
          : terms.some((term) => startsAWord(term, query))
            ? 3
            : -1;

    if (score < 0) continue;
    seen.add(category.slug);
    scored.push({ category, score });
  }

  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.category.name.length - b.category.name.length ||
      a.category.name.localeCompare(b.category.name),
  );

  return scored.slice(0, Math.max(0, limit)).map((entry) => entry.category);
}

/** One run of the label: the matched part, or the text around it. */
export type LabelPart = { text: string; match: boolean };

/**
 * Splits a label into the run that matched what was typed and the text around it, so the dropdown
 * can mark it without putting what the visitor typed into a regular expression.
 *
 * Plain `indexOf` rather than a built pattern on purpose: a query is arbitrary text, and "c++" or
 * "(" would be a syntax error or, worse, a pattern that matches something else. Every occurrence is
 * marked, not just the first, because a name can legitimately repeat the word.
 */
export function labelParts(label: string, query: string): LabelPart[] {
  const needle = query.trim().toLowerCase();
  if (needle === "" || label === "") return [{ text: label, match: false }];

  const haystack = label.toLowerCase();
  const parts: LabelPart[] = [];
  let at = 0;

  for (;;) {
    const found = haystack.indexOf(needle, at);
    if (found < 0) break;
    if (found > at) parts.push({ text: label.slice(at, found), match: false });
    parts.push({ text: label.slice(found, found + needle.length), match: true });
    at = found + needle.length;
  }

  if (at < label.length) parts.push({ text: label.slice(at), match: false });
  return parts.length > 0 ? parts : [{ text: label, match: false }];
}

/**
 * Every suggestion in one list, in the order they are drawn.
 *
 * The dropdown is grouped but the keyboard is not: Down from the last business goes to the first
 * category. The flat list is the index space the arrow keys and `aria-activedescendant` share, so
 * the position a screen reader announces is the row that is actually marked.
 */
export function flatten(groups: SuggestionGroup[]): Suggestion[] {
  return groups.flatMap((group) => group.items);
}

/** How many suggestions there are across every group. */
export function countSuggestions(groups: SuggestionGroup[]): number {
  return groups.reduce((total, group) => total + group.items.length, 0);
}

/**
 * Where an arrow key moves the mark.
 *
 * `-1` means nothing is marked, and it is the starting point: pressing Enter straight after typing
 * must run the full search rather than open whichever business happened to be listed first. Down
 * from there marks the first row; Up from there marks the last; and moving past either end comes
 * back round to nothing marked, which is the only way to get back to "search for what I typed"
 * without reaching for the mouse.
 */
export function nextIndex(current: number, delta: 1 | -1, count: number): number {
  if (count <= 0) return -1;
  const moved = current + delta;
  if (moved < -1) return count - 1;
  if (moved >= count) return -1;
  return moved;
}
