# URLs, redirects and indexing

How a public address is turned into a page, where every rule lives, and what is deliberately left
undone. Decisions D61–D77 in `decisions.md` are the record of *why*; this is the map.

## The shapes

```
/                                     the homepage (its own route)
/hyderabad                            the city
/hyderabad/food                       a segment
/hyderabad/restaurants-and-food       a category
/hyderabad/restaurants                a subcategory, city-wide
/hyderabad/beeramguda                 a locality
/hyderabad/beeramguda/restaurants     a subcategory in a locality
/restaurants/beeramguda/sri-krishna   one listing
```

**A business address carries no city (D82).** Landing pages are city-first, because on those pages
the city is the subject. The business page is not: it is the page that has to rank and the only
address anybody types, prints or shares, and its three segments are what somebody actually searches
— what the business does, where it is, which business. The city repeated what the area already
said, in front of every listing URL in the directory, and it was the segment that stopped the
scheme reaching a second city without either rewriting every business address or carrying a city
word the locality already implies.

Three more things follow from that picture and are easy to miss.

**A business page and a category-in-area page are both three segments**, and the only thing that
tells them apart is the first one: `/hyderabad/beeramguda/restaurants` is "restaurants in
Beeramguda" and `/restaurants/beeramguda/sri-krishna` is one business. The resolver tries the city
first at that depth, exactly as it already did at depth 1. It has to: `dbo.url_slugs` keeps a
locality apart from a category inside a city (`city:<id>`) and cities in `root`, so the registry
does not by itself refuse a category slugged like a city — the ordering decides that case rather
than whichever lookup happened to run first.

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

The business cutover is one of them, and the one that carries the most: every listing URL this
directory has ever published and had indexed is `/{city}/{area}/{category}/{business}`, and each
one is now a 308 to `/{category}/{area}/{business}`. Depth 4 renders nothing at all any more, so
the three leading segments are not even read — the slug identifies the listing (S0015) and the
target is rebuilt from the row, which is also why a business refiled or moved since its URL was
indexed still lands in the right place in one hop. The first two segments of a business address,
`/{category}/{area}`, are not a page either; they 308 to the category-in-area page, because a 404
for the parent of a page that exists is the sort of gap this file is otherwise about.

**Data-driven.** A rename is not derivable, so `dbo.slug_history` records it. `/hyderabad/cafes`
after "Cafes" became "Coffee Shops" resolves through a history row.

Both produce **one hop**. Every segment is resolved to the slug it carries now *before* the target
is built, which is what stops `/hyderabad/beeramguda-old/cafes` from redirecting to
`/hyderabad/beeramguda/cafes` and that from redirecting again (D68).

### A capitalised address

`/Hyderabad/Alwal` is a 308 to `/hyderabad/alwal`, not a 404. Slugs are lower case, so
`IsWellFormedSlug` refuses an upper-case letter before any lookup — which is right for `.env` and
wrong for a URL that arrived from a printed board, a messaging app that title-cases, or a partner's
CMS. The path is lower-cased and resolved again, and if *that* is itself a redirect its answer is
passed straight through, so a capitalised legacy address is still one hop.

### A deleted listing's address

A renamed listing redirects through `dbo.slug_history`. A deleted one used to redirect nowhere: the
row is gone, so there is no identity for a history row to point at, and
`/hyderabad/nacharam/car-repair-and-service/rithik-automotives` — an address this directory
advertised in its own sitemap — became a bare 404.

`dbo.url_tombstones` (S0040) records, at the moment of deletion, the one thing still true about the
address: which area and category the business was in. **Two rows per deletion since D82** — the
canonical address and the city-first one — because the city-first address is the one in the index
and on printed cards, and retiring only the new one would mean every listing deleted after the
cutover 404ing where the links actually point. The resolver reads it **last**, only for a
path that is otherwise 404, so a live page always wins and history still beats a tombstone. A 308 to
"carpenters in Alwal" is more use to somebody than a 410, and it keeps the links pointing at that
address counting for something. Both the read and the write are wrapped in `IF OBJECT_ID(...)`, so
the API can be deployed before the migration as `docs/deployment.md` requires.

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

`?page=2` is `noindex, follow` and **its own canonical**. The two directives do different jobs and
the old pairing had one doing the other's work: `noindex` is what keeps page two out of the results,
while a canonical pointing at page one asserts that the two addresses are the same page — and they
are not, because page two holds different businesses. `follow` keeps the crawler walking to the
listings on it. `canonicalForPage` in `app/[...path]/shared.ts` is the one implementation, used by
the three paged lists under the catch-all, and `/blog` and `/verified` follow the same rule.

A `?category=` view is different in kind and still consolidates: it is a narrower slice of the same
collection, and the page that should rank for verified cafes is the cafes page.

