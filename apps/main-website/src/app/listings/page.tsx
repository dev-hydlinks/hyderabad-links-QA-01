import type { Metadata } from "next";
import Link from "next/link";
import { ListingCard } from "@/components/ListingCard";
import { Pagination } from "@/components/Pagination";
import { PageHero } from "@/components/PageHero";
import { SearchFilters } from "@/components/SearchFilters";
import { ActiveFilters, type ActiveFilter } from "@/components/ui/ActiveFilters";
import { ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  ApiResponseError,
  getCategories,
  getLocalities,
  getPageMeta,
  searchListings,
  withPageMeta,
} from "@/lib/api";
import { DEFAULT_CITY, DEFAULT_CITY_NAME } from "@/lib/brand";
import { findCategory } from "@/lib/categories";
import { absoluteUrl } from "@/lib/format";
import {
  linkWithout,
  toCriteria,
  withAreaAsCentre,
  type RawListingParams,
} from "@/lib/listing-criteria";
import type { SearchResults } from "@/lib/types";

type Props = { searchParams: Promise<RawListingParams> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const raw = await searchParams;
  const criteria = toCriteria(raw, { keyword: false });
  const page = criteria.page ?? 1;
  const filter = criteria.category ? findCategory(await getCategories(), criteria.category) : null;

  const applied = withPageMeta(
    {
      title: filter ? `All ${filter.name.toLowerCase()} listings` : "All listings",
      description: `Every business listed on Hyderabad Links in ${DEFAULT_CITY_NAME}, with a category filter and nearest-first sorting.`,
    },
    // "static", not "page": page_meta's CHECK allows listing, category, locality and static only,
    // which is the same reasoning as /verified.
    await getPageMeta("static", "listings"),
  );

  /* <b>A filter consolidates; a page does not.</b> `?category=cafes` is a narrower view of the same
     collection and the page that ought to rank for cafes is the cafes page itself, so that variant
     canonicalises to bare `/listings`. `?page=2` holds *other businesses*, so it keeps its own
     address. A location in the URL is personal to one visitor and never canonical.

     The same shape as `/verified`, deliberately: these are the two pages that list the whole
     directory behind query parameters. */
  const filtered =
    Boolean(criteria.category) ||
    criteria.locality !== undefined ||
    criteria.lat !== undefined ||
    criteria.sort !== undefined ||
    page > 1;

  return {
    ...applied,
    title: page > 1 ? `${applied.title} - page ${page}` : applied.title,
    alternates: { canonical: absoluteUrl(page > 1 ? `/listings?page=${page}` : "/listings") },
    robots: applied.robots ?? (filtered ? { index: false, follow: true } : undefined),
  };
}

/**
 * Every published business on Hyderabad Links, on one page.
 *
 * The homepage's "Show All Listings" button lands here. It is the browse counterpart to `/search`:
 * the same API read, the same cards, the same filter form and the same pagination, with no keyword
 * — so a visitor who does not know what to type can still see the whole directory and then narrow
 * it by category or by how far away a business is.
 *
 * Only published, approved listings can appear: that is decided by
 * `/api/v1/public/listings/search` itself, which is the one place the rule lives.
 */
