import type { Metadata } from "next";
import Link from "next/link";
import { Marquee } from "@/components/Marquee";
import { JsonLd } from "@/components/JsonLd";
import { SearchBox } from "@/components/SearchBox";
import { BusinessCard } from "@/components/ui/BusinessCard";
import { FeaturedBusiness } from "@/components/ui/FeaturedBusiness";
import { ButtonLink } from "@/components/ui/Button";
import { CategoryCard } from "@/components/ui/CategoryCard";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { SectionHeading } from "@/components/ui/SectionHeading";
import {
  getCategories,
  getHighlights,
  getHomepageCuration,
  getPageMeta,
  getSearchPlaceholders,
  withPageMeta,
} from "@/lib/api";
import { BRAND_NAME, DEFAULT_CITY, DEFAULT_CITY_NAME } from "@/lib/brand";
import { toSearchCategories } from "@/lib/categories";
import { absoluteUrl } from "@/lib/format";
import { categoryPath } from "@/lib/urls";

// Fetches live data, so it must render per request (never at build time).
export const dynamic = "force-dynamic";

/** How many of each thing the homepage shows. Enough to fill the grids, not enough to be a listing page. */
const CATEGORY_CARDS = 8;
const ITEMS_PER_CARD = 4;

/*
 * The shared measurements, in one place, because the sections used to set their own: one grid was
 * capped at 1600px and the next at 1500px, so their left edges did not line up down the page. Every
 * section below uses SECTION for its padding and SHELL for its width, which is what makes the page
 * read as one column rather than several.
 *
 * The side padding is split out as SECTION_X only so that one section — Trending, below — can keep
 * it exactly while setting its own vertical rhythm. The left edge is still shared, which is the
 * part that matters.
 */
const SECTION_X = "px-5 sm:px-8 lg:px-12 xl:px-16";
const SECTION = `${SECTION_X} py-16 sm:py-20 lg:py-28`;
const SHELL = "mx-auto w-full max-w-[1480px]";

/**
 * Trending's own vertical padding: about half of SECTION's.
 *
 * It is the one section on a near-black background, so its padding is not just space — it is a
 * black band, and at `py-28` the band was far taller than the row of logos inside it. The side
 * padding and the shell are unchanged, so it still lines up with every section above and below.
 */
const TRENDING_SECTION = `${SECTION_X} py-8 sm:py-10 lg:py-12`;

/**
 * The card grid, used by Trending alone (the Featured row has its own, tighter one).
 *
 * The row gaps are set against the size of the circles in `BusinessCard`: they were spaced for a
 * card half again as large as the one drawn now.
 */
const CARD_GRID = "grid grid-cols-2 gap-x-5 gap-y-6 sm:gap-x-8 sm:gap-y-8 lg:grid-cols-4 lg:gap-x-10 lg:gap-y-10";

/**
 * The home page's own title and description.
 *
 * It had none, inheriting the site defaults from the root layout — which was fine until staff
 * could write one. This keeps those defaults as the fallback and lets an override replace them,
 * so the admin panel's "Home page" form does something.
 */
export async function generateMetadata(): Promise<Metadata> {
  const override = await getPageMeta("static", "home");
  /* With no override only the canonical is set here, so the layout's defaults still apply
     untouched. The canonical is not optional: the front page had none at all, which leaves every
     tracking-parameter copy of it looking like a separate page. */
  return {
    ...(override ? withPageMeta({}, override) : {}),
    alternates: { canonical: absoluteUrl("/") },
  };
}

