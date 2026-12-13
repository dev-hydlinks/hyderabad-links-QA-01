/**
 * The two sidebar menus, transcribed from the original application's Razor layouts.
 *
 * Admin comes from `Views/Admin/Shared/_AdminLayout.cshtml`, Super Admin from
 * `Views/Super/Shared/_SuperLayout.cshtml`. The order, the grouping, the labels and the Font
 * Awesome icon on every row are the original's — this file is data, so the markup that renders it
 * can stay identical for both surfaces.
 *
 * Three fields decide what a row does:
 *
 *   `href`        where it goes in THIS application. Null means there is nowhere to go. A row with
 *                 `children` may carry one too: then the header navigates and the chevron beside it
 *                 opens the group, which is what Listings does on both surfaces.
 *   `permission`  the row is hidden unless the signed-in account holds it. The original decided
 *                 this with a numeric RoleID (1 = full admin, 2 = delegated, 3 = editor, 4 = owner);
 *                 we have real permission codes, so we use those. No role numbers are invented.
 * There used to be a third, `comingSoon`, which rendered a greyed row with a "Coming Soon" badge
 * for a page this backend cannot serve. No row has used it since the menus were rewritten around
 * what exists, and it is gone: a flag nothing sets is an invitation to list something that does not
 * exist again. `check-staff-redirects` asserts that no such row comes back.
 */

export type MiniaNavItem = {
  label: string;
  href?: string | null;
  /** Font Awesome 5 class, exactly as the original Razor wrote it. */
  icon?: string;
  /** Hidden unless the account holds this permission code. Omitted means always visible. */
  permission?: string;
  /**
   * Set by `visibleNav`, never by hand: this row's page lives on the *other* staff surface.
   *
   * A session holds one surface's cookies and no more — signing in on super-admin writes
   * `hl_super_*` and nothing else. So a sidebar row pointing across surfaces hits the middleware
   * with no cookie for the surface it names, and gets bounced to that surface's sign-in. From the
   * inside that looks exactly like being logged out at random, which is how it was reported.
   */
  otherSurface?: "admin" | "super";
  children?: MiniaNavItem[];
};

/* Permission codes, mirrored from backend/BusinessDirectory.Api/Auth/AdminPermissions.cs. Strings
   rather than an import, because that file is C# — the two lists are checked against each other by
   a test in scripts/, not by the compiler. */
export const PERM = {
  listingsView: "listings.view",
  listingsReview: "listings.review",
  listingsCreate: "listings.create",
  listingsEdit: "listings.edit",
  listingsFeature: "listings.feature",
  reportsHandle: "reports.handle",
  taxonomyManage: "taxonomy.manage",
  seoManage: "seo.manage",
  blogManage: "blog.manage",
  homepageManage: "homepage.manage",
  usersView: "users.view",
  analyticsView: "analytics.view",
  plansManage: "plans.manage",
  adminsManage: "admins.manage",
  auditView: "audit.view",
  servicesManage: "services.manage",
} as const;

/**
 * Every status at once. Mirrors `ModerationQueueQuery.AllStatuses`: the admin queue defaults to the
 * review queue, so All Listings has to ask for all of them explicitly.
 */
const ALL = "all";

/**
 * The review queue itself: what the moderation screen defaults to, named so the sidebar row and
 * the screen's own fallback cannot disagree about which queue "the queue" is.
 */
const QUEUE = "pending_review";

/**
 * The Admin sidebar.
 *
 * The original's "Listings" group held Add listing and My listings; the business-owner rows beside
 * them belonged to a fourth role this application does not have, so they are not here. Everything
 * else is row for row.
 */
