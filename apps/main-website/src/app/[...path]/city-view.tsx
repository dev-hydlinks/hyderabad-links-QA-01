import type { Metadata } from "next";
import Link from "next/link";
import { CategoryThumb } from "@/components/CategoryThumb";
import { JsonLd } from "@/components/JsonLd";
import { PageHero } from "@/components/PageHero";
import { SearchBox } from "@/components/SearchBox";
import { getCategories, getLocalities, getSegments } from "@/lib/api";
import { DEFAULT_CITY_NAME } from "@/lib/brand";
import { toSearchCategories } from "@/lib/categories";
import { absoluteUrl } from "@/lib/format";
import { categoryPath, cityPath, legacy, localityPath } from "@/lib/urls";
import { robotsFor } from "./shared";

/**
 * `/hyderabad` — the city's own page, and the root of every path below it.
 *
 * <b>It did not exist before the city-first cutover</b>, which is why the scheme needed one: every
 * other page now hangs off it, and a breadcrumb trail whose second crumb pointed at nothing would
 * be a link to a 404 on every inner page of the site. It is also the page a crawler reaches first
 * from the homepage, so it is where the taxonomy is laid out in full.
 *
 * How many areas to show was the one real choice. All of them is `/areas`, which exists and is
 * linked from here; a city page that reprinted the A–Z index would be two pages competing to be
 * the answer to the same query. So this shows a sample and sends people there for the rest.
 */
const AREAS_SHOWN = 24;

/**
 * <b>No staff SEO override is read here, and that is a limitation rather than a choice.</b>
 *
 * `page_meta`'s CHECK constraint (S0021) allows an `entity_type` of listing, category, locality or
 * static and nothing else, and the admin panel's picker offers the same four. A `getPageMeta("city",
 * …)` lookup would therefore match no row that can exist — which is precisely the defect
 * `check-seo-coverage.test.mjs` was written about, after five public screens spent months reading an
 * `entity_type` of "page" that the database could never hold.
 *
 * Giving the city page an override means a migration to widen that CHECK and a new key in
 * `AdminSeoEndpoints.StaticPageKeys`, which is staff-website work. Until then the title and
 * description below are what ships, said out loud here rather than left as a lookup that silently
 * does nothing.
 */
export async function cityMetadata(citySlug: string): Promise<Metadata> {
  return {
    title: `Business Directory in ${DEFAULT_CITY_NAME}`,
    description: `Find local businesses across ${DEFAULT_CITY_NAME} by area and by category. Call or WhatsApp them directly.`,
    alternates: { canonical: absoluteUrl(cityPath(citySlug)) },
    robots: await robotsFor("city", citySlug),
  };
}

export async function CityView({ citySlug }: { citySlug: string }) {
  const [tree, segments, localities] = await Promise.all([
    getCategories(),
    getSegments(),
    getLocalities(citySlug),
  ]);
  const areas = localities ?? [];

  /* A category with no segment still has to be reachable. Segments were added above the existing
     tree (S0030), so a category filed under none of them is the normal state of a newly created
     one -- and leaving it out of the only page that lists the whole taxonomy would make it
     invisible to a crawler. */
  const filed = new Set(segments.flatMap((segment) => segment.categories.map((c) => c.slug)));
  const unfiled = tree.filter((category) => !filed.has(category.slug));

  return (
    <>
      <PageHero
        crumbs={[{ label: "Home", href: "/" }, { label: DEFAULT_CITY_NAME }]}
        title={
          <>
            Businesses in <span className="text-[#42d0dc]">{DEFAULT_CITY_NAME}</span>
          </>
        }
        subtitle="Find a trade, a shop or a service near you."
      />

      <main className="mx-auto max-w-5xl px-5 pt-8 pb-16 sm:px-8">
        <SearchBox categories={toSearchCategories(tree)} />

        {segments.map((segment) => (
          <section key={segment.slug} className="mt-8">
            <h2 className="text-lg font-black text-ink">
              <Link href={categoryPath(segment.slug, citySlug)} className="inline-block py-0.5 hover:underline">
                {segment.name}
              </Link>
            </h2>
            <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {segment.categories.map((item) => (
                <li key={item.slug}>
                  <Link
                    href={categoryPath(item.slug, citySlug)}
                    className="flex items-center gap-3 rounded-xl border border-line bg-white p-3 font-bold text-ink shadow-[0_6px_18px_#002a340a] transition hover:border-brand-700 hover:shadow-[0_10px_24px_#002a3414]"
                  >
                    <CategoryThumb slug={item.slug} name={item.name} className="size-14 shrink-0" />
                    <span className="min-w-0">
                      {item.name}
                      {item.subcategoryCount > 0 ? (
                        <span className="block text-xs font-bold text-muted">
                          {item.subcategoryCount} {item.subcategoryCount === 1 ? "kind" : "kinds"}
                        </span>
                      ) : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}

        {unfiled.length > 0 ? (
          <section className="mt-8">
            <h2 className="text-lg font-black text-ink">More categories</h2>
            <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {unfiled.map((category) => (
                <li key={category.slug}>
                  <Link
                    href={categoryPath(category.slug, citySlug)}
                    className="flex items-center gap-3 rounded-xl border border-line bg-white p-3 font-bold text-ink shadow-[0_6px_18px_#002a340a] transition hover:border-brand-700 hover:shadow-[0_10px_24px_#002a3414]"
                  >
                    <CategoryThumb slug={category.slug} name={category.name} className="size-14 shrink-0" />
                    <span className="min-w-0">{category.name}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {areas.length > 0 ? (
          <section className="mt-10">
            <h2 className="text-lg font-black text-ink">Browse by area</h2>
            <nav aria-label="Browse by area" className="mt-3 flex flex-wrap gap-2">
              {areas.slice(0, AREAS_SHOWN).map((area) => (
                <Link
                  key={area.slug}
                  href={localityPath(area.slug, citySlug)}
                  className="rounded-full border border-neutral-300 px-3 py-1 text-sm hover:bg-neutral-50"
                >
                  {area.name}
                </Link>
              ))}
            </nav>
            {areas.length > AREAS_SHOWN ? (
              <p className="mt-3 text-sm">
                <Link href={legacy.areasIndex} className="inline-flex min-h-6 items-center font-bold text-brand-700 hover:underline">
                  All {areas.length} areas, A to Z
                </Link>
              </p>
            ) : null}
          </section>
        ) : null}

        <JsonLd
          data={{
            "@context": "https://schema.org",
            "@type": "ItemList",
            name: `Business categories in ${DEFAULT_CITY_NAME}`,
            itemListElement: [...segments, ...unfiled].map((item, index) => ({
              "@type": "ListItem",
              position: index + 1,
              url: absoluteUrl(categoryPath(item.slug, citySlug)),
              name: item.name,
            })),
          }}
        />
      </main>
    </>
  );
}