export default async function HomePage() {
  const tree = await getCategories();

  /*
   * Both shelves come from the database, and they are deliberately different kinds of thing.
   * Featured is chosen by hand on the super-admin surface, so it is a recommendation someone made
   * and signed their name to. Trending is "most enquiries, favourites and approved reviews in the
   * last 30 days" — measured events, not a score this site made up, and nobody can put a business
   * on it. Either can legitimately come back empty (nothing featured yet, no activity yet), and a
   * shelf with nothing in it is skipped rather than padded out with whatever else was to hand.
   */
  const highlights = await getHighlights(DEFAULT_CITY);

  // Hint text staff configured in the admin panel. Empty is normal and leaves the built-in wording.
  const placeholders = await getSearchPlaceholders();

  /* What staff have curated for this page (S0025): which categories lead it, and the lines on the
     strip. Both are empty until somebody curates one, and the fallbacks below are what this page
     did before either existed, so an empty answer is not a degraded page. */
  const curation = await getHomepageCuration();

  /* The chips under the search box. Staff-chosen categories win when there are any; otherwise the
     first seven top-level categories, which is what this row has always shown. A curated
     subcategory links to /parent/child, a curated top-level one to /parent.

     `categoryPath` builds both, rather than a template literal written out again here: this is
     where that copy lost its interpolations and left every chip pointing at `//` — a
     protocol-relative URL that leaves the site — or at `/`. The repeated addresses were also the
     `key` below, so they were duplicate React keys at the same time. One correct address fixes
     both, and nothing here can produce a duplicate: a category is popular by a flag on its own row
     (S0025), so it appears in this list at most once, and its path is unique to it.

     `parentSlug` is no longer read: every tier sits one segment under the city now, so a curated
     subcategory and a curated top-level category have the same shape of address. */
  const quickLinks =
    curation.popularCategories.length > 0 ?
      curation.popularCategories.map((category) => ({
        slug: category.slug,
        name: category.name,
        href: categoryPath(category.slug),
        iconKey: category.iconKey,
        iconUrl: category.iconUrl,
      }))
    /* The fallback list comes from the category tree, which carries no icon: these seven are
       top-level categories, so each one falls back to the icon its slug has always had. */
    : tree.slice(0, 7).map((parent) => ({
        slug: parent.slug,
        name: parent.name,
        href: categoryPath(parent.slug),
        iconKey: null,
        iconUrl: null,
      }));

  return (
    <main>
      {/* Who this site is and how to search it, in the form crawlers read. The listing pages have
          carried LocalBusiness from the start; the homepage carried nothing, so nothing told a
          search engine what the site as a whole is. SearchAction is what a sitelinks search box is
          built from. */}
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Organization",
              "@id": absoluteUrl("/#organization"),
              name: BRAND_NAME,
              url: absoluteUrl("/"),
              logo: absoluteUrl("/hyderabad-links-logo.png"),
              areaServed: { "@type": "City", name: DEFAULT_CITY_NAME },
            },
            {
              "@type": "WebSite",
              "@id": absoluteUrl("/#website"),
              name: BRAND_NAME,
              url: absoluteUrl("/"),
              publisher: { "@id": absoluteUrl("/#organization") },
              potentialAction: {
                "@type": "SearchAction",
                target: {
                  "@type": "EntryPoint",
                  urlTemplate: absoluteUrl("/search?q={search_term_string}"),
                },
                "query-input": "required name=search_term_string",
              },
            },
          ],
        }}
      />
      {/* The scrolling strip the original site had across the top. It replaces three fixed
          sentences that said what the site does; a row of real categories says the same thing and
          every word of it is a link somewhere. */}
      <Marquee tree={tree} lines={curation.scrollingText} />

      {/* Hero. The city illustration is the original site's own background, served from /public
          rather than next/image: it is one fixed decorative file at a known size, and a plain
          <img> under the content lets it cover the section without registering a host. */}
      {/* The hero shares the page gutter so its text starts on the same line as every section
          below it; without that it sat 44px further left than the rest of the page at desktop width. */}
      <section className="relative isolate overflow-hidden bg-night px-5 py-16 text-white sm:px-8 sm:py-20 lg:px-12 lg:py-24 xl:px-16">
        <img
          src="/images/hero-city.jpg"
          alt=""
          aria-hidden="true"
          className="absolute inset-0 -z-20 h-full w-full object-cover"
        />
        {/* Over the photograph, so the headline keeps its contrast wherever the image is light. */}
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[linear-gradient(110deg,#00242ccc_0%,#003a47b3_55%,#062a34cc_100%)]" />
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_15%_35%,#0d7b8c55,transparent_30%),radial-gradient(ellipse_at_80%_30%,#12647755,transparent_33%)]"
        />

        <div className="mx-auto w-full max-w-[1050px] text-center">
          <p className="text-[11px] font-black tracking-[0.22em] text-brand-400">YOUR CITY. YOUR BUSINESSES.</p>
          <h1 className="mt-3 text-4xl leading-[1.06] font-black tracking-tight sm:text-5xl lg:text-6xl">
            Discover Hyderabad.
            <br />
            <span className="text-[#42d0dc]">Connect locally.</span>
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-base text-brand-100 sm:text-[17px]">
            Find local businesses, services and professionals across Hyderabad &mdash; all in one place.
          </p>

          <div className="mx-auto mt-7 max-w-3xl text-left">
            <SearchBox categories={toSearchCategories(tree)} placeholders={placeholders} showAllListings />
          </div>

          {/* The original's category chips under the search box. This row already did that job —
              an icon and a name per category, each linking to a real page — so it is the existing
              nav rather than a second strip of chips saying the same thing twice. */}
          {quickLinks.length > 0 ? (
            <nav aria-label="Popular categories" className="mt-9 flex flex-wrap justify-center gap-x-6 gap-y-4">
              {quickLinks.map((parent) => (
                <a
                  key={parent.href}
                  href={parent.href}
                  className="flex min-w-[64px] flex-col items-center gap-2 text-[11px] font-bold text-white sm:text-xs"
                >
                  <span
                    aria-hidden="true"
                    className="grid h-10 w-10 place-items-center rounded-full border border-brand-300/70 bg-white/5 text-lg font-black text-[#7de3e9] transition hover:-translate-y-0.5 hover:bg-brand-500 hover:text-white sm:h-11 sm:w-11"
                  >
                    <CategoryIcon
                      slug={parent.slug}
                      name={parent.name}
                      iconKey={parent.iconKey}
                      iconUrl={parent.iconUrl}
                      className="h-5 w-5 sm:h-[22px] sm:w-[22px]"
                    />
                  </span>
                  {parent.name}
                </a>
              ))}
            </nav>
          ) : null}
        </div>
      </section>

      {/*
        Featured, directly under the hero: the businesses the team has chosen are the first thing
        the page says after "what are you looking for". It is a glance, not a grid to study — a
        circle and a name each — so it introduces the directory without pushing everything else
        below the fold the way eight full cards did.

        No kicker and no description. The heading is the whole claim.
      */}
      {highlights.featured.length > 0 ? (
        <section className={`border-b border-brand-100 bg-brand-50/60 ${SECTION}`}>
          <div className={SHELL}>
            <h2 className="mb-8 border-b border-dashed border-brand-200 pb-4 text-center text-sm font-black tracking-[0.22em] text-brand-700 sm:text-base">
              FEATURED BUSINESSES
            </h2>
            {/* Four across on a phone, eight on a wide screen: one row either way. */}
            <div className="grid grid-cols-3 gap-x-3 gap-y-8 min-[420px]:grid-cols-4 sm:gap-x-6 lg:grid-cols-8 lg:gap-x-8">
              {highlights.featured.map((listing) => (
                <FeaturedBusiness
                  key={listing.url}
                  name={listing.name}
                  href={listing.url}
                  imageUrl={listing.logoUrl ?? listing.photoUrl}
                />
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {/*
        Named shelves, each with a heading somebody wrote — "Best cafes in Madhapur" and so on.
        They sit between Featured and Trending: more specific than the first, still editorial
        rather than earned like the second.

        A shelf with no live listings never reaches here (the API leaves it out), so this cannot
        render a heading over an empty row.
      */}
      {highlights.featuredGroups.map((group) => (
        <section key={group.slug} className={`border-b border-brand-100 ${SECTION}`}>
          <div className={SHELL}>
            <h2 className="mb-2 text-center text-xl font-black tracking-tight text-brand-800 sm:text-2xl">
              {group.title}
            </h2>
            {group.subtitle ? (
              <p className="mx-auto mb-3 max-w-2xl text-center text-[15px] text-muted">{group.subtitle}</p>
            ) : (
              <div className="mb-3" />
            )}
            {/* The shelf is capped, so each one gets its own page — the original's `hplg` route. */}
            <p className="mb-8 text-center">
              <Link
                href={`/groups/${group.slug}`}
                className="inline-flex min-h-6 items-center text-sm font-black text-brand-700 hover:underline"
              >
                See all <span aria-hidden="true">&rarr;</span>
              </Link>
            </p>
            <div className="grid grid-cols-3 gap-x-3 gap-y-8 min-[420px]:grid-cols-4 sm:gap-x-6 lg:grid-cols-8 lg:gap-x-8">
              {group.listings.map((listing) => (
                <FeaturedBusiness
                  key={listing.url}
                  name={listing.name}
                  href={listing.url}
                  imageUrl={listing.logoUrl ?? listing.photoUrl}
                />
              ))}
            </div>
          </div>
        </section>
      ))}

      {/*
        Trending. Replaces the old "Businesses on Hyderabad Links" shelf, which existed only because
        there was nothing real to rank by; there is now. The subtitle states the measure, so the
        ordering is something a visitor can judge rather than take on trust.
      */}
      {highlights.trending.length > 0 ? (
        <section className={`bg-night text-white ${TRENDING_SECTION}`}>
          <div className={SHELL}>
            <SectionHeading
              onDark
              mark="&#9832;"
              kicker="BUSY RIGHT NOW"
              title={
                <>
                  Trending <span className="text-brand-200">in Hyderabad</span>
                </>
              }
            />
            <p className="mx-auto -mt-4 mb-6 max-w-2xl text-center text-[15px] leading-relaxed text-brand-100 lg:mb-8">
              The businesses people have contacted, saved and reviewed most in the last{" "}
              {highlights.trendingWindowDays} days.
            </p>
            <div className={CARD_GRID}>
              {highlights.trending.map((listing) => (
                <BusinessCard
                  key={listing.url}
                  tone="dark"
                  name={listing.name}
                  categoryName={listing.categoryName}
                  href={listing.url}
                  imageUrl={listing.logoUrl ?? listing.photoUrl}
                  verified={listing.verified}
                />
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {/*
        Browsing by category, below both shelves. The shelves answer "show me something"; this
        answers "I know roughly what I want", which is the slower of the two intents and so belongs
        after them.

        The category tree degrades to an empty list when the API cannot be reached (see
        getCategories), so this section is skipped rather than left as a heading over an empty grid.
      */}
      {tree.length > 0 ? (
        <section id="most-searched" className={SECTION}>
          <div className={SHELL}>
            <SectionHeading
              mark="&#8981;"
              kicker="FIND WHAT YOU NEED"
              title={
                <>
                  Most Searched Businesses &amp; Services <span className="text-[#294d56]">in Hyderabad</span>
                </>
              }
            />
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:gap-7 lg:grid-cols-4 lg:gap-10">
              {tree.slice(0, CATEGORY_CARDS).map((parent) => (
                <CategoryCard
                  key={parent.slug}
                  title={parent.name}
                  items={parent.children.slice(0, ITEMS_PER_CARD)}
                />
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <section className="border-t border-brand-200 bg-brand-50 px-5 py-14 sm:px-8 sm:py-16 lg:px-12 xl:px-16">
        <div className={`flex flex-col items-start justify-between gap-8 sm:flex-row sm:items-center ${SHELL}`}>
          <div className="max-w-xl">
            <p className="text-[11px] font-black tracking-[0.22em] text-muted">ARE YOU A BUSINESS OWNER?</p>
            <h2 className="mt-3 text-2xl leading-tight font-black text-brand-800 sm:text-3xl">
              Make your business easier to discover.
            </h2>
            <p className="mt-3 leading-relaxed text-muted">
              Bring your business details and digital profiles together on Hyderabad Links.
            </p>
          </div>
          <ButtonLink tone="cta" href="/login" className="shrink-0">
            List your business <span aria-hidden="true">&rarr;</span>
          </ButtonLink>
        </div>
      </section>
    </main>
  );
}
