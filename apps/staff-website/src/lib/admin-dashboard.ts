// No imports, deliberately — the same reason `listing-tabs.ts` and `staff-nav.ts` have none: this
// is the dashboard's shape as data, it is read by a server component, and a module with no imports
// can be asserted directly by Node's test runner. See `admin-dashboard.test.mts`.

/**
 * What the admin dashboard shows, as data.
 *
 * The admin surface had no dashboard at all. `/admin` was a single `redirect("/admin/listings")`
 * and the sidebar's Dashboard row pointed at it, so pressing Dashboard on the queue reloaded the
 * queue — the dead control reported twice (QA_STATUS 31o, and removed in 31s). This is the page it
 * should have opened.
 *
 * <b>Every figure is a count of rows that exist, and none of them is computed here.</b> Each tile
 * names a filter of the moderation queue, and the page asks
 * `/api/v1/admin/listings?status=…&plan=…&pageSize=1` for it and reads the `total` the queue
 * already returns — the same endpoint, the same SQL and the same permission as the Listings page
 * the tile links to. The one exception is the staged-edit tile, which counts the rows of
 * `/api/v1/admin/listing-changes`. Nothing was added to the API for this page, so a tile cannot
 * disagree with the list it opens: they are the same query.
 *
 * The cost is stated plainly: nine reads per page load, issued in parallel. A dashboard endpoint
 * would be one, and the super-admin surface has one — `/api/v1/super-admin/overview` — but it is
 * gated on `analytics.view` behind a super-admin token, and writing a second one for this surface
 * would be the same counting written twice in two places that could then disagree.
 */

/** The absence of a status filter, as it travels in a query string. Mirrors `listing-tabs.ts`. */
export const EVERY_STATUS = "all";

/** The staged-edit queue, which is not a listing status. Mirrors `listing-tabs.ts`. */
export const LISTING_CHANGES = "changes";

export type DashboardTile = {
  /** Stable id, used as a React key and by the tests. */
  key: string;
  /** What the card says. Shortened where a card would truncate it; the section heading says the rest. */
  label: string;
  /** The queue filter this tile counts and opens. `changes` is the staged-edit queue. */
  status: string;
  /** Narrows the count to a plan, exactly as the Free and Verified tabs do. */
  plan?: string;
  /**
   * Hidden unless the signed-in account holds this permission.
   *
   * Only the staged-edit tile needs one of its own: everything else on this page is the listing
   * queue, which the page as a whole already requires. The API refuses every request again on its
   * own, as CLAUDE.md requires — hiding a tile is never the control.
   */
  permission?: string;
  /**
   * How many rows of this filter the page keeps, beyond the count, for the lists lower down.
   * Absent means "the count only", which is `pageSize=1`.
   */
  sample?: number;
};

export type DashboardGroup = {
  key: string;
  heading: string;
  /** What the group's figures are, in a sentence, because a number with no definition invites one. */
  description: string;
  /** Bootstrap grid columns for every tile in the group. */
  width: string;
  tiles: readonly DashboardTile[];
};

/** `listings.review`, mirrored from AdminPermissions.cs — the staged-edit queue's permission. */
const REVIEW = "listings.review";

/** How many rows each list under the tiles shows. */
export const SAMPLE_SIZE = 5;

/**
 * The nine figures, in three groups.
 *
 * Grouped rather than laid out as one row of nine, because nine tiles in a row divides badly at
 * every breakpoint and because the three questions are different ones: how big is the directory,
 * what is waiting for me, and how do the listings break down. Each group's `width` fills its row
 * exactly — three, two and four across — on a phone, a tablet and a wide screen alike.
 */