/**
 * The Admin sidebar.
 *
 * Grouped by what a thing is rather than by where it came from. "My listings" was never anybody's
 * own listings, it was the moderation queue under a name that implied ownership, and it is gone.
 *
 * <b>Listings is a row and a group at once.</b> Pressing it opens All Listings — every status, every
 * plan, with the filter tabs on the page — and the three rows under it are the views worth their own
 * address: Free, Verified, and the edits waiting on listings that are already live. There is no
 * "All Listings" row under it any more, because that is what the row itself does now.
 *
 * <b>The Dashboard row opens a real page.</b> It used to point at `/admin`, which was a single
 * `redirect("/admin/listings")` -- so on the queue, pressing Dashboard reloaded the queue. It was
 * reported twice as a button that does nothing, and 31s removed it rather than leave it there. The
 * page now exists: `/admin/overview` counts the directory, the two queues and the listings by
 * status, every figure through the endpoints this surface already has, and `/admin` redirects to it
 * so the logo and every saved link arrive in the same place.
 *
 * Rows whose page is served by the super-admin surface are gated on a super-only permission, so an
 * administrator never sees them: `visibleNav` drops a row the account cannot hold.
 */
export const ADMIN_NAV: MiniaNavItem[] = [
  { label: "Dashboard", href: "/admin/overview", icon: "fas fa-tachometer-alt" },
  {
    label: "Listings",
    href: `/admin/listings?status=${ALL}`,
    icon: "fas fa-newspaper",
    permission: PERM.listingsView,
    children: [
      { label: "Free Listings", href: `/admin/listings?status=${ALL}&plan=free` },
      { label: "Verified Listings", href: `/admin/listings?status=${ALL}&plan=verified` },
      /* Edits to listings that are already on the site -- not new submissions, which are decided in
         the queue the row above opens. The same permission as that queue: it is the same judgement
         about the same content (S0031). It used to sit under Reviews & Reports, two groups away
         from the listings it is about. */
      { label: "Listing Changes", href: "/admin/listing-changes", permission: PERM.listingsReview },
    ],
  },
  {
    label: "Reviews & Reports",
    icon: "fas fa-comments",
    children: [
      { label: "Reviews", href: "/admin/reviews", permission: PERM.listingsReview },
      { label: "Reports", href: "/admin/reports", permission: PERM.reportsHandle },
    ],
  },
  {
    label: "Website Management",
    icon: "fas fa-globe",
    children: [
      // One page manages both levels of the tree, so one row names both rather than two rows
      // pointing at the same screen.
      { label: "Categories & Subcategories", href: "/admin/categories", permission: PERM.taxonomyManage },
      { label: "Areas / Locations", href: "/admin/locations", permission: PERM.taxonomyManage },
      { label: "Requests", href: "/admin/suggestions", permission: PERM.taxonomyManage },
      /* "Listing Groups" is deliberately not here. It pointed at `/super-admin/featured` and was
         gated on `listings.feature`, which is on `AdminPermissions.SuperAdminOnly`: the admin role
         is not granted it by R003, and `AdminAccess.Authorize` refuses it on the admin surface even
         to an account that somehow held it. So `visibleNav` dropped the row for every admin who
         has ever signed in, and on the one account that could see it the link was cross-surface and
         rendered inert. It described a capability this surface does not have. Curating the shelves
         is a super-admin job and the super-admin menu is where it is offered. */
    ],
  },
  /* Owners asking us for advertising, a website or a video (S0044). A row of its own rather than a
     child of Reviews & Reports: those two are judgements about content, this is a reply somebody is
     waiting for. */
  {
    label: "Service Requests",
    href: "/admin/services",
    icon: "fas fa-bullhorn",
    permission: PERM.servicesManage,
  },
  { label: "SEO Management", href: "/admin/seo", icon: "fas fa-chart-line", permission: PERM.seoManage },
  { label: "Search Management", href: "/admin/search", icon: "fas fa-search", permission: PERM.taxonomyManage },
  {
    label: "Content Management",
    icon: "fas fa-blog",
    children: [
      { label: "Blog", href: "/admin/blog", permission: PERM.blogManage },
      { label: "Homepage strip", href: "/admin/homepage/scrolling-text", permission: PERM.homepageManage },
      { label: "Popular categories", href: "/admin/homepage/popular-categories", permission: PERM.homepageManage },
    ],
  },
  { label: "My Password", href: "/admin/password", icon: "fas fa-key" },
];

