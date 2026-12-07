import { DEFAULT_CITY } from "./brand";

/**
 * Every public path this website builds, in one place.
 *
 * <b>This file and `backend/BusinessDirectory.Api/Listings/PublicUrl.cs` must agree.</b> The API
 * puts a `url` on every listing it returns and fills the sitemap; this website writes the links,
 * the canonical tags and the breadcrumbs. They are two codebases describing one URL scheme, and
 * `scripts/check-url-parity.test.mjs` reads both and fails when they drift — because the way this
 * goes wrong is silent. A link that points at a path no route answers is a 404 that nothing logs.
 *
 * There is history behind that. Before this file there were four generators: `PublicUrl.cs`,
 * `categoryPath()`, scattered template literals in about a dozen files, and the staff site's own
 * `localityPages()`. Two of them had already drifted, and both are on the record in the codebase:
 * `check-revalidate-paths.test.mjs` says the staff site spent its whole life asking to refresh
 * `/{city}/{locality}/{category}`, a shape the public site had no route for, so that refresh never
 * worked; and `categoryPath`'s own docstring records the homepage having had a copy whose
 * interpolations went missing, pointing every chip on the busiest page on the site at `//`.
 *
 * Landing pages are city-first (decision D61); a business address is not (decision D82):
 *
 * ```
 *   /hyderabad                            the city
 *   /hyderabad/food                       a segment
 *   /hyderabad/restaurants-and-food       a category
 *   /hyderabad/restaurants                a subcategory, city-wide
 *   /hyderabad/beeramguda                 a locality
 *   /hyderabad/beeramguda/restaurants     a subcategory in a locality
 *   /restaurants/beeramguda/sri-krishna   one listing
 * ```
 */

/** The city's own page. */
export function cityPath(city: string = DEFAULT_CITY): string {
  return `/${city}`;
}

/**
 * A taxonomy page under a city: a segment, a category or a subcategory.
 *
 * One function for all three tiers, because they are one namespace (decision D4) and one URL
 * depth. Which tier a slug belongs to changes what its page lists, not where the page lives — so a
 * caller that had to choose between three functions could choose wrongly, and this one cannot be
 * called wrongly at all.
 */
export function categoryPath(categorySlug: string, city: string = DEFAULT_CITY): string {
  return `/${city}/${categorySlug}`;
}

/** A locality's page: every business in it, whatever the category. */
export function localityPath(localitySlug: string, city: string = DEFAULT_CITY): string {
  return `/${city}/${localitySlug}`;
}

/** A locality narrowed to one subcategory — "electricians in Alwal". */
export function localityCategoryPath(
  localitySlug: string,
  categorySlug: string,
  city: string = DEFAULT_CITY,
): string {
  return `/${city}/${localitySlug}/${categorySlug}`;
}

/**
 * One listing's page: `/{category}/{area}/{business}` (decision D82).
 *
 * Almost nothing should call this: the API already puts the canonical `url` on every listing it
 * returns, built by `PublicUrl.ForListing` from the same row, and using that is one fewer place
 * for the two to disagree. This exists for the two cases that have the segments but not the DTO —
 * the resolver's own canonical tag, and the parity test.
 *
 * No city parameter, unlike every builder above it. The address does not carry one, and a
 * defaulted argument that went nowhere would read as though it did.
 */
export function listingPath(
  categorySlug: string,
  localitySlug: string,
  listingSlug: string,
): string {
  return `/${categorySlug}/${localitySlug}/${listingSlug}`;
}

/**
 * The paths this site served before the city-first cutover.
 *
 * Not dead code. The staff website still asks to revalidate `/areas/{locality}` — it is frozen for
 * this release and keeps its own URL builder — so `/api/revalidate` translates those paths, and
 * this is where it reads the old shape from rather than matching a string inline.
 */
export const legacy = {
  /** `/areas` — still a real page: the A–Z index of every locality, which must never redirect. */
  areasIndex: "/areas",

  /** The old area page: `/areas/beeramguda`. */
  areaPath(localitySlug: string): string {
    return `/areas/${localitySlug}`;
  },

  /** The old area-plus-category page: `/areas/beeramguda/restaurants`. */
  areaCategoryPath(localitySlug: string, categorySlug: string): string {
    return `/areas/${localitySlug}/${categorySlug}`;
  },

  /** The old subcategory page: `/restaurants-and-food/restaurants`. */
  categoryPath(parentSlug: string, categorySlug: string): string {
    return `/${parentSlug}/${categorySlug}`;
  },

  /** The old segment or top-category page: `/food`. */
  topCategoryPath(categorySlug: string): string {
    return `/${categorySlug}`;
  },

  /** The old listing page: `/restaurants-and-food/restaurants/sri-krishna`. */
  listingPath(parentSlug: string, categorySlug: string, listingSlug: string): string {
    return `/${parentSlug}/${categorySlug}/${listingSlug}`;
  },

  /**
   * The city-first listing page: `/hyderabad/beeramguda/restaurants/sri-krishna`.
   *
   * What every business address in this directory's sitemap was until D82, so it is the shape the
   * redirect map has to cover. Kept here to be compared against `PublicUrl.Legacy.ForCityListing`,
   * which is what the API's `url-map` report and `UrlTombstones` build it from.
   */
  cityListingPath(
    localitySlug: string,
    categorySlug: string,
    listingSlug: string,
    city: string = DEFAULT_CITY,
  ): string {
    return `/${city}/${localitySlug}/${categorySlug}/${listingSlug}`;
  },
};
