// Shapes returned by the API (camelCase JSON). Keep in sync with backend/BusinessDirectory.Api/Endpoints.
// Later these come from the generated OpenAPI client in packages/api-client.

export type SubCategory = { slug: string; name: string; searchTerms: string[] };

/**
 * A category, with its subcategories.
 *
 * `segmentSlug` and `segmentName` are the tier above it (S0030): Food, Stays, Services and so on.
 * Optional because an API deployed before segments existed does not send them, and because a
 * category may legitimately have no segment while somebody decides where it belongs. Either way the
 * category's own page is still `/{slug}` -- a segment sits above the tree, it is not part of the
 * path.
 */
export type Category = {
  slug: string;
  name: string;
  children: SubCategory[];
  segmentSlug?: string | null;
  segmentName?: string | null;
};

/** One category as a segment lists it. */
export type SegmentCategory = { slug: string; name: string; subcategoryCount: number };

/** The top tier of the taxonomy: Segment > Category > Subcategory. */
export type Segment = { slug: string; name: string; categories: SegmentCategory[] };
export type Locality = { slug: string; name: string; latitude: number; longitude: number };

/** One row from /api/v1/public/localities/search, for the location autocomplete. */
export type LocalitySuggestion = { slug: string; name: string; cityName: string; state: string };

/** /api/v1/public/localities/nearest: the known area closest to a point, and how far away it is. */
export type NearestLocality = LocalitySuggestion & { distanceMetres: number };

export type ListingDetail = {
  slug: string;
  name: string;
  description: string | null;
  addressLine: string | null;
  pincode: string | null;
  phonePrimary: string;
  phoneWhatsapp: string | null;
  websiteUrl: string | null;
  latitude: number;
  longitude: number;
  citySlug: string;
  cityName: string;
  localitySlug: string;
  localityName: string;
  categorySlug: string;
  categoryName: string;
  url: string;
  /** Logo first, then photos, then video. Media the plan no longer covers is not in this list at all. */
  media: ListingMedia[];
  /**
   * True only while a paid period is actually running. The API derives it by comparing the
   * subscription's expiry against the clock, so a lapsed listing stops showing the badge on the
   * next request — the site never has to work out whether a subscription is still good.
   */
  isVerified: boolean;
  /**
   * The business's own website and social links, in the owner's order.
   *
   * Sent for every listing since S0029 — free, paid or lapsed. It used to be empty on anything but
   * a paid listing, because links were a Verified benefit; they are free and unlimited now, and
   * what the paid plan buys is naming them. So `label` is the owner's own wording while the plan is
   * in force and `Link 1`, `Link 2`, … while it is not. The API decides that, not this page: the
   * saved name stays in the database either way, ready for a renewal.
   */
  links: ListingLink[];
  /**
   * The week's hours, in day order. Free as well as paid — this is for the visitor, not a feature
   * sold to the owner. Empty when nobody has filled them in.
   */
  openingHours: OpeningHours[];
  /**
   * Whether the business is open at this moment, worked out by the API in Hyderabad time so that
   * a visitor in another timezone gets the shop's answer rather than their own phone's. Null when
   * no hours are recorded, which is different from being closed.
   */
  openStatus: OpenStatus | null;
  /**
   * FAQs and content sections the plan currently covers. Like `links`, the API sends none at all
   * on a free or lapsed listing rather than relying on this page to hide them.
   */
  faqs: ListingFaq[];
  contentSections: ListingContentSection[];
  /**
   * What the business offers, the languages it speaks and what it has on site. Offerings and
   * amenities are free on every plan, because they help the visitor choose; the languages list is
   * part of the Verified plan since S0041 and the API leaves it out of this array on a free or
   * lapsed listing, as it does with the FAQs.
   */
  attributes: ListingAttribute[];
  /**
   * Who to ask for. Null on a free or lapsed listing: the API gates it on the same entitlement
   * that drives the badge, so this page shows what it is given rather than deciding.
   */
  managedBy: string | null;
  /**
   * The contact person the owner typed in (S0049): who to ask for, their own number and what they
   * do there. On every plan, so unlike `managedBy` these do not disappear when a plan lapses. Any
   * of the three may be null; the page draws the block only when there is a name.
   */
  contactName: string | null;
  contactPhone: string | null;
  contactRole: string | null;
};

/** `kind` is "offering", "language" or "amenity". */
export type ListingAttribute = { kind: string; label: string };

/** `dayOfWeek` is 0 for Monday through 6 for Sunday. Times are "HH:mm" in Hyderabad. */
export type OpeningHours = {
  dayOfWeek: number;
  dayName: string;
  opens: string;
  closes: string;
};

