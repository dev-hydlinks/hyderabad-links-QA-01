import type { Metadata } from "next";
import { PageHero } from "@/components/PageHero";
import { ListingCard } from "@/components/ListingCard";
import { Pagination } from "@/components/Pagination";
import { EmptyState } from "@/components/ui/EmptyState";
import { getCategories, getPageMeta, searchListings, withPageMeta } from "@/lib/api";
import { DEFAULT_CITY, DEFAULT_CITY_NAME } from "@/lib/brand";
import { findCategory } from "@/lib/categories";
import { absoluteUrl } from "@/lib/format";

type Props = { searchParams: Promise<{ page?: string; category?: string }> };

/** `?page=` as a positive integer. Anything else, including junk and negatives, means page 1. */
function pageNumber(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 1;
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { page: rawPage, category } = await searchParams;
  const page = pageNumber(rawPage);
  const filter = category ? findCategory(await getCategories(), category) : null;

  const applied = withPageMeta(
    {
      title: filter ? `Verified ${filter.name.toLowerCase()}` : "Verified businesses",
      description: `Businesses in ${DEFAULT_CITY_NAME} that have paid to be verified and had their details checked.`,
    },
    // "static", not "page": page_meta's CHECK allows listing, category, locality and
    // static only, so the "page" lookup that used to be here could never match a row and
    // the admin panel's override for this screen did nothing.
    await getPageMeta("static", "verified"),
  );

  /* <b>Every variant of this page points its canonical at `/verified`.</b> `?category=cafes` is a
     filter over the same collection, and the page that ought to rank for verified cafes is the
     cafes page itself — not a second, thinner list of them over here. `?page=2` likewise carries
     nothing page one does not reach.

     That consolidation is only safe because of the `noindex` below. A canonical is a hint a
     crawler may decline; a filtered or paged view that also asked to be indexed would be a second
     candidate for the same query, which is the duplicate-content problem rather than the fix for
     it. `follow` is kept either way, so the businesses listed here are still crawled. */
  const filtered = Boolean(category) || page > 1;

  return {
    ...applied,
    title: page > 1 ? `${applied.title} - page ${page}` : applied.title,
    alternates: { canonical: absoluteUrl("/verified") },
    robots: applied.robots ?? (filtered ? { index: false, follow: true } : undefined),
  };
}

/**
 * Every Verified business — the original's `VerifiedListingGroup`, with its by-category variant
 * folded in as a `?category=` filter rather than a second route.
 *
 * Verified is read live from `listing_entitlements`, so a plan that lapsed a minute ago is already
 * gone from this page without anything having run.
 */
export default async function VerifiedPage({ searchParams }: Props) {
  const { page: rawPage, category } = await searchParams;
  const page = pageNumber(rawPage);

  const results = await searchListings({
    city: DEFAULT_CITY,
    category: category || undefined,
    verified: true,
    sort: "name",
    page,
  });

  return (
    <>
      <PageHero
        crumbs={[{ label: "Home", href: "/" }, { label: "Verified" }]}
        title="Verified businesses"
        subtitle={
          results.total > 0
            ? `${results.total} verified ${results.total === 1 ? "business" : "businesses"}`
            : undefined
        }
      />

      <main className="mx-auto max-w-[1200px] px-5 py-10 sm:px-8">
        {results.items.length === 0 ? (
          <EmptyState mark="&#10003;" title="No verified businesses here yet">
            <p>
              A Verified listing has been paid for and its details checked. None matches this
              filter yet.
            </p>
          </EmptyState>
        ) : (
          <>
            <p className="text-sm text-muted">
              A Verified business holds a paid plan and has had its details checked by our team.
            </p>
            <ul className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {results.items.map((listing) => (
                <ListingCard key={listing.slug} listing={listing} />
              ))}
            </ul>
            <Pagination
              page={results.page}
              totalPages={results.totalPages}
              params={{ category }}
              basePath="/verified"
            />
          </>
        )}
      </main>
    </>
  );
}