/**
 * The Super Admin sidebar: the Admin menu, plus what only a platform owner can do.
 *
 * Every row points at /super-admin. The sections it shares with the admin menu -- reviews, reports,
 * listing changes, categories, locations, requests, service requests, SEO, search, blog and the two
 * homepage panels -- are the same screens, mounted a second time under /super-admin and wrapped in
 * SuperAdminChrome (see `lib/staff-surface.ts`). They used to be linked at /admin: the page loaded,
 * because a super sign-in keeps the admin session too, but it arrived in the admin shell, and the
 * SUPER ADMIN badge and the super sidebar vanished for the rest of the visit.
 *
 * The original pointed a dozen rows at `/Super/UnderConstruction`. Those are gone rather than
 * greyed: a menu that lists what does not exist costs more to read than it gains in shape. What
 * each of them would have shown, where it exists at all, is reachable from the rows below.
 */
export const SUPER_ADMIN_NAV: MiniaNavItem[] = [
  { label: "Dashboard", href: "/super-admin/overview", icon: "fas fa-tachometer-alt" },
  /* Listings is a row and a group at once, exactly as it is on the admin surface: the row opens the
     directory with every status and every plan, and the three under it are the views worth their own
     address. `status=all` is in the row's own href so that arriving from the sidebar marks the All
     tab on the page -- the page treats it as the absence of a filter, which is what it is. */
  {
    label: "Listings",
    href: `/super-admin/listings?status=${ALL}`,
    icon: "fas fa-boxes",
    permission: PERM.listingsView,
    children: [
      { label: "Free Listings", href: `/super-admin/listings?status=${ALL}&plan=free` },
      { label: "Verified Listings", href: `/super-admin/listings?status=${ALL}&plan=verified` },
      /* Edits to live listings. Approving a new submission is the Moderation group below; this is
         the other half of moderation, and it belongs with the listings it changes. */
      { label: "Listing Changes", href: "/super-admin/listing-changes", permission: PERM.listingsReview },
    ],
  },
  {
    label: "Moderation",
    icon: "fas fa-clipboard-check",
    permission: PERM.listingsReview,
    children: [
      /* The queue a listing is approved or rejected from. It is `/super-admin/moderation` rather
         than `/super-admin/listings` because that address is already the listing *management*
         screen above -- and until this row existed, the most privileged account in the system
         could manage a listing and could not approve one. */
      { label: "Submission queue", href: `/super-admin/moderation?status=${QUEUE}` },
      { label: "All Submissions", href: `/super-admin/moderation?status=${ALL}` },
      { label: "Rejected", href: "/super-admin/moderation?status=rejected" },
    ],
  },
  {
    label: "Reviews & Reports",
    icon: "fas fa-comments",
    children: [
      { label: "Reviews", href: "/super-admin/reviews", permission: PERM.listingsReview },
      { label: "Reports", href: "/super-admin/reports", permission: PERM.reportsHandle },
      // Listing Changes moved into the Listings group, where the listings it changes are.
    ],
  },
  {
    label: "Website Management",
    icon: "fas fa-globe",
    children: [
      { label: "Categories & Subcategories", href: "/super-admin/categories", permission: PERM.taxonomyManage },
      { label: "Areas / Locations", href: "/super-admin/locations", permission: PERM.taxonomyManage },
      /* Owners asking for an area or a category we do not have. Same permission as the two rows
         above, because approving one creates exactly what they create (S0032). */
      { label: "Requests", href: "/super-admin/suggestions", permission: PERM.taxonomyManage },
      { label: "Listing Groups", href: "/super-admin/featured", permission: PERM.listingsFeature },
      // Counts per category and per subcategory, each drilling in to the listings filed under it.
      { label: "Listings by Category", href: "/super-admin/listings/by-category", permission: PERM.listingsEdit },
      { label: "Listings by Subcategory", href: "/super-admin/listings/by-subcategory", permission: PERM.listingsEdit },
    ],
  },
  {
    label: "Service Requests",
    href: "/super-admin/services",
    icon: "fas fa-bullhorn",
    permission: PERM.servicesManage,
  },
  { label: "SEO Management", href: "/super-admin/seo", icon: "fas fa-chart-line", permission: PERM.seoManage },
  { label: "Search Management", href: "/super-admin/search", icon: "fas fa-search", permission: PERM.taxonomyManage },
  {
    label: "Content Management",
    icon: "fas fa-blog",
    children: [
      { label: "Blog", href: "/super-admin/blog", permission: PERM.blogManage },
      { label: "Homepage strip", href: "/super-admin/homepage/scrolling-text", permission: PERM.homepageManage },
      { label: "Popular categories", href: "/super-admin/homepage/popular-categories", permission: PERM.homepageManage },
    ],
  },
  { label: "Business Accounts", href: "/super-admin/accounts", icon: "fas fa-award", permission: PERM.usersView },
  /* Who is paying and until when. Read-only: the screen says so, because granting a plan or
     refunding a payment is money and has no endpoint. */
  {
    label: "Subscription Management",
    href: "/super-admin/subscriptions",
    icon: "fas fa-rupee-sign",
    permission: PERM.plansManage,
  },
  {
    label: "Admin Management",
    icon: "fas fa-cogs",
    permission: PERM.adminsManage,
    children: [
      { label: "Admin accounts", href: "/super-admin/admins" },
      /* Roles are a separate screen rather than a panel on Admin Accounts: deciding what a role may
         do is a different job from deciding who holds it, and mixing them is how somebody edits a
         permission while meaning to edit a person. */
      { label: "Roles & permissions", href: "/super-admin/roles" },
    ],
  },
  { label: "Audit Logs", href: "/super-admin/audit", icon: "fas fa-history", permission: PERM.auditView },
  { label: "My Password", href: "/super-admin/password", icon: "fas fa-key" },
];