export type OpenStatus = {
  isOpenNow: boolean;
  /** When it closes, if open now. */
  closesAt: string | null;
  /** When it next opens, if closed now. */
  opensAt: string | null;
  /** "today", "tomorrow", or a weekday name. */
  opensDay: string | null;
};

export type ListingFaq = { question: string; answer: string };

export type ListingContentSection = { heading: string; body: string };

/** One website or social link on a public listing page. The URL is always http or https. */
export type ListingLink = {
  linkType: "website" | "instagram" | "facebook" | "youtube" | "linkedin" | "x" | "other";
  label: string;
  url: string;
};

/** One file on a public listing page. */
export type ListingMedia = {
  kind: "logo" | "photo" | "video" | "award";
  url: string;
  width: number | null;
  height: number | null;
  /** An award's own heading (S0041). Null for a logo, a photo and a video. */
  label: string | null;
};

/** One URL for the sitemap. `lastModified` is only known for listings. */
export type SitemapEntry = { url: string; lastModified: string | null };

/**
 * Everything the sitemap should list.
 *
 * `pages` is every indexable page that is not a listing — the city, its segments, categories and
 * subcategories, its localities and the locality-plus-subcategory pairs that have something on
 * them. **It arrives already filtered.** The API decides indexability once
 * (`IndexEligibility`) and this website renders what it is sent, which is what stops the
 * sitemap and the pages' own robots directives disagreeing: they used to be computed separately,
 * and 139 of 167 URLs in the QA sitemap carried `noindex` on the page they pointed at.
 *
 * It replaced `localities` and `categories`, which were separate lists only because the two kinds
 * of page had separate shapes. Under city-first URLs they are the same shape.
 *
 * `truncated` is true when there are more live listings than one sitemap file may hold.
 */
export type Sitemap = {
  listings: SitemapEntry[];
  pages: SitemapEntry[];
  truncated: boolean;
};

/**
 * Whether one public page may be indexed, and why not when it may not.
 *
 * `key` is the page's own slug, or `locality/category` for a pair. `reason` is in words so the page
 * can be told apart from a page that is merely new — "no categories are assigned to this segment"
 * is something a staff member can act on.
 *
 * A page kind this list does not cover — the home page, the blog, /about — keeps whatever its own
 * template decides. An absent entry means "no opinion", not "do not index".
 */
export type PageEligibility = {
  entityType: string;
  key: string;
  path: string;
  indexable: boolean;
  reason: string;
  listings: number;
};

/**
 * What a public path means, as the API's resolver answers it.
 *
 * `kind` is `notFound`, `redirect`, or the page to render: `city`, `segment`, `category`,
 * `subcategory`, `locality`, `localityCategory` or `listing`. `target` is set only for `redirect`.
 */
export type Resolved = {
  kind:
    | "notFound"
    | "redirect"
    | "city"
    | "segment"
    | "category"
    | "subcategory"
    | "locality"
    | "localityCategory"
    | "listing";
  target: string | null;
  citySlug: string | null;
  localitySlug: string | null;
  categorySlug: string | null;
  listingSlug: string | null;
};

/** Flat, search-friendly view of the category tree (sub-categories first, then parents). */
/**
 * A category as the search box knows it, flattened so parents and subcategories sit in one list.
 *
 * `parentSlug` is null for a top-level category and its parent's slug for a subcategory. It is
 * here because a category's page lives under its parent (/shopping/supermarkets-and-groceries):
 * the slug on its own does not say where the page is.
 */
export type SearchCategory = { slug: string; name: string; terms: string[]; parentSlug: string | null };

/** One row from /api/v1/public/listings/search. distanceMetres is null unless lat/lng were sent. */
export type SearchListing = {
  slug: string;
  name: string;
  citySlug: string;
  localitySlug: string;
  localityName: string;
  categorySlug: string;
  categoryName: string;
  distanceMetres: number | null;
  addressLine: string | null;
  phonePrimary: string;
  phoneWhatsapp: string | null;
  url: string;
  /** The uploaded logo, or null when there is none - the card then shows a monogram. */
  logoUrl: string | null;
  /** The first photo, used as the card image when there is no logo. */
  photoUrl: string | null;
  /**
   * True while a paid Verified period is running. Computed by the API from the subscription period
   * against the clock, so it is never stale — the same flag the `?verified=true` filter reads.
   * (`?verified=1` is a 400: the parameter binds as a boolean, so `true` and `false` are the only
   * values it accepts.)
   */
  isVerified: boolean;
};

