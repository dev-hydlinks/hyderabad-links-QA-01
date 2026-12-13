// No imports, deliberately — `SidebarMenu.tsx` is a "use client" component, so Node's test runner
// cannot load it, and the decisions below are pure functions of the address. Same reason as the
// main site's `account-nav.ts`, and the same consequence: these can be asserted directly. See
// `staff-nav.test.mts`.

/**
 * Which sidebar row is marked, and which group is open.
 *
 * This moved out of `SidebarMenu` when the Listings row became a link *and* a group: the main row
 * opens All Listings, and the three rows under it are Free Listings, Verified Listings and Listing
 * Changes. A group whose header navigates has two things to get right at once — the row that is
 * marked and the group that is open — and both are decided from the path and the query string.
 *
 * <b>The most specific row wins.</b> Nothing else works once rows nest and share a page:
 * `/super-admin/listings` is a prefix of `/super-admin/listings/by-category`, so a first-match rule
 * marked the Listings header while somebody was looking at Listings by Subcategory and opened the
 * wrong group to do it; and the three Moderation rows differ only by the status they ask for, so a
 * rule that ignored the query string marked all three at once on every one of them. The deeper path
 * first, then the row that names more of the address's filters. The main site's `activeNavHref`
 * learned the first half; this is that rule with the query string added.
 */

/** Just enough of a sidebar row to decide this. `MiniaNavItem` satisfies it structurally. */
export type StaffNavRow = {
  label: string;
  href?: string | null;
  children?: readonly StaffNavRow[];
};

/** The path of an href, without its query string. */
function pathOf(href: string): string {
  return href.split("?")[0] ?? href;
}

/** The query string of an href, or "" when it has none. */
function queryOf(href: string): string {
  return href.split("?")[1] ?? "";
}

/**
 * "All", which is this application's name for the absence of a filter so that it can travel in a
 * query string (`ModerationQueueQuery.AllStatuses`).
 *
 * A row asking for it is asking for the whole section, so it matches whatever the address is
 * filtered by: pressing the Draft tab inside All Listings leaves Listings marked, because Draft is
 * a filter on that page and not a different one.
 */
const NO_FILTER = "all";

/**
 * How well a row's own filters describe the address, or null if they contradict it.
 *
 * The number is how many filters it names *exactly*, which is what tells rows on one page apart:
 * `?status=rejected` beats `?status=all` on the rejected list, and `?plan=free` beats a row naming
 * no plan on Free Listings. Every filter the row names has to agree, so Free Listings is not marked
 * while somebody is looking at Verified.
 *
 * Only what the row names is compared. A search term or a page number in the address belongs to the
 * page, not to the menu, and a row that mentioned neither would otherwise stop matching the moment
 * somebody typed in the search box.
 */
function filterScore(rowQuery: string, search: string): number | null {
  const wanted = new URLSearchParams(rowQuery);
  const have = new URLSearchParams(search);

  let exact = 0;
  for (const [key, value] of wanted) {
    if (value === NO_FILTER) continue;
    if ((have.get(key) ?? "") !== value) return null;
    exact += 1;
  }
  return exact;
}

/**
 * Whether a row's path covers the page being shown: it is the page, or an ancestor of it, so that a
 * listing's own screen keeps its section marked.
 *
 * A surface root is the exception. `/admin` is an ancestor of everything on the admin surface, so a
 * row pointing at it would be marked on every screen; it matches exactly or not at all.
 */
function pathCovers(pathname: string, path: string): boolean {
  if (path === "/admin" || path === "/super-admin") return pathname === path;
  return pathname === path || pathname.startsWith(`${path}/`);
}

/** Every href in the menu, headers included, in the order they are declared. */
export function navHrefs(items: readonly StaffNavRow[]): string[] {
  const hrefs: string[] = [];
  for (const item of items) {
    if (item.href) hrefs.push(item.href);
    for (const child of item.children ?? []) {
      if (child.href) hrefs.push(child.href);
    }
  }
  return hrefs;
}

/**
 * The one row to mark for this address: of the rows that cover it and contradict none of its
 * filters, the most specific.
 *
 * Returns null when the page is not in the menu at all — a listing's detail screen under a section
 * nobody linked, for instance. Marking nothing is the honest answer there; marking the first row
 * that happens to be a prefix is not.
 */
export function activeRowHref(
  pathname: string,
  search: string,
  hrefs: readonly string[],
): string | null {
  const matches = hrefs
    .map((href) => ({ href, score: filterScore(queryOf(href), search) }))
    .filter(
      (row): row is { href: string; score: number } =>
        row.score !== null && pathCovers(pathname, pathOf(row.href)),
    )
    /* The deeper path first, because a path is a page and a filter is only a view of one: Listings
       by Subcategory wins over Listings, whatever either of them filters by. Then the row that
       names more of the address's filters. Rows that tie keep the order they were declared in. */
    .sort((a, b) => pathOf(b.href).length - pathOf(a.href).length || b.score - a.score);

  return matches[0]?.href ?? null;
}

/**
 * The group that holds the marked row, by label, or null if the marked row is not in a group.
 *
 * A group whose own header is the marked row counts: pressing Listings opens All Listings and the
 * three rows under it, which is what a person who just asked for listings wants to see.
 */
export function openGroupLabel(
  items: readonly StaffNavRow[],
  active: string | null,
): string | null {
  if (!active) return null;

  for (const item of items) {
    if (!item.children) continue;
    if (item.href === active) return item.label;
    if (item.children.some((child) => child.href === active)) return item.label;
  }
  return null;
}
