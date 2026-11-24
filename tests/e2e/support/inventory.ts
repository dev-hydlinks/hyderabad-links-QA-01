/**
 * Every page on the platform, as a list.
 *
 * This is the file that makes the suites grow without new test code: a page gets a line here and
 * the audits pick it up — rendering, title, heading, console errors, broken images, mobile layout.
 * A test that is only interesting for one page still goes in that page's suite; this is the floor,
 * not the ceiling.
 *
 * Keep it in step with the app directories:
 *   apps/main-website/src/app   and   apps/staff-website/src/app
 * `npm run test:e2e:inventory` fails when a page exists with no line here, so it cannot drift
 * quietly.
 *
 * `path` is what the browser asks for. Dynamic segments are filled with the fixture data from
 * support/mock-api/data.mjs, so these paths work in mock mode as written; in live mode they need
 * the development seed (`npm run db:seed-dev`), and anything that does not exist there is marked
 * `fixtureDependent`.
 */

export type Surface = "public" | "customer" | "owner" | "admin" | "super-admin";

export type PageEntry = {
  path: string;
  /** What the page is, for the test title. Short: it is read in a report. */
  name: string;
  surface: Surface;
  /** Expected substring of the <h1>, where the page has a stable one. */
  heading?: string | RegExp;
  /** True when the path only resolves against seeded or fixture data. */
  fixtureDependent?: boolean;
  /** Skip the audit with this reason, for a page that is deliberately not finished. */
  skip?: string;
};

/** The public directory: no sign-in, and the pages a search engine sees. */
export const PUBLIC_PAGES: PageEntry[] = [
  { path: "/", name: "home", surface: "public" },
  { path: "/search?q=cafe", name: "search results", surface: "public" },
  { path: "/search", name: "search with no query", surface: "public" },
  { path: "/categories", name: "all categories", surface: "public" },
  { path: "/areas", name: "all areas", surface: "public" },
  { path: "/trending", name: "trending", surface: "public" },
  { path: "/verified", name: "verified listings", surface: "public" },
  { path: "/blog", name: "blog index", surface: "public" },
  { path: "/pricing", name: "pricing", surface: "public" },
  { path: "/list-your-business", name: "list your business", surface: "public" },
  { path: "/about", name: "about", surface: "public" },
  { path: "/help", name: "help and feedback", surface: "public" },
  { path: "/privacy", name: "privacy policy", surface: "public" },
  { path: "/terms", name: "terms", surface: "public" },
  { path: "/login", name: "sign in", surface: "public" },
  { path: "/login?tab=business", name: "sign in (business tab)", surface: "public" },

  // Category-first URLs (this supersedes D22). These depend on the taxonomy existing.
  { path: "/cafes-and-bakeries", name: "category page", surface: "public", fixtureDependent: true },
  { path: "/cafes-and-bakeries/cafes", name: "subcategory page", surface: "public", fixtureDependent: true },
  {
    path: "/cafes-and-bakeries/cafes/garden-cafe",
    name: "listing detail",
    surface: "public",
    fixtureDependent: true,
  },
  {
    path: "/restaurants/south-indian/sunrise-tiffins",
    name: "listing detail with nothing filled in",
    surface: "public",
    fixtureDependent: true,
  },
  { path: "/areas/madhapur", name: "area page", surface: "public", fixtureDependent: true },
  { path: "/areas/madhapur/cafes", name: "area and category page", surface: "public", fixtureDependent: true },
  {
    path: "/blog/ten-breakfast-places-in-madhapur",
    name: "blog post",
    surface: "public",
    fixtureDependent: true,
  },
  { path: "/groups/weekend-breakfast", name: "homepage group", surface: "public", fixtureDependent: true },
];

/** The customer account at /my. A customer is not a business owner (decision D56). */
export const CUSTOMER_PAGES: PageEntry[] = [
  { path: "/my", name: "customer home", surface: "customer" },
  { path: "/my/saved", name: "saved businesses", surface: "customer" },
  { path: "/my/profile", name: "customer profile", surface: "customer" },
  { path: "/my/chat", name: "chat", surface: "customer" },
];

/** The business owner dashboard at /account. */
export const OWNER_PAGES: PageEntry[] = [
  { path: "/account", name: "owner dashboard", surface: "owner" },
  /* Registration. An owner who has already registered is redirected away from it, which is why the
     audit expects to be moved rather than to stay. */
  { path: "/onboarding", name: "owner onboarding", surface: "owner" },
  { path: "/account/listings", name: "my listings", surface: "owner" },
  { path: "/account/listings/new", name: "new listing", surface: "owner" },
  { path: "/account/enquiries", name: "enquiries", surface: "owner" },
  { path: "/account/profile", name: "owner profile", surface: "owner" },
  { path: "/account/settings", name: "owner settings", surface: "owner" },
  { path: "/account/subscription", name: "subscriptions", surface: "owner" },
  { path: "/account/listings/101/edit", name: "edit listing", surface: "owner", fixtureDependent: true },
  { path: "/account/listings/101/photos", name: "listing photos", surface: "owner", fixtureDependent: true },
  { path: "/account/listings/101/hours", name: "opening hours", surface: "owner", fixtureDependent: true },
  { path: "/account/listings/101/links", name: "listing links", surface: "owner", fixtureDependent: true },
  { path: "/account/listings/101/about", name: "listing about", surface: "owner", fixtureDependent: true },
  { path: "/account/listings/101/alerts", name: "listing alerts", surface: "owner", fixtureDependent: true },
  { path: "/account/listings/101/ads", name: "listing ads", surface: "owner", fixtureDependent: true },
  { path: "/account/listings/101/promote", name: "promote listing", surface: "owner", fixtureDependent: true },
  {
    path: "/account/listings/101/subscription",
    name: "listing subscription",
    surface: "owner",
    fixtureDependent: true,
  },
];

