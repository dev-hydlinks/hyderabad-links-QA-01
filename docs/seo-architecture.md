# URLs, redirects and indexing

How a public address is turned into a page, where every rule lives, and what is deliberately left
undone. Decisions D61–D77 in `decisions.md` are the record of *why*; this is the map.

## The shapes

```
/                                               the homepage (its own route)
/hyderabad                                      the city
/hyderabad/food                                 a segment
/hyderabad/restaurants-and-food                 a category
/hyderabad/restaurants                          a subcategory, city-wide
/hyderabad/beeramguda                           a locality
/hyderabad/beeramguda/restaurants               a subcategory in a locality
/hyderabad/beeramguda/restaurants/sri-krishna   one listing
```

Three things follow from that picture and are easy to miss.

**All three taxonomy tiers sit at one depth.** A segment, a category and a subcategory are told
apart by what their page lists, not by where it lives, because taxonomy slugs are unique across the
whole tree (D4). That is why `PublicUrl.ForCityCategory` is one method rather than three.

**A locality and a taxonomy row share a depth too.** Nothing in `/hyderabad/restaurants` says
whether `restaurants` is an area or a kind of business. They cannot both exist, and
`dbo.url_slugs` is what refuses the second one — at write time, not at read time (D64).

**`/areas` is not a prefix.** It is the A–Z index of every locality: a real page, in the sitemap,
which must never redirect (D73). Only its detail routes moved.

## Who decides what

| Question | Owner | Where |
|---|---|---|
| What path does this row have? | API | `Listings/PublicUrl.cs` |
| What path does this link have? | website | `lib/urls.ts` |
| What does this path mean? | API | `Listings/UrlResolver.cs`, served by `/api/v1/public/resolve` |
| May this slug be used? | database | `dbo.url_slugs`, through `Listings/UrlSlugs.cs` |
| What did this slug used to be? | database | `dbo.slug_history`, through `Listings/SlugHistory.cs` |
| Should this page be indexed? | API | `Listings/IndexEligibility.cs` over `Listings/PageEligibilityReader.cs` |
| What is in the sitemap? | API | `Endpoints/PublicSitemapEndpoints.cs`, from the same reader |

Two of those rows exist because the alternative was tried and failed.

`PublicUrl.cs` is one method per shape because **a path built in seven places is changed in six**.
When the listing path last changed, six call sites were updated and two were not: every link from
`/my/saved` and `/my/profile` to a listing was a 404 in production, and nothing failed on it.
`PublicUrlTests.No_handler_builds_a_public_path_by_hand` reads the source for interpolated paths so
that cannot recur, and `scripts/check-url-parity.test.mjs` compares `PublicUrl.cs` against
`lib/urls.ts` shape by shape, because they are two codebases describing one scheme.

`IndexEligibility` is one decision because **two decisions disagreed**. The sitemap listed every
active category with no condition on anything existing beneath it; each page set `noindex` when its
own search came back empty. 139 of the 167 URLs in the QA sitemap pointed at a page asking crawlers
to stay away (D69).

## Resolving a path

The website has exactly one dynamic route left: `app/[...path]/page.tsx`. It asks
`/api/v1/public/resolve` what the path is and does as it is told — render a view, `permanentRedirect`
(308), or `notFound` (404). It decides nothing itself (D67).

A **required** catch-all, not an optional one: `[[...path]]` would also match `/`, and Next.js
refuses that beside `app/page.tsx`.

**Static routes still win.** Next.js prefers a literal segment at every depth, so `/areas`,
`/search`, `/categories`, `/blog`, `/login`, `/account`, `/my` and the rest never reach the
catch-all. The other half of that is `UrlSlugs.ReservedFirstSegments`, which refuses a city, area or
category slug that one of those folders would shadow — a locality slugged `blog` would otherwise be
created without complaint, appear in the menu, and have its link serve the blog.
`scripts/check-reserved-slugs.test.mjs` asserts that every first-level route folder is in that list,
because the list is in C# and the routes are folders in a Next.js app, and nothing else connects
them.

### The two kinds of redirect

**Deterministic.** The cutover redirects need no data at all: the old path and the new one are both
functions of the same row, so the resolver recognises an old shape and rebuilds the new one.
`/food/cafes/sri-krishna`, `/areas/beeramguda`, `/beeramguda/restaurants` typed without a prefix —
all of these.

**Data-driven.** A rename is not derivable, so `dbo.slug_history` records it. `/hyderabad/cafes`
after "Cafes" became "Coffee Shops" resolves through a history row.

Both produce **one hop**. Every segment is resolved to the slug it carries now *before* the target
is built, which is what stops `/hyderabad/beeramguda-old/cafes` from redirecting to
`/hyderabad/beeramguda/cafes` and that from redirecting again (D68).

### When the answer is 404

- Nothing claims the slug.
- A locality name that two cities share, on the bare courtesy path (D72).
- Two `slug_history` claimants on one listing slug — "no verified identity" (D76).
- A retired locality or category: not a page, and not a redirect target either (D77).
- Deeper than `UrlResolver.MaxDepth`.

