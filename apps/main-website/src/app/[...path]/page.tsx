import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { resolvePath } from "@/lib/api";
import type { Resolved } from "@/lib/types";
import { CityView, cityMetadata } from "./city-view";
import { ListingView, listingMetadata } from "./listing-view";
import {
  LocalityCategoryView,
  LocalityView,
  SubcategoryView,
  localityCategoryMetadata,
  localityMetadata,
  subcategoryMetadata,
} from "./listings-view";
import { CategoryView, SegmentView, categoryMetadata, segmentMetadata } from "./taxonomy-view";
import { NOT_FOUND_METADATA, must, pageNumber } from "./shared";

/**
 * Every public page under a city, and every path that used to be one.
 *
 * ```
 *   /hyderabad                                      the city
 *   /hyderabad/food                                 a segment
 *   /hyderabad/restaurants-and-food                 a category
 *   /hyderabad/restaurants                          a subcategory, city-wide
 *   /hyderabad/beeramguda                           a locality
 *   /hyderabad/beeramguda/restaurants               a subcategory in a locality
 *   /hyderabad/beeramguda/restaurants/sri-krishna   one listing
 * ```
 *
 * <b>This route decides nothing.</b> It asks `/api/v1/public/resolve` what the path is and does as
 * it is told: render a view, 308 somewhere, or 404. Every rule about what a slug means — live or
 * retired, which tier it sits on, whether two areas answer to the same word, which listing a
 * withdrawn slug used to name — lives in `UrlResolver` in the API, where it is covered by 46 unit
 * tests that need no database. Splitting those rules across two codebases is the defect this whole
 * change exists to remove, so this file is deliberately thin.
 *
 * <b>A required catch-all, `[...path]`, not an optional one.</b> `[[...path]]` would also match `/`
 * and Next.js refuses that beside `app/page.tsx` — the homepage, which stays its own route.
 *
 * <b>Static routes still win.</b> Next.js prefers a literal segment over a dynamic one, so
 * `/areas`, `/search`, `/categories`, `/blog`, `/login`, `/account`, `/my` and the rest are matched
 * by their own folders and never reach here. `UrlSlugs.ReservedFirstSegments` in the API is the
 * other half of that: it refuses to hand out a city, area or category slug that would be shadowed
 * by one of them, so the two lists cannot drift into a page nobody can reach.
 */
type Props = {
  params: Promise<{ path: string[] }>;
  searchParams: Promise<{ page?: string }>;
};

/**
 * What this path is.
 *
 * Called from both `generateMetadata` and the page body. That is one request, not two: the fetch
 * underneath carries a cache tag and a revalidate window, so Next.js memoizes it for the render.
 *
 * Segments arrive percent-decoded from Next.js and are passed on as they came — `resolvePath`
 * encodes the whole path once, as a query parameter. Encoding here as well would send `%2520` for
 * a space and resolve nothing.
 */
async function resolve(params: Props["params"]): Promise<Resolved | null> {
  const { path } = await params;
  return resolvePath(`/${path.join("/")}`);
}

/**
 * A resolution that could not be obtained, as opposed to one that came back empty.
 *
 * <b>Throws rather than calling notFound().</b> `resolvePath` answers null only when the API is
 * unreachable; a path that genuinely means nothing comes back as `kind: "notFound"` with a 200.
 * Reporting an outage as 404 would tell a crawler that every page on the site had been removed,
 * and it would do so silently. A 500 is the truthful status, `app/error.tsx` renders it, and the
 * console line below is what makes it findable.
 */