export const DASHBOARD_GROUPS: readonly DashboardGroup[] = [
  {
    key: "directory",
    heading: "The directory",
    description:
      "Every listing that is not a staged edit or an unsaved draft of a new one. Verified means paid up right now, from the entitlement view, so these two follow renewals and expiries on their own.",
    /* Full width on a small phone, then three across. `col-6` here would put two on the first row
       and one on the second, which reads as a card missing. */
    width: "col-12 col-sm-4 col-xl-4",
    tiles: [
      /* The whole directory, and the two plans it divides into. `sample` is on this tile because
         the queue returns its newest-changed rows first, which is what the Recently added list
         below is -- the rows come back with the count, so the list costs no extra request. */
      { key: "total", label: "Total listings", status: EVERY_STATUS, sample: SAMPLE_SIZE },
      { key: "verified", label: "Verified", status: EVERY_STATUS, plan: "verified" },
      { key: "free", label: "Free", status: EVERY_STATUS, plan: "free" },
    ],
  },
  {
    key: "waiting",
    heading: "Waiting for a decision",
    description:
      "The two queues this surface exists for: listings nobody has decided on yet, and edits to listings that are already on the site.",
    width: "col-12 col-md-6 col-xl-6",
    tiles: [
      { key: "pending", label: "Waiting for Review", status: "pending_review", sample: SAMPLE_SIZE },
      /* "awaiting review" is in the heading of the list below rather than on the card: a card label
         is one truncating line, and this is the longest label on the page. */
      {
        key: "changes",
        label: "Listing changes waiting",
        status: LISTING_CHANGES,
        permission: REVIEW,
        sample: SAMPLE_SIZE,
      },
    ],
  },
  {
    key: "status",
    heading: "By status",
    description: "Where every listing in the directory stands. Each figure opens that filter.",
    width: "col-6 col-md-6 col-xl-3",
    tiles: [
      { key: "active", label: "Live", status: "active" },
      { key: "rejected", label: "Rejected", status: "rejected" },
      { key: "draft", label: "Draft", status: "draft" },
      { key: "suspended", label: "Suspended", status: "suspended" },
    ],
  },
];

/** Every tile, flat, in the order they are drawn. The page fetches one count per entry. */
export const DASHBOARD_TILES: readonly DashboardTile[] = DASHBOARD_GROUPS.flatMap(
  (group) => group.tiles,
);

/** The tile a list lower down reads its rows from, by key. */
export const TILE_TOTAL = "total";
export const TILE_PENDING = "pending";
export const TILE_CHANGES = "changes";

export type QuickLink = {
  label: string;
  /** A path on the admin surface. */
  href: string;
  /** What the account must hold to be offered it, mirrored from AdminPermissions.cs. */
  permission: string;
  /** One line about what is behind it, because a wall of six buttons says nothing on its own. */
  detail: string;
};

/**
 * The screens a moderator opens most, as buttons.
 *
 * Deliberately not generated from `ADMIN_NAV`: that would be the sidebar drawn a second time in a
 * worse shape. These are six, each gated on the permission the API checks, so an account that
 * cannot handle reports is not shown a button that would refuse it.
 */
export const QUICK_LINKS: readonly QuickLink[] = [
  {
    label: "Moderation queue",
    href: "/admin/listings?status=pending_review",
    permission: "listings.view",
    detail: "Approve or reject what owners have submitted.",
  },
  {
    label: "Listing changes",
    href: "/admin/listing-changes",
    permission: REVIEW,
    detail: "Compare a live listing with the edit its owner proposes.",
  },
  {
    label: "Reviews",
    href: "/admin/reviews",
    permission: REVIEW,
    detail: "What customers have written about a business.",
  },
  {
    label: "Reports",
    href: "/admin/reports",
    permission: "reports.handle",
    detail: "Something somebody has reported as wrong or abusive.",
  },
  {
    label: "Area & category requests",
    href: "/admin/suggestions",
    permission: "taxonomy.manage",
    detail: "Owners asking for a place or a category we do not have yet.",
  },
  {
    label: "Service requests",
    href: "/admin/services",
    permission: "services.manage",
    detail: "Owners asking us for advertising, a website or a video.",
  },
];

/** The rows of a menu or a tile list this account may be shown. */
export function allowed<T extends { permission?: string }>(
  rows: readonly T[],
  permissions: readonly string[],
): T[] {
  return rows.filter((row) => !row.permission || permissions.includes(row.permission));
}