/**
 * Drops the rows this account may not see, and any group left with no children.
 *
 * It also enforces the one rule a staff sidebar cannot break: **a row may only link to a route on
 * its own surface.** Anything pointing across is marked `otherSurface` and rendered inert, because
 * following it would bounce the person to the other sign-in — they hold one surface's cookies, not
 * both. Doing it here rather than by hand means a row added later cannot reintroduce the bug: the
 * menus are free to describe the original's hierarchy, and this decides what is actually clickable.
 */
export function visibleNav(
  items: MiniaNavItem[],
  permissions: readonly string[],
  /** The surface these menus are being drawn on. */
  surface: "admin" | "super",
): MiniaNavItem[] {
  const prefix = surface === "super" ? "/super-admin" : "/admin";
  const other = surface === "super" ? "admin" : "super";

  const allowed = (item: MiniaNavItem) => !item.permission || permissions.includes(item.permission);

  /* `/admin` is a prefix of nothing else, but `/super-admin` is not a prefix of `/admin` — so a
     plain startsWith is enough in one direction and wrong in the other. Comparing the first path
     segment is exact either way. */
  const onThisSurface = (href: string) => href === prefix || href.startsWith(`${prefix}/`);

  /* No escape hatch, in either direction. A super-admin sign-in does keep the admin session, so a
     row pointing at /admin would *load* from the super surface -- but it would load inside
     AdminChrome, swapping the SUPER ADMIN badge and the super sidebar for the admin ones, which is
     how "I was moved to the Admin panel" was reported. Every section the super menu offers is now
     mounted under /super-admin as well, so a cross-surface row is a mistake rather than a
     compromise, and this marks it inert instead of letting it change surfaces. */
  const reachable = (href: string) => onThisSurface(href);

  const mark = (item: MiniaNavItem): MiniaNavItem =>
    item.href && !reachable(item.href) ? { ...item, otherSurface: other } : item;

  const result: MiniaNavItem[] = [];
  for (const item of items) {
    if (!allowed(item)) continue;
    if (!item.children) {
      result.push(mark(item));
      continue;
    }
    const children = item.children.filter(allowed).map(mark);
    /* A group whose every row was hidden would otherwise open onto nothing. The header is marked
       like any other row, because a group header can be a link in its own right now -- Listings
       opens All Listings -- and a header pointing across surfaces is the same mistake as a child
       doing it. */
    if (children.length > 0) result.push({ ...mark(item), children });
  }
  return result;
}
