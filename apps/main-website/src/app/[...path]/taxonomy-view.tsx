import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CategoryThumb } from "@/components/CategoryThumb";
import { JsonLd } from "@/components/JsonLd";
import { PageHero, type Crumb } from "@/components/PageHero";
import { SearchBox } from "@/components/SearchBox";
import { getCategories, getPageMeta, getSegments, withPageMeta } from "@/lib/api";
import { DEFAULT_CITY_NAME } from "@/lib/brand";
import { toSearchCategories } from "@/lib/categories";
import { absoluteUrl } from "@/lib/format";
import { categoryPath, cityPath } from "@/lib/urls";
import { robotsFor } from "./shared";

/**
 * A segment (`/hyderabad/food`) or a category (`/hyderabad/restaurants-and-food`).
 *
 * <b>One file, because they are one page.</b> A segment lists its categories and a category lists
 * its subcategories; in both cases a business is filed further down, so both pages exist to point
 * at the tier beneath them. A visitor should not be able to tell which tier they are on except by
 * the heading, and that is easiest to keep true when there is one component.
 *
 * The two tiers also share a URL depth, because taxonomy slugs are unique across the whole tree
 * (decision D4). Which tier a slug belongs to is a fact about the row, not about the path — and
 * `/api/v1/public/resolve` is what reads it, so nothing here has to guess.
 */
type Child = { slug: string; name: string; subcategoryCount?: number };

/* <b>Both tiers read their SEO override as `("category", slug)`.</b> A segment is a `categories`
   row at level 0 (S0030), so an override on one is addressed exactly the way a category's is — the
   admin panel's picker and this lookup already work that way, and giving segments a key of their
   own would orphan every override already written.

   Written out at each call site rather than behind a helper on purpose: `check-seo-coverage.test.mjs`
   reads these lookups out of the source to check them against `page_meta`'s CHECK constraint and
   the panel's own key list, and a lookup assembled by a function is one it cannot see. */

export async function segmentMetadata(citySlug: string, slug: string): Promise<Metadata> {
  const segment = (await getSegments()).find((s) => s.slug === slug);
  if (!segment) return { title: "Not found", robots: { index: false } };

  const applied = withPageMeta(
    {
      title: `${segment.name} in ${DEFAULT_CITY_NAME}`,
      description: `Browse ${segment.name.toLowerCase()} businesses across ${DEFAULT_CITY_NAME}.`,
    },
    await getPageMeta("category", slug),
  );

  return {
    ...applied,
    alternates: { canonical: absoluteUrl(categoryPath(slug, citySlug)) },
    robots: applied.robots ?? (await robotsFor("segment", slug)),
  };
}

export async function categoryMetadata(citySlug: string, slug: string): Promise<Metadata> {
  const found = (await getCategories()).find((c) => c.slug === slug);
  if (!found) return { title: "Not found", robots: { index: false } };

  const applied = withPageMeta(
    {
      title: `${found.name} in ${DEFAULT_CITY_NAME}`,
      description: `Browse ${found.name.toLowerCase()} businesses across ${DEFAULT_CITY_NAME}.`,
    },
    await getPageMeta("category", slug),
  );

  return {
    ...applied,
    alternates: { canonical: absoluteUrl(categoryPath(slug, citySlug)) },
    robots: applied.robots ?? (await robotsFor("category", slug)),
  };
}

export async function SegmentView({ citySlug, slug }: { citySlug: string; slug: string }) {
  const [tree, segments] = await Promise.all([getCategories(), getSegments()]);
  const segment = segments.find((s) => s.slug === slug);
  /* The resolver said this was a segment, so the taxonomy read must have failed or raced with a
     rename. 404 rather than an empty page: there is nothing truthful to render. */
  if (!segment) notFound();

  return (
    <TaxonomyView
      citySlug={citySlug}
      tree={tree}
      name={segment.name}
      crumbs={[
        { label: "Home", href: "/" },
        { label: DEFAULT_CITY_NAME, href: cityPath(citySlug) },
        { label: segment.name },
      ]}
      subtitle={
        segment.categories.length === 0
          ? undefined
          : `${segment.categories.length} ${
              segment.categories.length === 1 ? "category" : "categories"
            } under ${segment.name.toLowerCase()}`
      }
      children_={segment.categories}
    />
  );
}

