/**
 * The fixture data the mock API serves, and the only place it is written down.
 *
 * Why a mock API exists at all: the browser never calls the API directly, so Playwright cannot
 * intercept those calls -- they happen inside the Next.js server. The only way to drive the
 * websites without a database is to put a second API on a port of its own and point
 * `API_BASE_URL` at it. See tests/e2e/README.md.
 *
 * Shapes are copied from the types the websites actually consume
 * (apps/main-website/src/lib/types.ts, owner-api.ts, customer-api.ts and the staff equivalents),
 * because those are what a page breaks on. They are NOT a second implementation of the API's
 * rules: anything about permissions, entitlement or moderation has to be tested in live mode
 * against the real API. The mock exists to render screens, not to be believed.
 *
 * `freshState()` is called at start-up and again by POST /__mock/reset, so a test that writes
 * (saving a favourite, say) cannot change what the next test sees.
 */

const CITY = { slug: "hyderabad", name: "Hyderabad" };

/** Deterministic timestamps: a snapshot that moves would make a screenshot differ every run. */
const NOW = "2026-01-15T10:00:00Z";

export const segments = [
  {
    slug: "food",
    name: "Food",
    categories: [
      { slug: "restaurants", name: "Restaurants", subcategoryCount: 2 },
      { slug: "cafes-and-bakeries", name: "Cafes and Bakeries", subcategoryCount: 2 },
    ],
  },
  {
    slug: "services",
    name: "Services",
    categories: [{ slug: "home-services", name: "Home Services", subcategoryCount: 2 }],
  },
];

export const categories = [
  {
    slug: "restaurants",
    name: "Restaurants",
    segmentSlug: "food",
    segmentName: "Food",
    children: [
      { slug: "biryani", name: "Biryani", searchTerms: ["biryani", "dum biryani"] },
      { slug: "south-indian", name: "South Indian", searchTerms: ["tiffin", "idli", "dosa"] },
    ],
  },
  {
    slug: "cafes-and-bakeries",
    name: "Cafes and Bakeries",
    segmentSlug: "food",
    segmentName: "Food",
    children: [
      { slug: "cafes", name: "Cafes", searchTerms: ["cafe", "coffee"] },
      { slug: "bakeries", name: "Bakeries", searchTerms: ["bakery", "cake"] },
    ],
  },
  {
    slug: "home-services",
    name: "Home Services",
    segmentSlug: "services",
    segmentName: "Services",
    children: [
      { slug: "electricians", name: "Electricians", searchTerms: ["electrician", "wiring"] },
      { slug: "plumbers", name: "Plumbers", searchTerms: ["plumber", "leak"] },
    ],
  },
];

export const localities = [
  { slug: "madhapur", name: "Madhapur", latitude: 17.4486, longitude: 78.3908 },
  { slug: "banjara-hills", name: "Banjara Hills", latitude: 17.4126, longitude: 78.4392 },
  { slug: "kukatpally", name: "Kukatpally", latitude: 17.4849, longitude: 78.4138 },
];

const listingUrl = (categorySlug, subcategorySlug, slug) => `/${categorySlug}/${subcategorySlug}/${slug}`;

/**
 * Fixture images, as data URIs.
 *
 * A URL pointing at the mock API would be blocked before it loaded: the websites send a
 * Content-Security-Policy of `img-src 'self' data: https:` (apps/main-website/next.config.ts), and
 * the mock is neither. A data URI is allowed, needs no server, and loads in both websites — so a
 * broken-image check is testing the page rather than the fixture.
 */