A listing whose slug is not in use now resolves **only** through a history row carrying its
`listings.id`. Never by name similarity: a redirect built on resemblance walks somebody to a
different company and tells a search engine the two URLs are one page.

### When the answer is a 500

`resolvePath` returns null only when the API is unreachable; a path that genuinely means nothing
comes back as `kind: "notFound"` with a 200. The catch-all throws in the first case rather than
calling `notFound()`, because **reporting an outage as 404 would tell a crawler that every page on
the site had been removed**, silently.

## Indexing

One call, `IndexEligibility.Decide(kind, facts, thresholds)`, reached two ways:

- the sitemap filters `PageEligibilityReader`'s pages through it;
- each page's `generateMetadata` reads the same verdict from `/api/v1/public/page-eligibility`.

Three gates, configured under `Seo:Indexing`:

| Gate | Setting | Default | Meaning |
|---|---|---|---|
| presence | `MinListings` | 1 | the page has something on it |
| sufficiency | `MinCompleteListings` | 0 (off) | enough of them are filled in |
| distinctness | `MinDistinctFraction` | 0 (off) | a locality page is not just the city page again |

**Only presence is active**, at one listing. The other two are configured off rather than absent, so
turning one on is a setting and not a code change. No arbitrary threshold was invented.

Two rules sit above the gates. A segment with no categories assigned, or a category with no
subcategories, is not indexable whatever its listing count — it is a heading with nothing under it,
and eligibility therefore becomes true on its own as soon as categories are assigned and active
listings appear. And a **missing verdict means no** (D71): a pair with no listings is absent from
the list by design, an unreachable API yields an empty list, and in both cases the sitemap omits the
page too, so the two still agree.

A staff `noindex` override always wins: somebody decided it deliberately.

`?page=2` and `?category=` views are `noindex, follow` with the canonical pointing at the unpaged
page. They carry nothing page one does not reach, and `follow` keeps the crawler walking to the
listings. That applies to `/blog`, `/verified` and every paged list under the catch-all.

## Cache invalidation

Four tags, declared once in `lib/api.ts` and listed in `CACHE_TAGS`: `page-meta`, `sitemap`,
`page-eligibility`, `taxonomy`. `/api/revalidate` derives its allow-list from that same constant —
a second hand-written list is the defect — and always expires all four, because the paths a caller
names are not enough: `revalidatePath` re-renders a page and the re-render then reads the same
still-valid shared fetch. That is not theory; a published blog post once took eleven minutes to
appear on an index that had been "refreshed". `scripts/check-cache-tags.test.mjs` holds the three
places a tag appears in step.

The staff website is unchanged (D74), so `/api/revalidate` translates the `/areas/**` paths it
sends. The limit is stated in D74 rather than claimed away.

## Structured data

`BreadcrumbList` is emitted by `PageHero` from the same `crumbs` array that draws the visible trail,
so the two cannot drift, and all seventeen crumb-bearing templates got it at once. `LocalBusiness`,
`ItemList`, `FAQPage`, `BlogPosting`, `Organization` and `WebSite`/`SearchAction` are where they
were.

## What is deliberately not done

- **No manual slug override.** A third source of truth for the same string; the two that already
  disagreed are what this release fixes (D62).
- **No SEO override for the city page.** `page_meta`'s CHECK cannot hold one, and widening it is
  staff-website work (D75).
- **No SEO override for a locality-plus-subcategory pair.** `page_meta` is keyed by one entity and
  there is no such entity.
- **No sitemap index.** One file, capped at 50,000 URLs, with `truncated` logged as an error when
  the cap is hit. Splitting it is the next step and is not needed at today's size.
- **No `revalidate` after a rename from the staff side** (D74).

## Running the reports

Both are SELECT only and local.

```powershell
npm run db:slug-collisions   # can the registry be built? Run this BEFORE S0038
npm run db:url-map           # old address -> new address, for every row
```

`slug-collisions` reports a locality against a category, two cities, two localities in one city, and
any slug equal to a reserved word. S0038 refuses to apply while any of those exists, and finding
that out from a report beats finding it out from a failed migration mid-deployment.

## Tests that hold this together

| File | What it would catch |
|---|---|
| `BusinessDirectory.UnitTests/UrlResolverTests.cs` | the whole resolution table, including redirect chains |
| `BusinessDirectory.UnitTests/IndexEligibilityTests.cs` | a gate that lets a thin page through |
| `BusinessDirectory.UnitTests/PublicUrlTests.cs` | a handler building a path by hand |
| `scripts/check-url-parity.test.mjs` | `lib/urls.ts` and `PublicUrl.cs` drifting apart |
| `scripts/check-reserved-slugs.test.mjs` | a new static route whose word a slug could shadow |
| `scripts/check-cache-tags.test.mjs` | a tag declared, sent or allowed in only two of three places |
| `scripts/check-seo-coverage.test.mjs` | a page with no canonical, or an override nothing can hold |
| `scripts/check-revalidate-paths.test.mjs` | the staff site asking to refresh a path no route serves |
| `scripts/check-taxonomy-tiers.test.mjs` | the sitemap gating a segment on a parent it does not have |
| `database/sqlserver/checks/url_slugs.sql` | the registry and history constraints, against a real database |