export async function CategoryView({ citySlug, slug }: { citySlug: string; slug: string }) {
  const tree = await getCategories();
  const found = tree.find((c) => c.slug === slug);
  if (!found) notFound();

  const crumbs: Crumb[] = [
    { label: "Home", href: "/" },
    { label: DEFAULT_CITY_NAME, href: cityPath(citySlug) },
  ];
  // The segment above it, when it has one. A category may legitimately have none while somebody
  // decides where it belongs, and then the trail simply has one crumb fewer.
  if (found.segmentSlug && found.segmentName) {
    crumbs.push({ label: found.segmentName, href: categoryPath(found.segmentSlug, citySlug) });
  }
  crumbs.push({ label: found.name });

  return (
    <TaxonomyView
      citySlug={citySlug}
      tree={tree}
      name={found.name}
      crumbs={crumbs}
      subtitle={
        found.children.length === 0
          ? undefined
          : `${found.children.length} kinds of ${found.name.toLowerCase()} to choose from`
      }
      children_={found.children}
    />
  );
}

/** The markup both tiers share. `children_` is named around React's own `children` prop. */
function TaxonomyView({
  citySlug,
  tree,
  name,
  crumbs,
  subtitle,
  children_,
}: {
  citySlug: string;
  tree: Awaited<ReturnType<typeof getCategories>>;
  name: string;
  crumbs: Crumb[];
  subtitle?: string;
  children_: Child[];
}) {
  return (
    <>
      <PageHero
        crumbs={crumbs}
        title={
          <>
            {name} in <span className="text-[#42d0dc]">{DEFAULT_CITY_NAME}</span>
          </>
        }
        subtitle={subtitle}
      />

      <main className="mx-auto max-w-5xl px-5 pt-8 pb-16 sm:px-8">
        <SearchBox categories={toSearchCategories(tree)} />

        {children_.length === 0 ? (
          <p className="mt-4 text-neutral-600">Nothing listed under {name} yet.</p>
        ) : (
          <>
            <p className="mt-1 text-sm text-neutral-500">Pick what you are looking for.</p>

            {/* Each card carries the category's picture where the original site had one, and its
                drawn icon where it does not — see CategoryThumb. The layout is the same either
                way, so filling the image map in later changes nothing structural. */}
            <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {children_.map((child) => (
                <li key={child.slug}>
                  <Link
                    href={categoryPath(child.slug, citySlug)}
                    className="flex items-center gap-3 rounded-xl border border-line bg-white p-3 font-bold text-ink shadow-[0_6px_18px_#002a340a] transition hover:border-brand-700 hover:shadow-[0_10px_24px_#002a3414]"
                  >
                    <CategoryThumb slug={child.slug} name={child.name} className="size-14 shrink-0" />
                    <span className="min-w-0">
                      {child.name}
                      {child.subcategoryCount && child.subcategoryCount > 0 ? (
                        <span className="block text-xs font-bold text-muted">
                          {child.subcategoryCount} {child.subcategoryCount === 1 ? "kind" : "kinds"}
                        </span>
                      ) : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>

            <JsonLd
              data={{
                "@context": "https://schema.org",
                "@type": "ItemList",
                name: `${name} in ${DEFAULT_CITY_NAME}`,
                itemListElement: children_.map((child, index) => ({
                  "@type": "ListItem",
                  position: index + 1,
                  url: absoluteUrl(categoryPath(child.slug, citySlug)),
                  name: child.name,
                })),
              }}
            />
          </>
        )}
      </main>
    </>
  );
}
