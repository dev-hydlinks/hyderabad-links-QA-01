import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/JsonLd";
import { ListingCard } from "@/components/ListingCard";
import { Pagination } from "@/components/Pagination";
import { PageHero, type Crumb } from "@/components/PageHero";
import { SearchBox } from "@/components/SearchBox";
import { getCategories, getLocalities, getPageMeta, searchListings, withPageMeta } from "@/lib/api";
import { DEFAULT_CITY_NAME } from "@/lib/brand";
import { findSubcategoryBySlug, toSearchCategories } from "@/lib/categories";
import { absoluteUrl } from "@/lib/format";
import type { Category, Locality, SearchCriteria, SearchResults } from "@/lib/types";
import { categoryPath, cityPath, localityCategoryPath, localityPath } from "@/lib/urls";
import {
  PAGE_SIZE,
  RADIUS_KM,
  canonicalForPage,
  eligiblePairKeys,
  pageNumber,
  robotsFor,
} from "./shared";

/**
 * The three pages that show a list of businesses: a subcategory city-wide, a locality, and a
 * locality narrowed to one subcategory.
 *
 * <b>One file because they differ only in what they search for.</b> Each builds a `SearchCriteria`,
 * renders the results, pages them and emits one `ItemList`; the layout, the error state, the empty
 * state and the paging were four copies of the same markup across two routes before this, and the
 * copies had already drifted — only one of them read the staff SEO override, and only one of them
 * named the radius in its subtitle.
 *
 * Every one of them asks the API whether it should be indexed. None of them decides for itself by
 * looking at whether its own search came back empty, which is what they used to do and what made
 * the sitemap disagree with the pages it advertised.
 */
const AREAS_SHOWN = 24;

/** The same criteria in `generateMetadata` and in the body, so Next.js reuses one API request. */
function cityWideCriteria(citySlug: string, categorySlug: string, page: number): SearchCriteria {
  return { city: citySlug, category: categorySlug, page, pageSize: PAGE_SIZE };
}

function nearCriteria(
  citySlug: string,
  area: Locality,
  categorySlug: string | null,
  page: number,
): SearchCriteria {
  return {
    city: citySlug,
    ...(categorySlug ? { category: categorySlug } : {}),
    lat: area.latitude,
    lng: area.longitude,
    radiusKm: RADIUS_KM,
    sort: "distance",
    page,
    pageSize: PAGE_SIZE,
  };
}

/** A search that failed is `null`, which the body renders as "we could not load these". */
async function search(criteria: SearchCriteria): Promise<SearchResults | null> {
  try {
    return await searchListings(criteria);
  } catch {
    return null;
  }
}

async function findArea(citySlug: string, slug: string): Promise<Locality | null> {
  const localities = await getLocalities(citySlug);
  return localities?.find((l) => l.slug === slug) ?? null;
}

// ---- a subcategory, city-wide: /hyderabad/restaurants ---------------------------------------

export async function subcategoryMetadata(
  citySlug: string,
  slug: string,
  pageNo: number,
): Promise<Metadata> {
  const found = findSubcategoryBySlug(await getCategories(), slug);
  if (!found) return { title: "Not found", robots: { index: false } };

  const title = `${found.sub.name} in ${DEFAULT_CITY_NAME}`;
  const applied = withPageMeta(
    {
      title,
      description: `Find ${found.sub.name.toLowerCase()} across ${DEFAULT_CITY_NAME}. Call or WhatsApp local businesses directly.`,
    },
    await getPageMeta("category", slug),
  );

  return {
    ...applied,
    // The page number belongs after whatever title won, override or derived.
    title: pageNo > 1 ? `${applied.title} - page ${pageNo}` : applied.title,
    /* Self-canonical, `?page=` and all. See `canonicalForPage`: page two holds different
       businesses from page one, so describing the two as one page is wrong, and `noindex` below is
       what actually keeps page two out of the results. */
    alternates: { canonical: absoluteUrl(canonicalForPage(categoryPath(slug, citySlug), pageNo)) },
    robots: applied.robots ?? (await robotsFor("subcategory", slug, pageNo)),
  };
}

