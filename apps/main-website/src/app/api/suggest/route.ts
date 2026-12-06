import { NextResponse, type NextRequest } from "next/server";
import { getCategories, searchListings, searchLocalities } from "@/lib/api";
import { DEFAULT_CITY } from "@/lib/brand";
import { toSearchCategories } from "@/lib/categories";
import {
  GROUP_HEADINGS,
  MIN_SUGGEST_LENGTH,
  matchCategories,
  type Suggestion,
  type SuggestionGroup,
  type Suggestions,
} from "@/lib/search-suggest";
import { categoryPath, localityPath } from "@/lib/urls";

/**
 * The search box's autocomplete, in one request.
 *
 * The browser types into the search box, so — exactly as the locality autocomplete already does —
 * the lookup cannot be done while rendering on the server. This route handler runs on the Next.js
 * server and calls the API server-to-server, so the browser still never touches the API directly
 * (architecture principle 1).
 *
 * <b>No new API endpoint.</b> All three groups come from reads that already exist:
 * `/listings/search` for businesses (one page of five, ranked by the same full-text, trigram and
 * category-term matching the search page uses), `/localities/search` for areas, and the cached
 * category tree for categories, matched here rather than in the database. One round trip for the
 * browser, three parallel reads behind it.
 *
 * Every `href` is built here and never in the browser: a business carries the canonical `url` the
 * API put on it, and the other two go through `lib/urls`, which is the file
 * `check-url-parity.test.mjs` holds against `PublicUrl.cs`.
 */

/** Mirrors the API's own minimum, so a single keystroke never becomes a request. */
const MAX_LENGTH = 60;

/* How many of each. Businesses lead because that is what people usually type; the other two are
   there to catch "did you mean a whole category / a whole area?", which needs a few rows, not a
   list. Thirteen rows is about a phone screen's worth, and the dropdown scrolls past that. */
const BUSINESS_LIMIT = 5;
const CATEGORY_LIMIT = 4;
const LOCALITY_LIMIT = 4;

/**
 * The second line, or null when there is nothing to put on it.
 *
 * Null rather than an empty string so the dropdown has one case to check: a row either has a
 * detail line or does not. An area with no state recorded would otherwise render a stray comma.
 */
function detail(parts: (string | null)[], separator: string): string | null {
  const text = parts.filter((part) => part !== null && part !== "").join(separator);
  return text === "" ? null : text;
}

/** Only groups that actually have something in them are sent, so the client renders no empty headings. */
function group(kind: SuggestionGroup["kind"], items: Suggestion[]): SuggestionGroup[] {
  return items.length > 0 ? [{ kind, heading: GROUP_HEADINGS[kind], items }] : [];
}

export async function GET(request: NextRequest) {
  const text = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, MAX_LENGTH);
  if (text.length < MIN_SUGGEST_LENGTH) {
    // Not an error: the caller is simply not ready yet. The dropdown stays closed on this answer.
    return NextResponse.json({ groups: [] } satisfies Suggestions, { status: 200 });
  }

  /* All three at once, and settled rather than awaited together: one unavailable read must not cost
     the visitor the other two. `getCategories` already degrades to an empty list on failure, so
     only the two that throw are distinguishable here. */
  const [listings, localities, categories] = await Promise.allSettled([
    searchListings({ q: text, city: DEFAULT_CITY, page: 1, pageSize: BUSINESS_LIMIT }),
    searchLocalities(text, DEFAULT_CITY, LOCALITY_LIMIT),
    getCategories(),
  ]);

  /* Both live lookups down means the API is not answering, and saying so is better than an
     indistinguishable "no matches" — the visitor would retype the same thing and get the same
     nothing. One of the two failing is reported as whatever did come back. */
  if (listings.status === "rejected" && localities.status === "rejected") {
    return NextResponse.json({ error: "suggest_failed" }, { status: 502 });
  }

  const businesses: Suggestion[] =
    listings.status === "fulfilled"
      ? listings.value.items.map((listing) => ({
          kind: "business" as const,
          label: listing.name,
          detail: detail([listing.localityName, listing.categoryName], " · "),
          // The canonical address the API built from the same row. Never reassembled here.
          href: listing.url,
        }))
      : [];

  const categoryItems: Suggestion[] =
    categories.status === "fulfilled"
      ? matchCategories(toSearchCategories(categories.value), text, CATEGORY_LIMIT).map((category) => ({
          kind: "category" as const,
          label: category.name,
          detail: "Category",
          href: categoryPath(category.slug),
        }))
      : [];

  const localityItems: Suggestion[] =
    localities.status === "fulfilled"
      ? localities.value.map((locality) => ({
          kind: "locality" as const,
          label: locality.name,
          detail: detail([locality.cityName, locality.state], ", "),
          href: localityPath(locality.slug),
        }))
      : [];

  const body: Suggestions = {
    groups: [
      ...group("business", businesses),
      ...group("category", categoryItems),
      ...group("locality", localityItems),
    ],
  };

  return NextResponse.json(body, {
    // Lets the browser reuse an answer while the visitor edits what they typed, as /api/localities does.
    headers: { "Cache-Control": "private, max-age=60" },
  });
}
