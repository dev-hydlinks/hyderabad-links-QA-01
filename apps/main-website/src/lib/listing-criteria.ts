import { DEFAULT_CITY } from "@/lib/brand";
import { MAX_PAGE } from "@/lib/pagination";
import type { Locality, SearchCriteria } from "@/lib/types";

/**
 * The query string that `/search` and `/listings` share.
 *
 * Both pages are the same list of businesses with the same filters on it; only the starting point
 * differs (`/search` begins from words somebody typed, `/listings` from everything). Keeping the
 * parsing in one place is what stops the two drifting into accepting different values for `sort`.
 */
export type RawListingParams = {
  q?: string;
  category?: string;
  locality?: string;
  sort?: string;
  lat?: string;
  lng?: string;
  radiusKm?: string;
  page?: string;
};

/**
 * Only values the API accepts reach it; anything else is dropped so a stray URL cannot 400 the
 * page.
 *
 * `sort=distance` and `radiusKm` are both refused by the API without coordinates, so neither
 * survives here without them. That is also what keeps the promise in `ListingCard`: with no point
 * to measure from the API returns `distanceMetres: null`, and no card can show a distance that was
 * never measured.
 */
export function toCriteria(raw: RawListingParams, options: { keyword?: boolean } = {}): SearchCriteria {
  const { keyword = true } = options;
  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  const hasCoordinates =
    raw.lat !== undefined && raw.lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng);
  const radiusKm = Number(raw.radiusKm);
  const page = Number(raw.page);

  return {
    q: keyword ? raw.q?.trim() || undefined : undefined,
    city: DEFAULT_CITY,
    category: raw.category || undefined,
    locality: raw.locality || undefined,
    lat: hasCoordinates ? lat : undefined,
    lng: hasCoordinates ? lng : undefined,
    radiusKm: hasCoordinates && Number.isFinite(radiusKm) && radiusKm > 0 ? radiusKm : undefined,
    sort:
      raw.sort === "distance" && hasCoordinates ? "distance"
      : raw.sort === "name" ? "name"
      : raw.sort === "relevance" ? "relevance"
      : undefined,
    page: Number.isFinite(page) && page > 0 ? Math.min(Math.floor(page), MAX_PAGE) : undefined,
  };
}

/**
 * An area names a place to search *from*, not a fence to search inside.
 *
 * `locality` is a hard filter in the API: it returns only businesses whose own area is that one (or
 * that list it as somewhere they serve). On a directory with a handful of listings that almost
 * always means nothing at all — searching Habsiguda returned no results while a supermarket sat
 * 300m away in Sainikpuri, which is not what anybody meant by choosing an area.
 *
 * So the slug is swapped for the area's own centre: the filter is dropped, every business is
 * returned, and they are ordered by how far they are from there. The slug stays in the URL, so the
 * picker and the "near X" chip still work and the search is still shareable.
 *
 * Coordinates already in the URL win — "use my current location" is a better centre than an area
 * someone picked — and so does a sort the visitor chose for themselves.
 */
export function withAreaAsCentre(criteria: SearchCriteria, areas: Locality[]): SearchCriteria {
  const chosenArea = criteria.locality ? areas.find((area) => area.slug === criteria.locality) : undefined;
  if (!chosenArea || criteria.lat !== undefined) return criteria;

  return {
    ...criteria,
    locality: undefined,
    lat: chosenArea.latitude,
    lng: chosenArea.longitude,
    sort: criteria.sort ?? "distance",
  };
}

/** The same page with one parameter dropped. Used by the "remove this filter" chips. */
export function linkWithout(
  basePath: string,
  raw: RawListingParams,
  ...drop: (keyof RawListingParams)[]
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === "") continue;
    if (drop.includes(key as keyof RawListingParams)) continue;
    if (key === "page") continue; // removing a filter starts again at the first page
    query.set(key, value);
  }
  const text = query.toString();
  return text ? `${basePath}?${text}` : basePath;
}