export async function SubcategoryView({
  citySlug,
  slug,
  pageNo,
}: {
  citySlug: string;
  slug: string;
  pageNo: number;
}) {
  const [tree, localities, eligible] = await Promise.all([
    getCategories(),
    getLocalities(citySlug),
    eligiblePairKeys(),
  ]);
  const found = findSubcategoryBySlug(tree, slug);
  if (!found) notFound();

  const results = await search(cityWideCriteria(citySlug, slug, pageNo));

  /* Only the areas that have one of these businesses in them. The cap below used to be the only
     limit, so this page offered 24 "{this category} in {area}" links whether or not there was
     anything behind them -- the same empty-page problem the locality page had at 134 links, just
     quieter. `eligiblePairKeys` returns null when the verdicts cannot be read, and then nothing is
     offered rather than everything. */
  const areas =
    eligible === null
      ? []
      : (localities ?? []).filter((l) => eligible.has(`${l.slug}/${slug}`));

  return (
    <ListView
      crumbs={[
        { label: "Home", href: "/" },
        { label: DEFAULT_CITY_NAME, href: cityPath(citySlug) },
        { label: found.parent.name, href: categoryPath(found.parent.slug, citySlug) },
        { label: found.sub.name },
      ]}
      title={
        <>
          {found.sub.name} in <span className="text-[#42d0dc]">{DEFAULT_CITY_NAME}</span>
        </>
      }
      tree={tree}
      initialQuery={found.sub.name}
      basePath={categoryPath(slug, citySlug)}
      listName={`${found.sub.name} in ${DEFAULT_CITY_NAME}`}
      emptyText={`Nothing listed under ${found.sub.name} yet.`}
      results={results}
      countSuffix=""
      /* Narrowing to an area is the usual next step on a city-wide list. */
      narrowing={
        areas.length > 0 ? (
          <nav aria-label="Browse by area" className="mt-4 flex flex-wrap gap-2">
            {areas.slice(0, AREAS_SHOWN).map((area) => (
              <Link
                key={area.slug}
                href={localityCategoryPath(area.slug, slug, citySlug)}
                className="rounded-full border border-neutral-300 px-3 py-1 text-sm hover:bg-neutral-50"
              >
                {area.name}
              </Link>
            ))}
          </nav>
        ) : null
      }
    />
  );
}

// ---- a locality: /hyderabad/beeramguda -------------------------------------------------------

export async function localityMetadata(
  citySlug: string,
  slug: string,
  pageNo: number,
): Promise<Metadata> {
  const area = await findArea(citySlug, slug);
  if (!area) return { title: "Not found", robots: { index: false } };

  const title = `Businesses in ${area.name}, ${DEFAULT_CITY_NAME}`;
  const applied = withPageMeta(
    {
      title,
      description: `Local businesses in and near ${area.name}, ${DEFAULT_CITY_NAME}. Call or WhatsApp them directly.`,
    },
    await getPageMeta("locality", slug),
  );

  return {
    ...applied,
    title: pageNo > 1 ? `${applied.title} - page ${pageNo}` : applied.title,
    alternates: { canonical: absoluteUrl(canonicalForPage(localityPath(slug, citySlug), pageNo)) },
    robots: applied.robots ?? (await robotsFor("locality", slug, pageNo)),
  };
}

export async function LocalityView({
  citySlug,
  slug,
  pageNo,
}: {
  citySlug: string;
  slug: string;
  pageNo: number;
}) {
  const [tree, area, eligible] = await Promise.all([
    getCategories(),
    findArea(citySlug, slug),
    eligiblePairKeys(),
  ]);
  if (!area) notFound();

  const results = await search(nearCriteria(citySlug, area, null, pageNo));

  /* The subcategories that actually have a business in this area, not all 134 of them. See
     `eligiblePairKeys`: linking every pair unconditionally produced 13,802 addresses across the
     site, of which three had anything on them. */
  const narrowTo =
    eligible === null
      ? []
      : tree.flatMap((parent) =>
          parent.children.filter((sub) => eligible.has(`${slug}/${sub.slug}`)),
        );

  return (
    <ListView
      crumbs={[
        { label: "Home", href: "/" },
        { label: DEFAULT_CITY_NAME, href: cityPath(citySlug) },
        { label: area.name },
      ]}
      title={
        <>
          Businesses in <span className="text-[#42d0dc]">{area.name}</span>
        </>
      }
      subtitle={DEFAULT_CITY_NAME}
      tree={tree}
      basePath={localityPath(slug, citySlug)}
      listName={`Businesses in ${area.name}, ${DEFAULT_CITY_NAME}`}
      emptyText="No listings here yet. Try a nearby area."
      results={results}
      countSuffix={`within ${RADIUS_KM} km. Closest first, including nearby areas.`}
      /* Narrowing by category from here is the common next step, so the links are on the page
         rather than only in the search box. */
      narrowing={
        narrowTo.length > 0 ? (
          <nav aria-label="Browse by category" className="mt-4 flex flex-wrap gap-2">
            {narrowTo.map((sub) => (
              <Link
                key={sub.slug}
                href={localityCategoryPath(slug, sub.slug, citySlug)}
                className="rounded-full border border-neutral-300 px-3 py-1 text-sm hover:bg-neutral-50"
              >
                {sub.name}
              </Link>
            ))}
          </nav>
        ) : null
      }
    />
  );
}

// ---- a locality and a subcategory: /hyderabad/beeramguda/restaurants -------------------------

