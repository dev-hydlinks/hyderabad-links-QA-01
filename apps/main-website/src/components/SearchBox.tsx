"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { LocalityCombobox, type LocalityChoice } from "@/components/LocalityCombobox";
import { SearchSuggest } from "@/components/SearchSuggest";
import { exactCategory } from "@/lib/categories";
import { categoryPath, localityCategoryPath } from "@/lib/urls";
import type { SearchCategory } from "@/lib/types";

type Props = {
  categories: SearchCategory[];
  initialQuery?: string;
  /**
   * Hint text staff have configured, in their order. Empty is the normal state and keeps the
   * built-in wording below -- an empty search box would be worse than an opinionated one.
   */
  placeholders?: string[];
  /**
   * Shows the "Show All Listings" link under the fields.
   *
   * Only the homepage asks for it. The same box also sits on the city, category and area pages,
   * and each of those already *is* a list of businesses — offering "show all" there would be a
   * link to a wider version of the page you are reading, which is not the same promise.
   */
  showAllListings?: boolean;
};

/**
 * Business + service + location search. The area is chosen in the combobox, either by typing part
 * of a name or by letting the browser share the visitor's location. (IP-based city detection is not
 * needed yet: Hyderabad is the only city.)
 *
 * When the words typed name a known service and an area is chosen, this goes to that area's
 * category page, which is the indexable URL. Anything else - a business name, a stray keyword, no
 * area - goes to /search, where the API matches against listing names, descriptions and services.
 *
 * When the area came from the visitor's own location, the coordinates come with it, so the search
 * can be sorted by real distance rather than only filtered to the area.
 */
/** The entry that means "do not narrow this at all". Matched case-insensitively on submit. */
const ALL_CATEGORIES = "All";

/** The wording used when staff have not configured any. */
const DEFAULT_PLACEHOLDER = "Enter a business name or category";

export function SearchBox({
  categories,
  initialQuery = "",
  placeholders = [],
  showAllListings = false,
}: Props) {
  const router = useRouter();
  const listId = useId();
  const [query, setQuery] = useState(initialQuery);
  const [place, setPlace] = useState<LocalityChoice | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /* The right-hand half of the row below the fields. It is state rather than a ref because the
     combobox only draws into it once it exists, and a ref alone would not re-render to say so. */
  const [locationSlot, setLocationSlot] = useState<HTMLDivElement | null>(null);

  /* <b>There is no list of defaults any more, and that is the point.</b> This box used to hand a
     `<datalist>` of every category name and every search term to the browser, so clicking into the
     field produced a list of a couple of hundred words before the visitor had typed anything — and
     it could not offer a single business, which is what people come here to look for. `/search`
     with an empty box still lists everything, which is what "All" existed to reach; the submit
     rules below keep that word working for anyone who types it.

     What appears now is in `SearchSuggest`: nothing until two characters are typed, then matching
     businesses, categories and areas from one lookup. The `categories` prop is still needed here,
     for the exact-category rules in `onSubmit`. */

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);

    const text = query.trim();
    const wantsEverything = text === "" || text.toLowerCase() === ALL_CATEGORIES.toLowerCase();

    /* "Show me everything", typed or picked from the list, and with no area named. An empty search
       used to be refused outright, so there was no way to browse the directory without first
       naming something to look for. /search with no filters lists every business. */
    if (wantsEverything && !place) {
      router.push("/search");
      return;
    }

    /* A category only when the text is exactly one. Anything else is treated as what someone
       typed -- a business name, a service, a word they remember -- and handed to the search, which
       matches names, descriptions and category terms alike. A partial match used to become a
       filter here, which is how searching for a business by name could return nothing because its
       name happened to contain a category word.

       "All" is not a category either, and must not become a keyword: searching for the word "all"
       finds nothing. */
    const category = wantsEverything ? null : exactCategory(text, categories);
    const params = new URLSearchParams();
    if (text && !wantsEverything) params.set("q", text);
    if (category) params.set("category", category.slug);

    if (place?.coords) {
      // The visitor's own location: sort by distance from where they actually are.
      params.set("lat", place.coords.lat.toFixed(5));
      params.set("lng", place.coords.lng.toFixed(5));
      params.set("radiusKm", "10");
      params.set("sort", "distance");
      router.push(`/search?${params.toString()}`);
      return;
    }

    if (category && place) {
      router.push(localityCategoryPath(place.slug, category.slug));
      return;
    }

    /* Picking a category from the list and pressing Search should land on that category's page,
       not on a search for its name: /hyderabad/supermarkets-and-groceries is the real page, and
       /search?q=... is a filtered view of the same thing with a worse address.

       Only when the text *is* the category name, which is what picking it from the list leaves
       behind. Typing "supermarket" stays on /search, where the full-text match can do better than
       one category's worth of results. */
    if (category && !place && text.toLowerCase() === category.name.toLowerCase()) {
      router.push(categoryPath(category.slug));
      return;
    }

    if (place) params.set("locality", place.slug);
    router.push(`/search?${params.toString()}`);
  }

  return (
    <form
      onSubmit={onSubmit}
      className="w-full rounded-2xl border border-brand-200 bg-white p-3 shadow-[0_12px_40px_#00161c40] sm:p-4"
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_14rem_auto]">
        <div>
          <label htmlFor={`${listId}-q`} className="sr-only">
            What are you looking for?
          </label>
          <SearchSuggest
            id={`${listId}-q`}
            value={query}
            onChange={setQuery}
            placeholder={placeholders[0] ?? DEFAULT_PLACEHOLDER}
            className="w-full rounded-lg border border-neutral-300 bg-white px-4 py-3 text-base text-slate-900 placeholder:text-slate-500 caret-slate-900 outline-none transition focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
          />
        </div>
        <LocalityCombobox
          hideLabel
          onChange={setPlace}
          /* Only the home page moves it: everywhere else this box appears, the button stays under
             the location field exactly as it was. */
          footerPortal={showAllListings ? locationSlot : undefined}
        />
        <button
          type="submit"
          className="h-[46px] cursor-pointer rounded-full bg-brand-700 px-7 text-base font-extrabold text-white hover:bg-brand-800"
        >
          Search
        </button>
      </div>
      {/*
        One compact row under the fields, not a section of its own: the way into the whole directory
        on the left, and the location field's own button — drawn in here through `footerPortal` —
        on the right. No rule above it and no padding of its own, so the card is no taller than the
        row it gained; `flex-wrap` drops the right-hand side onto its own line on a narrow phone
        rather than overflowing.
      */}
      {showAllListings ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <Link
            href="/listings"
            className="text-sm font-medium text-brand-700 underline-offset-2 hover:underline"
          >
            Show All Listings <span aria-hidden="true">&rarr;</span>
          </Link>
          <div ref={setLocationSlot} className="flex min-w-0 justify-end" />
        </div>
      ) : null}

      {message ? (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {message}
        </p>
      ) : null}
    </form>
  );
}