export default async function AllListingsPage({ searchParams }: Props) {
  /* `q` is dropped rather than honoured: a keyword search is `/search`, and the same words
     answered by two addresses is the duplication this page is not. Dropping it here keeps it out
     of the pagination and filter links as well, so the URL never carries a parameter the page
     ignores. */
  const raw: RawListingParams = { ...(await searchParams), q: undefined };
  const criteria = toCriteria(raw, { keyword: false });

  /* Both reads degrade rather than taking the page down, the same reasoning as `/search`: the
     category tree answers with an empty list of its own accord, and the area list is caught here so
     that one failure cannot throw past the message explaining it. */
  const [tree, localities] = await Promise.all([
    getCategories(),
    getLocalities(DEFAULT_CITY).catch((error) => {
      console.error("Could not load the area list for the listings filters", error);
      return null;
    }),
  ]);
  const areas = localities ?? [];

  // An area is a centre to measure from rather than a fence to search inside.
  const searchCriteria = withAreaAsCentre(criteria, areas);

  let results: SearchResults | null = null;
  // Two different failures, because they are two different things to tell a visitor: see /search.
  let failure: "serverError" | "unreachable" | null = null;
  try {
    results = await searchListings(searchCriteria);
  } catch (error) {
    failure = error instanceof ApiResponseError && error.status >= 500 ? "serverError" : "unreachable";
    console.error("The all-listings page could not load results", error);
  }

  const categoryName = criteria.category ? findCategory(tree, criteria.category)?.name ?? null : null;
  const localityName = criteria.locality ? areas.find((a) => a.slug === criteria.locality)?.name ?? null : null;

  // What is narrowing the list right now, each with a way to drop just that one.
  const filters: ActiveFilter[] = [];
  if (criteria.category) {
    filters.push({
      kind: "Category",
      label: categoryName ?? criteria.category,
      removeHref: linkWithout("/listings", raw, "category"),
    });
  }
  if (criteria.locality) {
    filters.push({
      kind: "Near",
      label: localityName ?? criteria.locality,
      removeHref: linkWithout("/listings", raw, "locality"),
    });
  }
  if (criteria.lat !== undefined) {
    filters.push({
      kind: "Near",
      label: "my location",
      // Sorting by distance, and narrowing to one, cannot outlive the coordinates they rest on.
      removeHref: linkWithout("/listings", raw, "lat", "lng", "radiusKm", "sort"),
    });
  }
  if (criteria.radiusKm !== undefined) {
    filters.push({
      kind: "Within",
      label: `${criteria.radiusKm} km`,
      removeHref: linkWithout("/listings", raw, "radiusKm"),
    });
  }

  const sortedByDistance = searchCriteria.sort === "distance";

  return (
    <>
      <PageHero
        crumbs={[{ label: "Home", href: "/" }, { label: "All listings" }]}
        title={categoryName ? `All ${categoryName} in ${DEFAULT_CITY_NAME}` : `All listings in ${DEFAULT_CITY_NAME}`}
        subtitle={
          results ?
            `${results.total} ${results.total === 1 ? "business" : "businesses"} listed. Only listings approved by our team appear here.`
          : "Only businesses approved by our team appear on this page."
        }
      />

      <main className="mx-auto max-w-[1500px] px-5 pt-8 pb-20 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-4xl">
          <SearchFilters
            criteria={criteria}
            categories={tree}
            localityName={localityName}
            action="/listings"
            showKeyword={false}
            raw={raw}
          />
        </div>

        {filters.length > 0 ? (
          <div className="mx-auto mt-5 max-w-4xl">
            <ActiveFilters filters={filters} clearAllHref="/listings" />
          </div>
        ) : null}

        {failure ? (
          <div className="mt-10">
            <EmptyState tone="error" mark="&#9888;" title="We could not load the listings just now">
              {failure === "serverError" ? (
                <p>
                  Something went wrong at our end, and we are looking into it. Browsing by category
                  or area should still work.
                </p>
              ) : (
                <p>The directory is temporarily unreachable. Please try again in a moment.</p>
              )}
            </EmptyState>
          </div>
        ) : results && results.total === 0 ? (
          <div className="mt-10">
            <EmptyState
              mark="&#8981;"
              title="No businesses matched these filters"
              action={
                <ButtonLink tone="cta" href="/login">
                  List your business <span aria-hidden="true">&rarr;</span>
                </ButtonLink>
              }
            >
              <p>
                Try a wider category, or a larger distance. Only approved listings appear in public
                results.
              </p>
            </EmptyState>
          </div>
        ) : results ? (
          <>
            <p className="mt-8 text-sm text-muted" aria-live="polite">
              <strong className="text-lg font-black text-brand-700">{results.total}</strong>{" "}
              {results.total === 1 ? "business" : "businesses"} listed
              {sortedByDistance ? ", closest first" : ""}
            </p>

            {results.items.length === 0 ? (
              // A page number past the end: the total above still tells the visitor what exists.
              <div className="mt-6">
                <EmptyState
                  mark="&#8644;"
                  title="This page is past the end"
                  action={<ButtonLink href={linkWithout("/listings", raw)}>Back to the first page</ButtonLink>}
                >
                  <p>There are listings here, just not this far in.</p>
                </EmptyState>
              </div>
            ) : (
              <ul className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {results.items.map((listing) => (
                  <ListingCard key={listing.url} listing={listing} />
                ))}
              </ul>
            )}

            <Pagination
              page={results.page}
              totalPages={results.totalPages}
              params={raw as Record<string, string | undefined>}
              basePath="/listings"
            />

            <p className="mt-10 text-center text-sm text-muted">
              Cannot find a business?{" "}
              <Link href="/login" className="font-bold text-brand-700 hover:underline">
                Add it to Hyderabad Links
              </Link>
              .
            </p>
          </>
        ) : null}
      </main>
    </>
  );
}