/** A page of search results. `total` counts every match, not just this page. */
export type SearchResults = {
  items: SearchListing[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

/** What the visitor asked for. Mirrors the query string so filters stay shareable. */
export type SearchCriteria = {
  q?: string;
  city?: string;
  locality?: string;
  category?: string;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  sort?: "relevance" | "distance" | "name";
  page?: number;
  pageSize?: number;
  /** Only listings with a paid Verified period running now. Used by /verified. */
  verified?: boolean;
};

/** Re-exported from the API client so components can import review shapes from one place. */
export type { PublicReview, ReviewSummary } from "./api";

/**
 * One card on a homepage shelf. The same fields as a search result minus the distance (a shelf is
 * not a proximity search), plus whether a paid period is running.
 */
export type HighlightListing = Omit<SearchListing, "distanceMetres" | "isVerified"> & {
  /**
   * True while the listing has a paid Verified period. Drives the badge.
   *
   * Named `verified` here and `isVerified` on a search result because that is what the two
   * endpoints actually send. `isVerified` is omitted above rather than inherited, so a shelf card
   * cannot read a field the highlights endpoint never returns — which would be a badge that is
   * silently always absent.
   */
  verified: boolean;
};

/** A named shelf a super admin created, with its own heading. */
export type FeaturedGroup = {
  slug: string;
  title: string;
  subtitle: string | null;
  listings: HighlightListing[];
};

export type Highlights = {
  /** The default Featured shelf: chosen by hand, and not in any named group. */
  featured: HighlightListing[];
  /** Listings with the most real activity (enquiries, favourites, approved reviews) in the window. */
  trending: HighlightListing[];
  /** How many days back "trending" measured, so the heading can say it without hard-coding it. */
  trendingWindowDays: number;
  /**
   * Named shelves, in the order staff chose. Empty when nobody has made one, which is the normal
   * state — the default Featured shelf above is unaffected either way.
   */
  featuredGroups: FeaturedGroup[];
};

/** A published blog post, as the public list shows it. */
export type BlogSummary = {
  id: number;
  slug: string;
  title: string;
  excerpt: string | null;
  coverImageUrl: string | null;
  authorName: string;
  publishedAt: string | null;
  status: string;
};

/** `bodyMarkdown` is the source as written. The site renders it; the API never sends HTML. */
export type BlogPost = BlogSummary & { bodyMarkdown: string };

export type BlogPage = {
  items: BlogSummary[];
  page: number;
  totalPages: number;
  total: number;
};

/**
 * A staff-written override for one page's title, description or indexing.
 *
 * `key` is the page key for a static page and the entity id as text for everything else, matching
 * how `page_meta` addresses a row.
 */
export type PageMetaOverride = {
  entityType: string;
  key: string;
  metaTitle: string | null;
  metaDescription: string | null;
  ogImageUrl: string | null;
  noindex: boolean;
};

/** A plan as the public pricing page shows it. `pricePaise` is in paise: ₹399 arrives as 39900. */
export type PublicPlan = {
  slug: string;
  name: string;
  pricePaise: number;
  photoLimit: number;
  videoLimit: number;
  logoLimit: number;
  /** The link allowance, and `null` since S0029: links are unlimited on every plan. */
  linkLimit?: number | null;
  /** Whether this plan may name its own links. Absent on an API from before S0029. */
  canNameLinks?: boolean;
  faqLimit: number;
  contentSectionLimit: number;
  /** Awards and certifications (S0041). Absent on an API from before it. */
  awardLimit?: number;
  /** How many languages the plan may list (S0041). Absent on an API from before it. */
  languageLimit?: number;
  grantsVerifiedBadge: boolean;
};

/** A category staff chose to lead the homepage. `parentSlug` is null for a top-level category. */
export type PopularCategory = {
  slug: string;
  name: string;
  parentSlug: string | null;
  /** The icon staff chose (S0042), or null to let the card use its automatic default. */
  iconKey: string | null;
  /**
   * The image staff uploaded for this category (S0047), or null. When it is there the card draws
   * it instead of any of the project's own drawings: it was chosen for this category, and the
   * drawings are a default.
   */
  iconUrl: string | null;
};

/** One line on the scrolling strip. `url` is a site-relative path, or null for an announcement. */
export type ScrollingTextLine = {
  message: string;
  url: string | null;
};

/** The staff-curated parts of the homepage. Both lists are empty until somebody curates one. */
export type HomepageCuration = {
  popularCategories: PopularCategory[];
  scrollingText: ScrollingTextLine[];
};