export async function localityCategoryMetadata(
  citySlug: string,
  localitySlug: string,
  categorySlug: string,
  pageNo: number,
): Promise<Metadata> {
  const [area, tree] = await Promise.all([findArea(citySlug, localitySlug), getCategories()]);
  const found = findSubcategoryBySlug(tree, categorySlug);
  if (!area || !found) return { title: "Not found", robots: { index: false } };

  const title = `${found.sub.name} in ${area.name}, ${DEFAULT_CITY_NAME}`;
  /* The pair has no SEO override of its own: `page_meta` is keyed by one entity, and there is no
     locality-plus-category entity to key on. The derived title and description are what ship, and
     saying so here is cheaper than somebody looking for the override that is not read. */
  return {
    title: pageNo > 1 ? `${title} - page ${pageNo}` : title,
    description: `Find ${found.sub.name.toLowerCase()} in and near ${area.name}, ${DEFAULT_CITY_NAME}. Call or WhatsApp local businesses directly.`,
    alternates: {
      canonical: absoluteUrl(
        canonicalForPage(localityCategoryPath(localitySlug, categorySlug, citySlug), pageNo),
      ),
    },
    robots: await robotsFor("locality_category", `${localitySlug}/${categorySlug}`, pageNo),
  };
}

export async function LocalityCategoryView({
  citySlug,
  localitySlug,
  categorySlug,
  pageNo,
}: {
  citySlug: string;
  localitySlug: string;
  categorySlug: string;
  pageNo: number;
}) {
  const [tree, area] = await Promise.all([getCategories(), findArea(citySlug, localitySlug)]);
  const found = findSubcategoryBySlug(tree, categorySlug);
  if (!area || !found) notFound();

  const results = await search(nearCriteria(citySlug, area, categorySlug, pageNo));

  return (
    <ListView
      crumbs={[
        { label: "Home", href: "/" },
        { label: DEFAULT_CITY_NAME, href: cityPath(citySlug) },
        { label: area.name, href: localityPath(localitySlug, citySlug) },
        { label: found.sub.name },
      ]}
      title={
        <>
          {found.sub.name} in <span className="text-[#42d0dc]">{area.name}</span>
        </>
      }
      subtitle={DEFAULT_CITY_NAME}
      tree={tree}
      initialQuery={found.sub.name}
      basePath={localityCategoryPath(localitySlug, categorySlug, citySlug)}
      listName={`${found.sub.name} in ${area.name}, ${DEFAULT_CITY_NAME}`}
      emptyText="No listings here yet. Try a nearby area or another service."
      results={results}
      countSuffix={`within ${RADIUS_KM} km. Closest first, including nearby areas.`}
    />
  );
}

// ---- the markup all three share --------------------------------------------------------------

function ListView({
  crumbs,
  title,
  subtitle,
  tree,
  initialQuery,
  basePath,
  listName,
  emptyText,
  results,
  countSuffix,
  narrowing,
}: {
  crumbs: Crumb[];
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  tree: Category[];
  initialQuery?: string;
  basePath: string;
  listName: string;
  emptyText: string;
  results: SearchResults | null;
  countSuffix: string;
  narrowing?: React.ReactNode;
}) {
  return (
    <>
      <PageHero crumbs={crumbs} title={title} subtitle={subtitle} />

      <main className="mx-auto max-w-5xl px-5 pt-8 pb-16 sm:px-8">
        <SearchBox categories={toSearchCategories(tree)} initialQuery={initialQuery} />

        {narrowing}

        {results === null ? (
          <div role="alert" className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4">
            <p className="font-medium text-red-900">We could not load these listings just now.</p>
            <p className="mt-1 text-sm text-red-800">Please refresh the page in a moment.</p>
          </div>
        ) : results.total === 0 ? (
          <p className="mt-6 text-neutral-600">{emptyText}</p>
        ) : (
          <>
            <p className="mt-6 text-sm text-neutral-500">
              {results.total} {results.total === 1 ? "business" : "businesses"}
              {countSuffix ? ` ${countSuffix}` : ""}
            </p>

            <ul className="mt-4 grid gap-3">
              {results.items.map((listing) => (
                <ListingCard key={listing.url} listing={listing} />
              ))}
            </ul>

            <Pagination
              page={results.page}
              totalPages={results.totalPages}
              params={{}}
              basePath={basePath}
            />

            <JsonLd
              data={{
                "@context": "https://schema.org",
                "@type": "ItemList",
                name: listName,
                itemListElement: results.items.map((listing, index) => ({
                  "@type": "ListItem",
                  // Positions continue across pages so the list stays coherent for crawlers.
                  position: (results.page - 1) * results.pageSize + index + 1,
                  url: absoluteUrl(listing.url),
                  name: listing.name,
                })),
              }}
            />
          </>
        )}
      </main>
    </>
  );
}