/** Moderation: an admin reviews, and never writes. */
export const ADMIN_PAGES: PageEntry[] = [
  /* /admin has one job and redirects to the queue; it is listed so the redirect is covered too. */
  { path: "/admin", name: "admin entry point", surface: "admin" },
  { path: "/admin/listings", name: "moderation queue", surface: "admin" },
  { path: "/admin/listing-changes", name: "listing changes queue", surface: "admin" },
  { path: "/admin/reviews", name: "review queue", surface: "admin" },
  { path: "/admin/reports", name: "report queue", surface: "admin" },
  { path: "/admin/suggestions", name: "taxonomy suggestions", surface: "admin" },
  { path: "/admin/categories", name: "categories", surface: "admin" },
  { path: "/admin/locations", name: "locations", surface: "admin" },
  { path: "/admin/blog", name: "blog admin", surface: "admin" },
  { path: "/admin/blog/new", name: "new blog post", surface: "admin" },
  { path: "/admin/seo", name: "SEO overrides", surface: "admin" },
  { path: "/admin/search", name: "search tuning", surface: "admin" },
  { path: "/admin/homepage/popular-categories", name: "popular categories", surface: "admin" },
  { path: "/admin/homepage/scrolling-text", name: "scrolling strip", surface: "admin" },
  { path: "/admin/password", name: "change password", surface: "admin" },
  { path: "/admin/listings/101", name: "one listing in review", surface: "admin", fixtureDependent: true },
];

/** The platform surface: a super admin writes. */
export const SUPER_ADMIN_PAGES: PageEntry[] = [
  /* Redirects to the overview, and listed so the redirect is covered too. */
  { path: "/super-admin", name: "platform entry point", surface: "super-admin" },
  { path: "/super-admin/overview", name: "platform overview", surface: "super-admin" },
  { path: "/super-admin/listings", name: "all listings", surface: "super-admin" },
  { path: "/super-admin/listings/new", name: "new listing", surface: "super-admin" },
  { path: "/super-admin/listings/by-category", name: "listings by category", surface: "super-admin" },
  {
    path: "/super-admin/listings/by-category/restaurants",
    name: "one category's listings",
    surface: "super-admin",
    fixtureDependent: true,
  },
  { path: "/super-admin/listings/by-subcategory", name: "listings by subcategory", surface: "super-admin" },
  {
    path: "/super-admin/listings/by-subcategory/cafes",
    name: "one subcategory's listings",
    surface: "super-admin",
    fixtureDependent: true,
  },
  { path: "/super-admin/featured", name: "featured curation", surface: "super-admin" },
  { path: "/super-admin/accounts", name: "business accounts", surface: "super-admin" },
  { path: "/super-admin/admins", name: "admin accounts", surface: "super-admin" },
  { path: "/super-admin/subscriptions", name: "subscriptions", surface: "super-admin" },
  { path: "/super-admin/audit", name: "audit log", surface: "super-admin" },
  { path: "/super-admin/password", name: "change password", surface: "super-admin" },
  {
    path: "/super-admin/listings/101",
    name: "one listing",
    surface: "super-admin",
    fixtureDependent: true,
  },
  {
    path: "/super-admin/listings/101/content",
    name: "staff editor for About content",
    surface: "super-admin",
    fixtureDependent: true,
  },
  {
    path: "/super-admin/listings/101/faqs",
    name: "staff editor for FAQs",
    surface: "super-admin",
    fixtureDependent: true,
  },
  {
    path: "/super-admin/listings/101/links",
    name: "staff editor for links",
    surface: "super-admin",
    fixtureDependent: true,
  },
  {
    path: "/super-admin/accounts/501",
    name: "one business account",
    surface: "super-admin",
    fixtureDependent: true,
  },
  { path: "/super-admin/admins/1", name: "one admin account", surface: "super-admin", fixtureDependent: true },
];

export const ALL_PAGES = [
  ...PUBLIC_PAGES,
  ...CUSTOMER_PAGES,
  ...OWNER_PAGES,
  ...ADMIN_PAGES,
  ...SUPER_ADMIN_PAGES,
];

/** The three widths the owner looks at screens on. Named so a failure says which one broke. */
export const VIEWPORTS = {
  phone: { width: 375, height: 812 },
  tablet: { width: 768, height: 1024 },
  desktop: { width: 1280, height: 900 },
} as const;