const svg = (fill) =>
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="${fill}"/></svg>`,
  );

const LOGO = svg("#0f766e");
/*
 * Three distinct photos, not one reused three times. The gallery keys its list by the photo's URL
 * (apps/main-website/src/components/ListingGallery.tsx), so two media rows sharing a URL are
 * duplicate React keys — which this file caused, and then reported as a bug in the page. A fixture
 * that is uniform where real data is not will invent faults.
 */
const PHOTO_1 = svg("#dbeafe");
const PHOTO_2 = svg("#bfdbfe");
const PHOTO_3 = svg("#a5c8f0");

/**
 * Four listings, chosen to cover the states a page renders differently: a paid listing with every
 * extra filled in, a free one with nothing at all, one in a second area, and one closed now.
 */
export const listings = [
  {
    id: 101,
    slug: "garden-cafe",
    name: "Garden Cafe",
    description: "A quiet courtyard cafe with filter coffee and all-day breakfast.",
    addressLine: "Plot 12, Road 1, Madhapur",
    pincode: "500081",
    phonePrimary: "9876543210",
    phoneWhatsapp: "9876543210",
    websiteUrl: "https://example.com/garden-cafe",
    latitude: 17.4486,
    longitude: 78.3908,
    citySlug: CITY.slug,
    cityName: CITY.name,
    localitySlug: "madhapur",
    localityName: "Madhapur",
    categorySlug: "cafes",
    categoryName: "Cafes",
    parentCategorySlug: "cafes-and-bakeries",
    url: listingUrl("cafes-and-bakeries", "cafes", "garden-cafe"),
    isVerified: true,
    media: [
      { kind: "logo", url: LOGO, width: 240, height: 240 },
      { kind: "photo", url: PHOTO_1, width: 1200, height: 800 },
      { kind: "photo", url: PHOTO_2, width: 1200, height: 800 },
    ],
    links: [
      { linkType: "website", label: "Our website", url: "https://example.com/garden-cafe" },
      { linkType: "instagram", label: "Instagram", url: "https://instagram.com/example" },
    ],
    openingHours: [
      { dayOfWeek: 0, dayName: "Monday", opens: "08:00", closes: "22:00" },
      { dayOfWeek: 1, dayName: "Tuesday", opens: "08:00", closes: "22:00" },
      { dayOfWeek: 2, dayName: "Wednesday", opens: "08:00", closes: "22:00" },
      { dayOfWeek: 3, dayName: "Thursday", opens: "08:00", closes: "22:00" },
      { dayOfWeek: 4, dayName: "Friday", opens: "08:00", closes: "23:00" },
      { dayOfWeek: 5, dayName: "Saturday", opens: "08:00", closes: "23:00" },
      { dayOfWeek: 6, dayName: "Sunday", opens: "09:00", closes: "21:00" },
    ],
    openStatus: { isOpenNow: true, closesAt: "22:00", opensAt: null, opensDay: null },
    faqs: [
      { question: "Do you take bookings?", answer: "Yes, for groups of six or more." },
      { question: "Is there parking?", answer: "Street parking on Road 1." },
    ],
    contentSections: [{ heading: "About us", body: "Open since 2014, serving single-estate coffee." }],
    attributes: [
      { kind: "offering", label: "Breakfast" },
      { kind: "language", label: "Telugu" },
      { kind: "amenity", label: "Wi-Fi" },
    ],
  },
  {
    id: 102,
    slug: "sunrise-tiffins",
    name: "Sunrise Tiffins",
    description: null,
    addressLine: "Shop 4, Kukatpally",
    pincode: "500072",
    phonePrimary: "9876500002",
    phoneWhatsapp: null,
    websiteUrl: null,
    latitude: 17.4849,
    longitude: 78.4138,
    citySlug: CITY.slug,
    cityName: CITY.name,
    localitySlug: "kukatpally",
    localityName: "Kukatpally",
    categorySlug: "south-indian",
    categoryName: "South Indian",
    parentCategorySlug: "restaurants",
    url: listingUrl("restaurants", "south-indian", "sunrise-tiffins"),
    isVerified: false,
    media: [],
    links: [],
    openingHours: [],
    openStatus: null,
    faqs: [],
    contentSections: [],
    attributes: [],
  },
  {
    id: 103,
    slug: "paradise-biryani-house",
    name: "Paradise Biryani House",
    description: "Dum biryani by the kilo, since 1998.",
    addressLine: "Main Road, Banjara Hills",
    pincode: "500034",
    phonePrimary: "9876500003",
    phoneWhatsapp: "9876500003",
    websiteUrl: null,
    latitude: 17.4126,
    longitude: 78.4392,
    citySlug: CITY.slug,
    cityName: CITY.name,
    localitySlug: "banjara-hills",
    localityName: "Banjara Hills",
    categorySlug: "biryani",
    categoryName: "Biryani",
    parentCategorySlug: "restaurants",
    url: listingUrl("restaurants", "biryani", "paradise-biryani-house"),
    isVerified: true,
    media: [{ kind: "photo", url: PHOTO_3, width: 1200, height: 800 }],
    links: [],
    openingHours: [{ dayOfWeek: 0, dayName: "Monday", opens: "11:00", closes: "23:00" }],
    openStatus: { isOpenNow: false, closesAt: null, opensAt: "11:00", opensDay: "tomorrow" },
    faqs: [],
    contentSections: [],
    attributes: [{ kind: "offering", label: "Takeaway" }],
  },
  {
    id: 104,
    slug: "quickfix-electricals",
    name: "QuickFix Electricals",
    description: "Wiring, fans and inverter repairs across the west of the city.",
    addressLine: null,
    pincode: null,
    phonePrimary: "9876500004",
    phoneWhatsapp: null,
    websiteUrl: null,
    latitude: 17.4486,
    longitude: 78.3908,
    citySlug: CITY.slug,
    cityName: CITY.name,
    localitySlug: "madhapur",
    localityName: "Madhapur",
    categorySlug: "electricians",
    categoryName: "Electricians",
    parentCategorySlug: "home-services",
    url: listingUrl("home-services", "electricians", "quickfix-electricals"),
    isVerified: false,
    media: [],
    links: [],
    openingHours: [],
    openStatus: null,
    faqs: [],
    contentSections: [],
    attributes: [],
  },
];

/** A search or shelf card: the public listing minus what only a detail page sends. */
export function toCard(listing, { distanceMetres = null } = {}) {
  return {
    slug: listing.slug,
    name: listing.name,
    citySlug: listing.citySlug,
    localitySlug: listing.localitySlug,
    localityName: listing.localityName,
    categorySlug: listing.categorySlug,
    categoryName: listing.categoryName,
    distanceMetres,
    addressLine: listing.addressLine,
    phonePrimary: listing.phonePrimary,
    phoneWhatsapp: listing.phoneWhatsapp,
    url: listing.url,
    logoUrl: listing.media.find((m) => m.kind === "logo")?.url ?? null,
    photoUrl: listing.media.find((m) => m.kind === "photo")?.url ?? null,
    isVerified: listing.isVerified,
  };
}

/** The highlights endpoint says `verified`, not `isVerified`. Keeping that difference is the point. */
export function toShelfCard(listing) {
  const card = toCard(listing);
  delete card.distanceMetres;
  delete card.isVerified;
  return { ...card, verified: listing.isVerified };
}

export const reviews = {
  "garden-cafe": {
    average: 4.5,
    count: 2,
    items: [
      { id: 1, rating: 5, body: "Best filter coffee in Madhapur.", authorName: "Anitha", createdAt: NOW },
      { id: 2, rating: 4, body: "Good breakfast, slow service at the weekend.", authorName: "Ravi", createdAt: NOW },
    ],
  },
};

export const blogPosts = [
  {
    id: 1,
    slug: "ten-breakfast-places-in-madhapur",
    title: "Ten breakfast places in Madhapur",
    excerpt: "Where to eat before nine, from tiffin centres to cafes.",
    coverImageUrl: null,
    authorName: "Hyderabad Links",
    publishedAt: NOW,
    status: "published",
    bodyMarkdown: "## Where to start\n\nMadhapur wakes up early. Here are ten places worth the walk.",
  },
  {
    id: 2,
    slug: "how-to-get-your-business-verified",
    title: "How to get your business verified",
    excerpt: "What the Verified badge means and how to earn it.",
    coverImageUrl: null,
    authorName: "Hyderabad Links",
    publishedAt: NOW,
    status: "published",
    bodyMarkdown: "Verification takes a day. Here is what we check.",
  },
];

export const plans = [
  {
    slug: "free",
    name: "Free",
    pricePaise: 0,
    photoLimit: 1,
    videoLimit: 0,
    logoLimit: 0,
    linkLimit: null,
    canNameLinks: false,
    faqLimit: 0,
    contentSectionLimit: 0,
    grantsVerifiedBadge: false,
  },
  {
    slug: "verified",
    name: "Verified",
    pricePaise: 39900,
    photoLimit: 10,
    videoLimit: 2,
    logoLimit: 1,
    linkLimit: null,
    canNameLinks: true,
    faqLimit: 10,
    contentSectionLimit: 5,
    grantsVerifiedBadge: true,
  },
];

export const searchPlaceholders = ["biryani in Madhapur", "electrician near me", "cafes in Banjara Hills"];

/** Staff page-meta overrides. Empty is the normal state, and so it is the one worth testing against. */
export const pageMeta = [];

export const homepageCuration = {
  popularCategories: [
    { slug: "biryani", name: "Biryani", parentSlug: "restaurants" },
    { slug: "cafes", name: "Cafes", parentSlug: "cafes-and-bakeries" },
    { slug: "electricians", name: "Electricians", parentSlug: "home-services" },
  ],
  scrollingText: [
    { message: "New: 120 cafes added this month", url: "/cafes-and-bakeries/cafes" },
    { message: "List your business free", url: "/list-your-business" },
  ],
};

export const highlights = {
  featured: [listings[0], listings[2]].map(toShelfCard),
  trending: [listings[2], listings[1]].map(toShelfCard),
  trendingWindowDays: 30,
  featuredGroups: [
    {
      slug: "weekend-breakfast",
      title: "Weekend breakfast",
      subtitle: "Open before nine",
      listings: [listings[0], listings[1]].map(toShelfCard),
    },
  ],
};

/** The signed-in owner, and the listings they hold. The phone matches OWNER_PHONE in support/env.ts. */
export const owner = {
  profile: { id: 501, phone: "9876543210", name: "Test Owner", email: "owner@example.com", needsOnboarding: false },
  overview: {
    listings: { total: 2, active: 1, pendingReview: 1, draft: 0, rejected: 0, suspended: 0 },
    profile: {
      completed: 3,
      total: 4,
      steps: [
        { key: "name", label: "Your name", done: true },
        { key: "email", label: "Email address", done: true },
        { key: "listing", label: "A listing", done: true },
        { key: "photos", label: "Photos", done: false },
      ],
    },
  },
  listings: [
    {
      id: 101,
      slug: "garden-cafe",
      name: "Garden Cafe",
      description: "A quiet courtyard cafe with filter coffee and all-day breakfast.",
      addressLine: "Plot 12, Road 1, Madhapur",
      pincode: "500081",
      phonePrimary: "9876543210",
      phoneWhatsapp: "9876543210",
      websiteUrl: "https://example.com/garden-cafe",
      latitude: 17.4486,
      longitude: 78.3908,
      citySlug: CITY.slug,
      localitySlug: "madhapur",
      localityName: "Madhapur",
      categorySlug: "cafes",
      categoryName: "Cafes",
      status: "active",
      reviewNote: null,
      reviewedAt: NOW,
      url: listingUrl("cafes-and-bakeries", "cafes", "garden-cafe"),
      planSlug: "verified",
      planName: "Verified",
      verified: true,
      paidUntil: "2027-01-15T00:00:00Z",
      openAlerts: 1,
      pendingChanges: null,
      stagedForListingId: null,
      isPlaceholder: false,
    },
    {
      id: 105,
      slug: "sunrise-tiffins-2",
      name: "Sunrise Tiffins (second branch)",
      description: null,
      addressLine: "Shop 9, Kukatpally",
      pincode: "500072",
      phonePrimary: "9876543210",
      phoneWhatsapp: null,
      websiteUrl: null,
      latitude: 17.4849,
      longitude: 78.4138,
      citySlug: CITY.slug,
      localitySlug: "kukatpally",
      localityName: "Kukatpally",
      categorySlug: "south-indian",
      categoryName: "South Indian",
      status: "pending_review",
      reviewNote: null,
      reviewedAt: null,
      url: listingUrl("restaurants", "south-indian", "sunrise-tiffins-2"),
      planSlug: "free",
      planName: "Free",
      verified: false,
      paidUntil: null,
      openAlerts: 0,
      pendingChanges: null,
      stagedForListingId: null,
      isPlaceholder: false,
    },
  ],
};

/** The signed-in customer. A different identity from the owner above, on purpose (decision D56). */
export const customer = {
  profile: { id: 601, phone: "9000000001", name: "Test Customer", email: "customer@example.com" },
  favourites: [
    {
      listingId: 101,
      name: "Garden Cafe",
      categoryName: "Cafes",
      localityName: "Madhapur",
      phonePrimary: "9876543210",
      url: listingUrl("cafes-and-bakeries", "cafes", "garden-cafe"),
      logoUrl: LOGO,
      isAvailable: true,
      savedAt: NOW,
    },
  ],
  reviews: [
    {
      id: 11,
      listingId: 101,
      listingName: "Garden Cafe",
      url: listingUrl("cafes-and-bakeries", "cafes", "garden-cafe"),
      rating: 5,
      body: "Best filter coffee in Madhapur.",
      status: "approved",
      moderationNote: null,
      createdAt: NOW,
    },
  ],
};

/** Every permission, so the staff navigation renders in full. Permission rules are a live-mode test. */
export const ALL_ADMIN_PERMISSIONS = [
  "listings.view",
  "listings.review",
  "listings.edit",
  "listings.create",
  "listings.delete",
  "listings.verify",
  "listings.feature",
  "listings.alert",
  "taxonomy.manage",
  "blog.manage",
  "seo.manage",
  "homepage.manage",
  "reports.handle",
  "users.view",
  "audit.view",
  "analytics.view",
  "plans.manage",
  "data.export",
];

export const admin = {
  profile: {
    id: 1,
    email: "admin@example.com",
    displayName: "Test Admin",
    roles: ["moderator"],
    permissions: ALL_ADMIN_PERMISSIONS,
  },
  queue: listings.map((listing, index) => ({
    id: listing.id,
    name: listing.name,
    status: index === 1 ? "pending_review" : "active",
    categoryName: listing.categoryName,
    localityName: listing.localityName,
    addressLine: listing.addressLine,
    phonePrimary: listing.phonePrimary,
    createdAt: NOW,
    updatedAt: NOW,
    isVerified: listing.isVerified,
    paidUntil: listing.isVerified ? "2027-01-15T00:00:00Z" : null,
  })),
};

export const superAdmin = {
  profile: {
    id: 2,
    email: "super@example.com",
    displayName: "Test Super Admin",
    roles: ["platform-admin"],
    permissions: [...ALL_ADMIN_PERMISSIONS, "admins.manage"],
  },
  overview: {
    listingsByStatus: [
      { key: "active", count: 3 },
      { key: "pending_review", count: 1 },
    ],
    listingsByPlan: [
      { key: "free", count: 2 },
      { key: "verified", count: 2 },
    ],
    businesses: 4,
    owners: 3,
    adminAccounts: 2,
    pendingReviews: 1,
    openReports: 0,
    newEnquiries: 2,
  },
  admins: [
    {
      id: 1,
      email: "admin@example.com",
      displayName: "Test Admin",
      status: "active",
      roles: ["moderator"],
      mfaEnrolled: true,
      unusedRecoveryCodes: 10,
      lastSignInAt: NOW,
      createdAt: NOW,
    },
    {
      id: 2,
      email: "super@example.com",
      displayName: "Test Super Admin",
      status: "active",
      roles: ["platform-admin"],
      mfaEnrolled: true,
      unusedRecoveryCodes: 9,
      lastSignInAt: NOW,
      createdAt: NOW,
    },
  ],
  roles: [
    { slug: "moderator", name: "Moderator", permissions: ALL_ADMIN_PERMISSIONS },
    { slug: "platform-admin", name: "Platform admin", permissions: [...ALL_ADMIN_PERMISSIONS, "admins.manage"] },
  ],
  audit: { items: [], page: 1, pageSize: 50, total: 0, totalPages: 1 },
};

export const sitemap = {
  listings: listings.map((listing) => ({ url: listing.url, lastModified: NOW })),
  localities: localities.map((locality) => ({ url: `/areas/${locality.slug}`, lastModified: null })),
  categories: categories.map((category) => ({ url: `/${category.slug}`, lastModified: null })),
  truncated: false,
};

// ========================================================= the screens behind a sign-in
/*
 * Everything from here down hangs off a listing or a staff account, and exists so the pages
 * behind a sign-in have something to render. It was written from the first QA run's report, which
 * named 48 endpoints the mock had no route for -- every one of them a GET that an authenticated
 * screen makes before it can draw itself.
 *
 * Two rules, and they are what keeps this file honest.
 *
 * **Nothing here decides anything.** Permissions, entitlement, moderation outcomes and payment
 * belong to the API, and a fixture that answered them would only prove that the fixture agrees
 * with itself. Fields such as `canWrite`, `mustChangePassword`, `paymentsAvailable` and
 * `uploadsAvailable` are set to whatever lets a screen draw its whole self, so a test can see
 * every control. **No test may read a rule out of them.** Whether a lapsed plan really hides the
 * naming field, whether a moderator may approve, whether a payment was genuine -- those are live
 * mode, against the real API (suites/api, suites/workflows).
 *
 * **Two states, never one.** Listing 101 is Verified with every section filled in; 105 is Free
 * with all of them empty. A fixture that is uniform where real data is not hides exactly the bugs
 * an empty collection, an absent plan or a null label causes -- and this file has invented a bug
 * that way before (see the three distinct photos above).
 */

/** The one paid plan, in the shape the owner's subscription screens read (PaidPlan). */
const PAID_PLAN = {
  slug: "verified",
  name: "Verified",
  pricePaise: 39900,
  photoLimit: 10,
  videoLimit: 2,
  linkLimit: 5,
  canNameLinks: true,
  periodMonths: 12,
};

const PAID_UNTIL = "2027-01-15T00:00:00Z";

/** Monday is 0, as both the owner's form and the public panel count it. */
const FULL_WEEK = [
  { dayOfWeek: 0, opens: "08:00", closes: "22:00" },
  { dayOfWeek: 1, opens: "08:00", closes: "22:00" },
  { dayOfWeek: 2, opens: "08:00", closes: "22:00" },
  { dayOfWeek: 3, opens: "08:00", closes: "22:00" },
  { dayOfWeek: 4, opens: "08:00", closes: "23:00" },
  { dayOfWeek: 5, opens: "08:00", closes: "23:00" },
  { dayOfWeek: 6, opens: "09:00", closes: "21:00" },
];

/** The kinds and suggestions the real API sends, copied from Listings/ListingAttributes.cs. */
const ATTRIBUTE_KINDS = {
  offering: "What we offer",
  language: "Languages spoken",
  amenity: "Good to know",
};

const ATTRIBUTE_SUGGESTIONS = {
  language: ["Telugu", "Hindi", "English", "Urdu", "Tamil", "Kannada", "Marathi", "Bengali"],
  amenity: [
    "Parking",
    "Card payment",
    "UPI accepted",
    "Home delivery",
    "Wheelchair access",
    "Air conditioned",
    "Wi-Fi",
    "Open on Sundays",
  ],
  // Empty in the API too: an offering is specific to the trade, so any suggestion would be the
  // wrong one for most businesses.
  offering: [],
};

/** The reasons a staff alert may carry, from Listings/ListingAlerts.cs. */
const ALERT_REASONS = {
  incorrect_details: "Incorrect details",
  missing_information: "Missing information",
  wrong_category: "Listed in the wrong category",
  photo_problem: "A problem with the photos",
  policy: "Against our listing policy",
  other: "Something else",
};

/**
 * Each owner listing's sections, keyed by listing id.
 *
 * Keyed rather than nested inside the listing rows so a handler can answer
 * `/me/listings/:id/<section>` with one lookup, and return null -- a 404 -- for an id the owner
 * does not hold. That is what the real API does, and what the "a listing that is not theirs" test
 * in suites/owner depends on.
 */
export const ownerListingSections = {
  101: {
    hours: { intervals: FULL_WEEK },
    faqs: {
      items: [
        {
          id: 1,
          question: "Do you take bookings?",
          answer: "Yes, for groups of six or more. Call ahead on the same day.",
          sortOrder: 0,
        },
        {
          id: 2,
          question: "Is there parking?",
          answer: "Two-wheeler parking in the lane behind the building.",
          sortOrder: 1,
        },
      ],
      limit: 10,
      used: 2,
      planName: "Verified",
    },
    content: {
      items: [
        {
          id: 1,
          heading: "About the cafe",
          body: "A courtyard of eleven tables under a rain tree, open since 2019. The filter coffee is made to order and the kitchen runs all day.",
          sortOrder: 0,
        },
      ],
      limit: 5,
      used: 1,
      planName: "Verified",
    },
    attributes: {
      items: [
        { id: 1, kind: "offering", label: "Filter coffee", sortOrder: 0 },
        { id: 2, kind: "offering", label: "All-day breakfast", sortOrder: 1 },
        { id: 3, kind: "language", label: "Telugu", sortOrder: 0 },
        { id: 4, kind: "language", label: "English", sortOrder: 1 },
        { id: 5, kind: "amenity", label: "Wi-Fi", sortOrder: 0 },
        { id: 6, kind: "amenity", label: "UPI accepted", sortOrder: 1 },
      ],
      kinds: ATTRIBUTE_KINDS,
      suggestions: ATTRIBUTE_SUGGESTIONS,
      maxPerKind: 12,
    },
    links: {
      allowance: {
        planSlug: "verified",
        planName: "Verified",
        limit: 5,
        unlimited: true,
        used: 3,
        verified: true,
        canNameLinks: true,
        paidUntil: PAID_UNTIL,
      },
      items: [
        {
          id: 1,
          linkType: "website",
          label: "Our website",
          displayLabel: "Our website",
          url: "https://example.com/garden-cafe",
          sortOrder: 0,
        },
        {
          id: 2,
          linkType: "instagram",
          label: "Daily specials",
          displayLabel: "Daily specials",
          url: "https://example.com/instagram/gardencafe",
          sortOrder: 1,
        },
        {
          id: 3,
          linkType: "other",
          label: "Today's menu",
          displayLabel: "Today's menu",
          url: "https://example.com/garden-cafe/menu",
          sortOrder: 2,
        },
      ],
    },
    media: {
      allowance: {
        planSlug: "verified",
        planName: "Verified",
        photoLimit: 10,
        videoLimit: 2,
        logoLimit: 1,
        photosUsed: 3,
        videosUsed: 0,
        logosUsed: 1,
        limitsConfirmed: true,
        uploadsAvailable: true,
      },
      items: [
        {
          id: 1,
          kind: "logo",
          url: LOGO,
          contentType: "image/svg+xml",
          byteSize: 410,
          width: 600,
          height: 400,
          sortOrder: 0,
          isHidden: false,
          createdAt: NOW,
        },
        {
          id: 2,
          kind: "photo",
          url: PHOTO_1,
          contentType: "image/svg+xml",
          byteSize: 412,
          width: 600,
          height: 400,
          sortOrder: 0,
          isHidden: false,
          createdAt: NOW,
        },
        {
          id: 3,
          kind: "photo",
          url: PHOTO_2,
          contentType: "image/svg+xml",
          byteSize: 412,
          width: 600,
          height: 400,
          sortOrder: 1,
          isHidden: false,
          createdAt: NOW,
        },
        {
          id: 4,
          kind: "photo",
          url: PHOTO_3,
          contentType: "image/svg+xml",
          byteSize: 412,
          width: 600,
          height: 400,
          sortOrder: 2,
          isHidden: false,
          createdAt: NOW,
        },
      ],
    },
    /* One unacknowledged alert, which is what `openAlerts: 1` on the listing row above says. The
       two disagreeing would be the fixture inventing a bug for the screen that shows the count. */
    alerts: [
      {
        id: 1,
        reason: "missing_information",
        reasonLabel: "Missing information",
        message: "Please add your opening hours for Sunday so visitors know when you are open.",
        sentByName: "Test Admin",
        createdAt: NOW,
        acknowledgedAt: null,
      },
    ],
    subscription: {
      planSlug: "verified",
      planName: "Verified",
      verified: true,
      paidUntil: PAID_UNTIL,
      subscribedPlanSlug: "verified",
      paidPlan: PAID_PLAN,
      paymentsAvailable: true,
    },
  },

  /* The free listing: every section empty, which is the other half of what these screens draw. */
  105: {
    hours: { intervals: [] },
    faqs: { items: [], limit: 0, used: 0, planName: "Free" },
    content: { items: [], limit: 0, used: 0, planName: "Free" },
    attributes: {
      items: [],
      kinds: ATTRIBUTE_KINDS,
      suggestions: ATTRIBUTE_SUGGESTIONS,
      maxPerKind: 12,
    },
    links: {
      allowance: {
        planSlug: "free",
        planName: "Free",
        limit: 1,
        unlimited: true,
        used: 0,
        verified: false,
        canNameLinks: false,
        paidUntil: null,
      },
      items: [],
    },
    media: {
      allowance: {
        planSlug: "free",
        planName: "Free",
        photoLimit: 1,
        videoLimit: 0,
        logoLimit: 0,
        photosUsed: 0,
        videosUsed: 0,
        logosUsed: 0,
        limitsConfirmed: true,
        uploadsAvailable: true,
      },
      items: [],
    },
    alerts: [],
    subscription: {
      planSlug: "free",
      planName: "Free",
      verified: false,
      paidUntil: null,
      subscribedPlanSlug: "free",
      paidPlan: PAID_PLAN,
      paymentsAvailable: true,
    },
  },
};

/** The owner's enquiry inbox (OwnerEnquiryPage). Two unread, which is what `newCount` says. */
export const ownerEnquiries = {
  items: [
    {
      id: 1,
      listingId: 101,
      listingName: "Garden Cafe",
      name: "Rahul Verma",
      phone: "9000000011",
      email: "rahul@example.com",
      message: "Do you have space for a birthday lunch for twelve on Sunday?",
      status: "new",
      createdAt: "2026-01-14T06:30:00Z",
    },
    {
      id: 2,
      listingId: 101,
      listingName: "Garden Cafe",
      name: "Sneha Rao",
      phone: "9000000012",
      email: null,
      message: "Is the kitchen open after 9pm on weekdays?",
      status: "new",
      createdAt: "2026-01-13T15:05:00Z",
    },
    {
      id: 3,
      listingId: 101,
      listingName: "Garden Cafe",
      name: "Imran Qureshi",
      phone: "9000000013",
      email: "imran@example.com",
      message: "Called and spoke to the manager, thank you.",
      status: "answered",
      createdAt: "2026-01-10T09:45:00Z",
    },
  ],
  page: 1,
  pageSize: 20,
  total: 3,
  totalPages: 1,
  newCount: 2,
};

/** Every listing's plan in one answer (Subscriptions), for /account/subscription. */
export const ownerSubscriptions = {
  items: [
    {
      listingId: 101,
      listingName: "Garden Cafe",
      listingStatus: "active",
      planSlug: "verified",
      planName: "Verified",
      verified: true,
      paidUntil: PAID_UNTIL,
      subscribedPlanSlug: "verified",
    },
    {
      listingId: 105,
      listingName: "Sunrise Tiffins (second branch)",
      listingStatus: "pending_review",
      planSlug: "free",
      planName: "Free",
      verified: false,
      paidUntil: null,
      subscribedPlanSlug: "free",
    },
  ],
  paidPlan: PAID_PLAN,
  paymentsAvailable: true,
};

// ---------------------------------------------------------------- the moderation surface
/*
 * Every queue below holds at least one row, because a queue with rows and an empty queue draw
 * different screens and the one worth looking at is the one with rows. The empty case is still
 * reachable: ask for page 2, or for a status nothing is in.
 */

/** The taxonomy as the staff screens see it: level 0 segment, 1 category, 2 subcategory (S0030). */
export const adminSegments = [
  { id: 1, slug: "food", name: "Food", sortOrder: 0, isActive: true, categoryCount: 2 },
  { id: 2, slug: "services", name: "Services", sortOrder: 1, isActive: true, categoryCount: 1 },
];

export const adminCategories = [
  {
    id: 10,
    level: 1,
    parentId: 1,
    slug: "restaurants",
    name: "Restaurants",
    sortOrder: 0,
    isActive: true,
    listingCount: 2,
    children: [
      { id: 11, level: 2, parentId: 10, slug: "biryani", name: "Biryani", sortOrder: 0, isActive: true, listingCount: 1, children: [] },
      { id: 12, level: 2, parentId: 10, slug: "south-indian", name: "South Indian", sortOrder: 1, isActive: true, listingCount: 1, children: [] },
    ],
  },
  {
    id: 20,
    level: 1,
    parentId: 1,
    slug: "cafes-and-bakeries",
    name: "Cafes and Bakeries",
    sortOrder: 1,
    isActive: true,
    listingCount: 1,
    children: [
      { id: 21, level: 2, parentId: 20, slug: "cafes", name: "Cafes", sortOrder: 0, isActive: true, listingCount: 1, children: [] },
      /* Nothing is filed under this one, which is the only state in which the screen offers to
         delete a tier. A tree where every row looks the same cannot show that. */
      { id: 22, level: 2, parentId: 20, slug: "bakeries", name: "Bakeries", sortOrder: 1, isActive: true, listingCount: 0, children: [] },
    ],
  },
  {
    id: 30,
    level: 1,
    parentId: 2,
    slug: "home-services",
    name: "Home Services",
    sortOrder: 2,
    isActive: true,
    listingCount: 1,
    children: [
      { id: 31, level: 2, parentId: 30, slug: "electricians", name: "Electricians", sortOrder: 0, isActive: true, listingCount: 1, children: [] },
      { id: 32, level: 2, parentId: 30, slug: "plumbers", name: "Plumbers", sortOrder: 1, isActive: false, listingCount: 0, children: [] },
    ],
  },
];

export const adminCities = [
  { id: 1, slug: "hyderabad", name: "Hyderabad", state: "Telangana", isActive: true },
];

export const adminLocalities = localities.map((locality, index) => ({
  id: index + 1,
  cityId: 1,
  citySlug: CITY.slug,
  slug: locality.slug,
  name: locality.name,
  latitude: locality.latitude,
  longitude: locality.longitude,
  pincode: ["500081", "500034", "500072"][index] ?? null,
  isActive: true,
  listingCount: index === 0 ? 2 : 1,
}));

export const adminReviews = {
  items: [
    {
      id: 21,
      listingId: 101,
      listingName: "Garden Cafe",
      rating: 4,
      body: "Good coffee, slow service on a Sunday morning. Would still come back.",
      reviewerPhone: "9000000021",
      createdAt: "2026-01-14T04:00:00Z",
      listingUrl: "/cafes-and-bakeries/cafes/garden-cafe",
    },
    {
      id: 22,
      listingId: 103,
      listingName: "Paradise Biryani House",
      rating: 2,
      body: "Order took an hour and arrived cold.",
      reviewerPhone: "9000000022",
      createdAt: "2026-01-13T13:20:00Z",
      listingUrl: "/restaurants/biryani/paradise-biryani-house",
    },
  ],
  page: 1,
  pageSize: 20,
  total: 2,
  totalPages: 1,
};

export const adminReports = {
  items: [
    {
      id: 31,
      subjectType: "review",
      subjectId: 22,
      subjectName: "Paradise Biryani House",
      reviewBody: "Order took an hour and arrived cold.",
      reason: "false_information",
      details: "The reviewer has never ordered from us; the order number they gave does not exist.",
      status: "open",
      resolutionNote: null,
      createdAt: "2026-01-14T08:10:00Z",
    },
  ],
  page: 1,
  pageSize: 20,
  total: 1,
  totalPages: 1,
};

export const adminSuggestions = [
  {
    id: 41,
    kind: "locality",
    suggestedName: "Nanakramguda",
    status: "pending",
    note: null,
    requestedByPhone: "9876543210",
    requestedByName: "Test Owner",
    listingId: 101,
    listingName: "Garden Cafe",
    resolvedName: null,
    createdAt: "2026-01-12T07:00:00Z",
    reviewedAt: null,
    reviewedBy: null,
  },
  {
    id: 42,
    kind: "category",
    suggestedName: "Cloud kitchens",
    status: "pending",
    note: null,
    requestedByPhone: "9000000031",
    requestedByName: "Another Owner",
    listingId: null,
    listingName: null,
    resolvedName: null,
    createdAt: "2026-01-11T11:30:00Z",
    reviewedAt: null,
    reviewedBy: null,
  },
];

/** One owner edit waiting on a decision (S0031, S0034), so the queue screen has a row to show. */
export const adminListingChanges = [
  {
    listingId: 101,
    listingName: "Garden Cafe",
    listingStatus: "active",
    localityName: "Madhapur",
    status: "pending_review",
    submittedAt: "2026-01-14T10:00:00Z",
    updatedAt: "2026-01-14T10:00:00Z",
    fieldsChanged: 2,
    sectionsChanged: 1,
  },
];

export const adminBlog = {
  items: blogPosts.map(({ bodyMarkdown, ...summary }) => summary),
  page: 1,
  totalPages: 1,
  total: blogPosts.length,
};

export const adminSeo = {
  items: [
    {
      id: 1,
      entityType: "static",
      entityId: 0,
      pageKey: "home",
      metaTitle: "Hyderabad Links | Local business directory",
      metaDescription: "Find trusted local businesses across Hyderabad.",
      metaKeywords: null,
      ogImageUrl: null,
      noindex: false,
      updatedAt: NOW,
    },
  ],
  /* The exact list the API accepts, from Endpoints/AdminSeoEndpoints.cs. A key the form offered
     and the API then refused is a bug a looser fixture would hide. */
  staticPages: [
    "home",
    "search",
    "terms",
    "privacy",
    "help",
    "blog",
    "about",
    "pricing",
    "categories",
    "areas",
    "trending",
    "verified",
  ],
};

export const adminSearchTuning = {
  synonyms: [
    { id: 1, term: "chai", mapsTo: "tea", isActive: true },
    { id: 2, term: "tiffin", mapsTo: "south indian", isActive: true },
  ],
  placeholders: searchPlaceholders.map((placeholder, index) => ({
    id: index + 1,
    text: typeof placeholder === "string" ? placeholder : placeholder.text,
    sortOrder: index,
    isActive: true,
  })),
};

export const adminPopularCategories = [
  { id: 20, level: 1, slug: "cafes-and-bakeries", name: "Cafes and Bakeries", parentName: null, sortOrder: 0, isActive: true, isPopular: true, listingCount: 1 },
  { id: 10, level: 1, slug: "restaurants", name: "Restaurants", parentName: null, sortOrder: 1, isActive: true, isPopular: true, listingCount: 2 },
  { id: 11, level: 2, slug: "biryani", name: "Biryani", parentName: "Restaurants", sortOrder: 2, isActive: true, isPopular: true, listingCount: 1 },
  /* Not popular, so the screen has something to turn on as well as something to turn off. */
  { id: 31, level: 2, slug: "electricians", name: "Electricians", parentName: "Home Services", sortOrder: 3, isActive: true, isPopular: false, listingCount: 1 },
];

export const adminScrollingText = [
  { id: 1, message: "List your business free this month", url: "/list-your-business", sortOrder: 0, isActive: true, updatedAt: NOW },
  { id: 2, message: "New: opening hours on every listing", url: null, sortOrder: 1, isActive: true, updatedAt: NOW },
];

/** A listing as a moderator sees it (AdminListing), keyed by id. */
export const adminListingDetails = {
  101: {
    id: 101,
    slug: "garden-cafe",
    name: "Garden Cafe",
    status: "active",
    description: "A quiet courtyard cafe with filter coffee and all-day breakfast.",
    addressLine: "Plot 12, Road 1, Madhapur",
    pincode: "500081",
    phonePrimary: "9876543210",
    phoneWhatsapp: "9876543210",
    email: "owner@example.com",
    websiteUrl: "https://example.com/garden-cafe",
    latitude: 17.4486,
    longitude: 78.3908,
    citySlug: CITY.slug,
    localitySlug: "madhapur",
    localityName: "Madhapur",
    categorySlug: "cafes",
    categoryName: "Cafes",
    submittedByPhone: "9876543210",
    createdAt: "2026-01-02T09:00:00Z",
    updatedAt: NOW,
    publishedAt: "2026-01-03T09:00:00Z",
    reviewNote: null,
    reviewedAt: "2026-01-03T09:00:00Z",
    reviewedBy: "Test Admin",
    url: "/cafes-and-bakeries/cafes/garden-cafe",
    isVerified: true,
    paidUntil: PAID_UNTIL,
  },
  105: {
    id: 105,
    slug: "sunrise-tiffins-2",
    name: "Sunrise Tiffins (second branch)",
    status: "pending_review",
    description: null,
    addressLine: "Shop 9, Kukatpally",
    pincode: "500072",
    phonePrimary: "9876543210",
    phoneWhatsapp: null,
    email: null,
    websiteUrl: null,
    latitude: 17.4849,
    longitude: 78.4138,
    citySlug: CITY.slug,
    localitySlug: "kukatpally",
    localityName: "Kukatpally",
    categorySlug: "south-indian",
    categoryName: "South Indian",
    submittedByPhone: "9876543210",
    createdAt: "2026-01-12T09:00:00Z",
    updatedAt: NOW,
    publishedAt: null,
    reviewNote: null,
    reviewedAt: null,
    reviewedBy: null,
    url: null,
    isVerified: false,
    paidUntil: null,
  },
};

// ---------------------------------------------------------------- the platform surface
/** Every listing as the platform screens list them (ListingRow). */
export const superAdminListingRows = [
  ...listings.map((listing) => ({
    id: listing.id,
    name: listing.name,
    slug: listing.slug,
    status: "active",
    localityName: listing.localityName,
    categoryName: listing.categoryName,
    phonePrimary: listing.phonePrimary,
    isVerified: listing.isVerified,
    paidUntil: listing.isVerified ? PAID_UNTIL : null,
    createdAt: "2026-01-02T09:00:00Z",
    featuredAt: listing.id === 101 ? NOW : null,
  })),
  {
    id: 105,
    name: "Sunrise Tiffins (second branch)",
    slug: "sunrise-tiffins-2",
    status: "pending_review",
    localityName: "Kukatpally",
    categoryName: "South Indian",
    phonePrimary: "9876543210",
    isVerified: false,
    paidUntil: null,
    createdAt: "2026-01-12T09:00:00Z",
    featuredAt: null,
  },
];

/** The same listings as a detail screen reads them: AdminListing, plus `featuredAt` (S0017). */
export const superAdminListingDetails = {
  101: { ...adminListingDetails[101], featuredAt: NOW },
  105: { ...adminListingDetails[105], featuredAt: null },
};

export const superAdminFeatured = {
  items: [
    {
      id: 101,
      name: "Garden Cafe",
      status: "active",
      url: "/cafes-and-bakeries/cafes/garden-cafe",
      featuredAt: NOW,
      featuredBy: "Test Super Admin",
      homepageGroupId: null,
    },
  ],
  max: 12,
  remaining: 11,
};

export const superAdminHomepageGroups = {
  items: [
    { id: 1, slug: "weekend-breakfast", title: "Weekend breakfast", subtitle: "Open early, every Saturday and Sunday", sortOrder: 0, isActive: true, listingCount: 2 },
    { id: 2, slug: "late-night-food", title: "Late night food", subtitle: null, sortOrder: 1, isActive: false, listingCount: 0 },
  ],
  maxActive: 4,
};

export const superAdminCategoryCounts = [
  { id: 10, level: 1, slug: "restaurants", name: "Restaurants", parentSlug: null, parentName: null, isActive: true, activeCount: 2, totalCount: 3 },
  { id: 11, level: 2, slug: "biryani", name: "Biryani", parentSlug: "restaurants", parentName: "Restaurants", isActive: true, activeCount: 1, totalCount: 1 },
  { id: 12, level: 2, slug: "south-indian", name: "South Indian", parentSlug: "restaurants", parentName: "Restaurants", isActive: true, activeCount: 1, totalCount: 2 },
  { id: 20, level: 1, slug: "cafes-and-bakeries", name: "Cafes and Bakeries", parentSlug: null, parentName: null, isActive: true, activeCount: 1, totalCount: 1 },
  { id: 21, level: 2, slug: "cafes", name: "Cafes", parentSlug: "cafes-and-bakeries", parentName: "Cafes and Bakeries", isActive: true, activeCount: 1, totalCount: 1 },
  { id: 22, level: 2, slug: "bakeries", name: "Bakeries", parentSlug: "cafes-and-bakeries", parentName: "Cafes and Bakeries", isActive: true, activeCount: 0, totalCount: 0 },
  { id: 30, level: 1, slug: "home-services", name: "Home Services", parentSlug: null, parentName: null, isActive: true, activeCount: 1, totalCount: 1 },
  { id: 31, level: 2, slug: "electricians", name: "Electricians", parentSlug: "home-services", parentName: "Home Services", isActive: true, activeCount: 1, totalCount: 1 },
  { id: 32, level: 2, slug: "plumbers", name: "Plumbers", parentSlug: "home-services", parentName: "Home Services", isActive: false, activeCount: 0, totalCount: 0 },
];

/** Business accounts (AccountRow). 501 is the owner these tests sign in as. */
export const superAdminAccounts = [
  { id: 501, phoneE164: "+919876543210", name: "Test Owner", email: "owner@example.com", status: "active", phoneVerified: true, listingCount: 2, createdAt: "2026-01-02T08:00:00Z" },
  { id: 502, phoneE164: "+919000000031", name: "Another Owner", email: null, status: "active", phoneVerified: true, listingCount: 1, createdAt: "2026-01-05T08:00:00Z" },
  /* Suspended, with no name and an unverified number: the row that renders every fallback. */
  { id: 503, phoneE164: "+919000000032", name: null, email: null, status: "suspended", phoneVerified: false, listingCount: 0, createdAt: "2026-01-08T08:00:00Z" },
];

export const superAdminAccountListings = {
  501: [
    { id: 101, name: "Garden Cafe", slug: "garden-cafe", status: "active", localityName: "Madhapur" },
    { id: 105, name: "Sunrise Tiffins (second branch)", slug: "sunrise-tiffins-2", status: "pending_review", localityName: "Kukatpally" },
  ],
  502: [
    { id: 103, name: "Paradise Biryani House", slug: "paradise-biryani-house", status: "active", localityName: "Banjara Hills" },
  ],
  503: [],
};

/** Staff accounts as the admins screen reads them (AdminRow), a superset of the older shape. */
export const superAdminAdminRows = [
  {
    id: 1,
    email: "admin@example.com",
    displayName: "Test Admin",
    status: "active",
    roles: ["moderator"],
    mfaEnrolled: true,
    unusedRecoveryCodes: 10,
    mustChangePassword: false,
    locked: false,
    lastLoginAt: NOW,
    passwordChangedAt: "2026-01-02T08:00:00Z",
    createdAt: "2026-01-02T08:00:00Z",
  },
  {
    id: 2,
    email: "super@example.com",
    displayName: "Test Super Admin",
    status: "active",
    roles: ["platform-admin"],
    mfaEnrolled: true,
    unusedRecoveryCodes: 9,
    mustChangePassword: false,
    locked: false,
    lastLoginAt: NOW,
    passwordChangedAt: "2026-01-02T08:00:00Z",
    createdAt: "2026-01-02T08:00:00Z",
  },
  /* A disabled account that never enrolled in MFA, so the list draws more than one state. */
  {
    id: 3,
    email: "former.moderator@example.com",
    displayName: "Former Moderator",
    status: "disabled",
    roles: ["moderator"],
    mfaEnrolled: false,
    unusedRecoveryCodes: 0,
    mustChangePassword: true,
    locked: false,
    lastLoginAt: "2026-01-04T08:00:00Z",
    passwordChangedAt: "2026-01-04T08:00:00Z",
    createdAt: "2026-01-03T08:00:00Z",
  },
];

export const superAdminAdminSummary = { total: 3, active: 2, superAdmins: 1, disabled: 1 };

export const superAdminAdminSessions = {
  1: [
    { createdAt: NOW, expiresAt: "2026-01-16T10:00:00Z", revoked: false, ip: "203.0.113.10" },
    { createdAt: "2026-01-09T10:00:00Z", expiresAt: "2026-01-10T10:00:00Z", revoked: true, ip: "203.0.113.11" },
  ],
  2: [{ createdAt: NOW, expiresAt: "2026-01-16T10:00:00Z", revoked: false, ip: "203.0.113.20" }],
  3: [],
};

/**
 * The subscriptions screen (SubscriptionsPage).
 *
 * `canWrite` is true so that every control is drawn and a test can find it. It is NOT a statement
 * that this account may grant a plan -- the API decides that, and the test of it belongs in live
 * mode. The same goes for the `complimentary` row: it is here because a granted period renders
 * differently from a bought one (S0033), not because the mock granted anything.
 */
export const superAdminSubscriptions = {
  items: [
    {
      listingId: 101,
      listingName: "Garden Cafe",
      listingStatus: "active",
      localityName: "Madhapur",
      ownerPhone: "+919876543210",
      effectivePlanSlug: "verified",
      effectivePlanName: "Verified",
      verified: true,
      paidUntil: PAID_UNTIL,
      daysRemaining: 365,
      subscribedPlanSlug: "verified",
      lastPaymentAt: "2026-01-15T09:00:00Z",
      lastPaymentStatus: "paid",
      lastPaymentPaise: 39900,
      lastPaymentReference: "mock_pay_000000000001",
      source: "payment",
      grantReason: null,
      grantedBy: null,
      url: "/cafes-and-bakeries/cafes/garden-cafe",
    },
    {
      listingId: 103,
      listingName: "Paradise Biryani House",
      listingStatus: "active",
      localityName: "Banjara Hills",
      ownerPhone: "+919000000031",
      effectivePlanSlug: "verified",
      effectivePlanName: "Verified",
      verified: true,
      paidUntil: "2026-02-15T00:00:00Z",
      daysRemaining: 31,
      subscribedPlanSlug: "verified",
      lastPaymentAt: null,
      lastPaymentStatus: null,
      lastPaymentPaise: null,
      lastPaymentReference: null,
      source: "complimentary",
      grantReason: "Launch partner for the Banjara Hills push",
      grantedBy: "Test Super Admin",
      url: "/restaurants/biryani/paradise-biryani-house",
    },
    {
      listingId: 105,
      listingName: "Sunrise Tiffins (second branch)",
      listingStatus: "pending_review",
      localityName: "Kukatpally",
      ownerPhone: "+919876543210",
      effectivePlanSlug: "free",
      effectivePlanName: "Free",
      verified: false,
      paidUntil: null,
      daysRemaining: null,
      subscribedPlanSlug: "free",
      lastPaymentAt: null,
      lastPaymentStatus: null,
      lastPaymentPaise: null,
      lastPaymentReference: null,
      source: null,
      grantReason: null,
      grantedBy: null,
      url: null,
    },
  ],
  page: 1,
  pageSize: 20,
  total: 3,
  totalPages: 1,
  state: "all",
  summary: {
    listings: 3,
    verified: 2,
    expiring: 1,
    lapsed: 0,
    neverPaid: 1,
    paidPayments: 1,
    paidPaiseAllTime: 39900,
    paidPaiseLast30Days: 39900,
    refundedPayments: 0,
    failedPayments: 0,
    complimentary: 1,
  },
  plans: [
    { slug: "free", name: "Free", pricePaise: 0, photoLimit: 1, videoLimit: 0, logoLimit: 0, faqLimit: 0, contentSectionLimit: 0, grantsVerifiedBadge: false, mediaLimitsConfirmed: true, isActive: true, listingsOnPlan: 3 },
    { slug: "verified", name: "Verified", pricePaise: 39900, photoLimit: 10, videoLimit: 2, logoLimit: 1, faqLimit: 10, contentSectionLimit: 5, grantsVerifiedBadge: true, mediaLimitsConfirmed: true, isActive: true, listingsOnPlan: 2 },
  ],
  canWrite: true,
};

/**
 * A listing's written content as staff edit it, keyed by listing id.
 *
 * Nearly the owner's shapes but not quite: a staff link carries no `displayLabel`, and the
 * allowance is `{ limit, used, planName }` beside the items rather than an `allowance` object.
 * Written out rather than shared for that reason -- two shapes quietly drifting apart is the bug
 * these fixtures exist to catch, not one to reproduce.
 */
export const superAdminListingContent = {
  101: {
    faqs: { items: ownerListingSections[101].faqs.items, limit: 10, used: 2, planName: "Verified" },
    content: { items: ownerListingSections[101].content.items, limit: 5, used: 1, planName: "Verified" },
    links: {
      items: ownerListingSections[101].links.items.map(({ id, linkType, label, url, sortOrder }) => ({
        id,
        linkType,
        label,
        url,
        sortOrder,
      })),
      /* Null, not a number: links became unlimited on every plan in S0029 and this screen has to
         render "no limit" rather than print one. */
      limit: null,
      used: 3,
      planName: "Verified",
    },
  },
  105: {
    faqs: { items: [], limit: 0, used: 0, planName: "Free" },
    content: { items: [], limit: 0, used: 0, planName: "Free" },
    links: { items: [], limit: null, used: 0, planName: "Free" },
  },
};

/** Staff alerts on a listing, as both staff surfaces read them: the items and the allowed reasons. */
export const staffListingAlerts = {
  101: { items: ownerListingSections[101].alerts, reasons: ALERT_REASONS },
  105: { items: [], reasons: ALERT_REASONS },
};

/** Neither staff account is being forced to change a password, so the screens draw their form. */
export const staffPasswordState = { mustChangePassword: false };

/**
 * Everything a test may change, rebuilt from scratch.
 *
 * Deep-cloned, so a handler that pushes into an array cannot edit the exported fixtures above and
 * leak into the next test.
 */
export function freshState() {
  return structuredClone({
    city: CITY,
    segments,
    categories,
    localities,
    listings,
    reviews,
    blogPosts,
    plans,
    searchPlaceholders,
    pageMeta,
    homepageCuration,
    highlights,
    owner,
    customer,
    admin,
    superAdmin,
    sitemap,

    /* The signed-in screens' data, cloned with the rest so a test that writes starts clean. */
    ownerListingSections,
    ownerEnquiries,
    ownerSubscriptions,
    adminSegments,
    adminCategories,
    adminCities,
    adminLocalities,
    adminReviews,
    adminReports,
    adminSuggestions,
    adminListingChanges,
    adminBlog,
    adminSeo,
    adminSearchTuning,
    adminPopularCategories,
    adminScrollingText,
    adminListingDetails,
    superAdminListingRows,
    superAdminListingDetails,
    superAdminFeatured,
    superAdminHomepageGroups,
    superAdminCategoryCounts,
    superAdminAccounts,
    superAdminAccountListings,
    superAdminAdminRows,
    superAdminAdminSummary,
    superAdminAdminSessions,
    superAdminSubscriptions,
    superAdminListingContent,
    staffListingAlerts,
    staffPasswordState,
  });
}