function unresolvable(path: string): never {
  console.error(`Could not resolve ${path}: the directory API did not answer.`);
  throw new Error("The page address could not be resolved just now.");
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const resolved = await resolve(params);
  if (!resolved) {
    const { path } = await params;
    unresolvable(`/${path.join("/")}`);
  }

  const pageNo = pageNumber((await searchParams).page);
  const city = () => must(resolved.citySlug, "city", resolved);
  const category = () => must(resolved.categorySlug, "category", resolved);
  const locality = () => must(resolved.localitySlug, "locality", resolved);

  switch (resolved.kind) {
    case "city":
      return cityMetadata(city());
    case "segment":
      return segmentMetadata(city(), category());
    case "category":
      return categoryMetadata(city(), category());
    case "subcategory":
      return subcategoryMetadata(city(), category(), pageNo);
    case "locality":
      return localityMetadata(city(), locality(), pageNo);
    case "localityCategory":
      return localityCategoryMetadata(city(), locality(), category(), pageNo);
    case "listing":
      return listingMetadata({
        citySlug: city(),
        localitySlug: locality(),
        categorySlug: category(),
        slug: must(resolved.listingSlug, "listing slug", resolved),
      });
    default:
      /* "redirect" lands here as well as "notFound". The page body below is what redirects; this
         only has to avoid claiming a page that is about to 308 is worth indexing. */
      return NOT_FOUND_METADATA;
  }
}

export default async function ResolvedPage({ params, searchParams }: Props) {
  const resolved = await resolve(params);
  if (!resolved) {
    const { path } = await params;
    unresolvable(`/${path.join("/")}`);
  }

  /* <b>This route must not have a `loading.tsx`.</b> One was added and had to be taken out again,
     and the failure is worth recording because nothing about it looks like a mistake.

     A `loading.tsx` wraps the segment in a Suspense boundary, which lets Next.js start streaming
     the response. Once the shell is flushed the status line and headers have already gone, so the
     `permanentRedirect` below can no longer be a 308: Next downgrades it to a 200 whose body
     carries a client-side redirect. Measured on deployed QA: `/home-services/carpenters` answered
     **200** with the loading skeleton and a `NEXT_REDIRECT` payload in the body, instead of
     **308 -> /hyderabad/carpenters**. Every retired URL became a second live address serving the
     same page, which is the duplicate-content problem this redirect exists to prevent, and it
     would have been invisible to anyone clicking through -- the browser still lands in the right
     place.

     So this route stays non-streaming. Pinned by `scripts/check-catchall-no-loading.test.mjs`. */
  if (resolved.kind === "redirect") {
    /* 308, not 302 and not 307: the old address is retired for good, and a permanent redirect is
       what moves a page's accumulated ranking to its new URL.

       The target is already the *final* path — the resolver rebuilds it from the slugs every
       entity carries now, rather than walking one rename at a time — so this never starts a
       chain. `UrlResolverTests.Three_renames_still_produce_one_hop` is what holds that true. */
    permanentRedirect(must(resolved.target, "target", resolved));
  }
  if (resolved.kind === "notFound") notFound();

  const pageNo = pageNumber((await searchParams).page);
  const city = must(resolved.citySlug, "city", resolved);

  switch (resolved.kind) {
    case "city":
      return <CityView citySlug={city} />;
    case "segment":
      return <SegmentView citySlug={city} slug={must(resolved.categorySlug, "category", resolved)} />;
    case "category":
      return <CategoryView citySlug={city} slug={must(resolved.categorySlug, "category", resolved)} />;
    case "subcategory":
      return (
        <SubcategoryView
          citySlug={city}
          slug={must(resolved.categorySlug, "category", resolved)}
          pageNo={pageNo}
        />
      );
    case "locality":
      return (
        <LocalityView
          citySlug={city}
          slug={must(resolved.localitySlug, "locality", resolved)}
          pageNo={pageNo}
        />
      );
    case "localityCategory":
      return (
        <LocalityCategoryView
          citySlug={city}
          localitySlug={must(resolved.localitySlug, "locality", resolved)}
          categorySlug={must(resolved.categorySlug, "category", resolved)}
          pageNo={pageNo}
        />
      );
    case "listing":
      return (
        <ListingView
          target={{
            citySlug: city,
            localitySlug: must(resolved.localitySlug, "locality", resolved),
            categorySlug: must(resolved.categorySlug, "category", resolved),
            slug: must(resolved.listingSlug, "listing slug", resolved),
          }}
        />
      );
  }
}