**Pair links are filtered.** A locality page used to link every subcategory in the directory — 134
links on each of 103 area pages, so 13,802 `/{city}/{area}/{subcategory}` addresses, three of which
had a listing. The rest answered 200 and `noindex, follow`: not indexed, but fetched, two internal
links each. Both list pages now link only the pairs `PageEligibilityReader` produces, which is the
same list the sitemap is filtered through, so the site links to exactly the pages it advertises.
When the verdicts cannot be read nothing is linked, because the sitemap omits those pages in the
same outage and the two must not disagree. `scripts/check-eligible-pair-links.test.mjs` holds it.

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
- **A placeholder slug is replaced at the first save, not kept.** "Add your business" creates the
  row before the owner has typed anything, so it is minted `new-<user>-<seconds>` — `slug` is NOT
  NULL and unique directory-wide. `StagedListings.ClearPlaceholderAsync` now mints the real slug
  from the business name before it clears the flag. This is the listing's *first* slug and not a
  rename, so D63 is untouched and **no `slug_history` row is written**: a placeholder is an
  unpublished draft by `listings_placeholder_is_a_draft` (S0034), so the generated slug never
  addressed anything. Before this, nothing replaced it and a listing named "Anuraagam" went live at
  `/event-organisers/beeramguda/new-97-219347101`.
- **No SEO override for the city page.** `page_meta`'s CHECK cannot hold one, and widening it is
  staff-website work (D75).
- **No SEO override for a locality-plus-subcategory pair.** `page_meta` is keyed by one entity and
  there is no such entity.
- **No sitemap index.** One file, capped at 50,000 URLs, with `truncated` logged as an error when
  the cap is hit. Splitting it is the next step and is not needed at today's size.
- **No transliteration out of Arabic script.** Urdu is written without short vowels, so `مکان` has
  several defensible romanisations and none is derivable from the characters. Those names fall back
  to the placeholder slug; `npm run db:reslug` lists them for a staff rename. Telugu, Devanagari and
  Latin accents *are* transliterated (`Listings/Transliteration.cs`).
- **No `revalidate` after a rename from the staff side** (D74).

## Running the reports

Both are SELECT only and local.

```powershell
npm run db:slug-collisions   # can the registry be built? Run this BEFORE S0038
npm run db:url-map           # old address -> new address, for every row
npm run db:reslug            # listings whose slug is not the slug their name produces
```

`db:reslug` is the report that was missing. A listing's slug is minted from its name at creation and
an owner's rename deliberately never moves it (D63), so a listing created under a provisional name
kept a provisional address for ever and nothing said so — "Rithik automotives" was living at
`/…/new-94-218565486`. It reports by default and corrects with `--apply`, taking the same two steps
`RenameByStaffAsync` does, in the same order: record the old slug in `dbo.slug_history`, then update
`dbo.listings.slug`, each listing in its own transaction. So an existing address keeps working as a
one-hop 308. A slug that is `sri-krishna-2` because another "Sri Krishna" got there first is
reported and left alone: the suffix is the right answer.

It reads **every listing that is or could still become public** — drafts and queued listings as
well as active ones — because a slug is wrong from the moment the listing is created, which is while
it is a draft; an active-only report can only ever find the fault after the address is indexed and
shared. Placeholders and staged copies are excluded, since their generated slugs are correct
stand-ins for rows that have no public page, and `archived` is excluded as gone for good. The report
separates an **escaped placeholder** (a defect in the address) from a **business renamed after
creation** (a judgement call for staff), because the two read identically in a list and need
different answers.

`slug-collisions` reports a locality against a category, two cities, two localities in one city, and
any slug equal to a reserved word. S0038 refuses to apply while any of those exists, and finding
that out from a report beats finding it out from a failed migration mid-deployment.

## Tests that hold this together

| File | What it would catch |
|---|---|
| `BusinessDirectory.UnitTests/UrlResolverTests.cs` | the whole resolution table, including redirect chains |
| `BusinessDirectory.UnitTests/IndexEligibilityTests.cs` | a gate that lets a thin page through |
| `BusinessDirectory.UnitTests/PublicUrlTests.cs` | a handler building a path by hand, or a city segment back in a business address |
| `scripts/check-url-parity.test.mjs` | `lib/urls.ts` and `PublicUrl.cs` drifting apart |
| `scripts/check-reserved-slugs.test.mjs` | a new static route whose word a slug could shadow |
| `scripts/check-cache-tags.test.mjs` | a tag declared, sent or allowed in only two of three places |
| `scripts/check-seo-coverage.test.mjs` | a page with no canonical, or an override nothing can hold |
| `scripts/check-revalidate-paths.test.mjs` | the staff site asking to refresh a path no route serves |
| `scripts/check-taxonomy-tiers.test.mjs` | the sitemap gating a segment on a parent it does not have |
| `scripts/check-eligible-pair-links.test.mjs` | a nav linking every pair again, or a paged page canonicalising to page one |
| `BusinessDirectory.UnitTests/SlugGeneratorTests.cs` | a Telugu name slugged to `business`, a slug cut mid-word, or a placeholder slug mistaken for a real one |
| `scripts/check-placeholder-slug.test.mjs` | the first save leaving the `new-<user>-<seconds>` slug in place, or deriving it before the name is written |
| `database/sqlserver/checks/placeholder_slug.sql` | a placeholder becoming public, or a minted slug colliding, against a real database |
| `database/sqlserver/checks/url_slugs.sql` | the registry and history constraints, against a real database |
