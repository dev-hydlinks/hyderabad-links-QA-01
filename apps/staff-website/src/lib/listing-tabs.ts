// No imports, deliberately — the same reason `api-failure-message.ts` and the main site's
// `account-nav.ts` have none. These rows are drawn by server components and by a client one, and
// the decisions they encode are pure functions of the query string, so Node's test runner can
// assert them directly. See `listing-tabs.test.mts`.

/**
 * The two filter rows above a Listings page, as data, so both staff surfaces draw the same ones.
 *
 * There are two Listings pages: the moderation queue at `/admin/listings` and the directory at
 * `/super-admin/listings`. They read different endpoints and offer different actions, but the
 * question a person asks when they arrive is the same one — *which* listings — and until now they
 * answered it differently: the admin page with two rows of filter tabs, the super-admin page with
 * two `<select>` boxes in its search form. One list of tabs, in one place, is what keeps them in
 * step; a test asserts both pages draw it from here.
 *
 * <b>Status and plan are separate rows on purpose.</b> They are independent filters — "Live" and
 * "Verified" is a question somebody asks — so they cannot share a row, and combining them into one
 * list of seven-times-three options is the version nobody can read.
 */

export type ListingFilterTab = { value: string; label: string };

/**
 * The absence of a status filter, wearing a name so it can travel in a query string.
 *
 * Mirrors `ModerationQueueQuery.AllStatuses`. The admin queue defaults to the review queue, so
 * "every status" has to be asked for explicitly rather than by leaving the parameter off.
 */
export const EVERY_STATUS = "all";

/**
 * The one tab that is not a listing status.
 *
 * A staged edit is a different row in a different state: `listings` with `staged_for_listing_id`
 * set (S0031/S0034), reviewed on its own screen because the published listing stays on the site
 * while somebody reads the proposed phone number. So this tab opens that screen instead of
 * filtering this one. It sits in the status row because that is where a moderator looks for "what
 * is waiting for me", and the alternative — a row of its own holding one tab — says less.
 */
export const LISTING_CHANGES = "changes";

/**
 * The status row: every status a listing can hold, plus All, plus the staged-edit queue.
 *
 * The five statuses are `ModerationQueueQuery.AllowedStatuses`, in the order a listing travels
 * through them. "archived" is deliberately absent, as it is from that list: an archived listing is
 * off the site and out of moderation. It is still **counted and shown under All**, with its status
 * on the badge, so nothing is hidden by leaving the tab out.
 */
export const LISTING_STATUS_TABS: readonly ListingFilterTab[] = [
  { value: EVERY_STATUS, label: "All" },
  { value: "pending_review", label: "Waiting for Review" },
  { value: "active", label: "Live" },
  { value: "rejected", label: "Rejected" },
  { value: "draft", label: "Draft" },
  { value: "suspended", label: "Suspended" },
  { value: LISTING_CHANGES, label: "Listing Changes" },
];

/**
 * The plan row. An empty value is "no plan filter", which is a value rather than a missing one:
 * compared as a string it is what tells All Plans apart from Free.
 *
 * Verified means paid up right now, read from `dbo.listing_entitlements` rather than from what the
 * listing once bought — so a lapsed subscription counts as free the moment it lapses, which is what
 * the public site shows.
 */
export const LISTING_PLAN_TABS: readonly ListingFilterTab[] = [
  { value: "", label: "All Plans" },
  { value: "free", label: "Free" },
  { value: "verified", label: "Verified" },
];

/** The statuses a listing can be filtered by here: the status row, without All and without the queue. */
export const FILTERABLE_STATUSES: readonly string[] = LISTING_STATUS_TABS.map((tab) => tab.value)
  .filter((value) => value !== EVERY_STATUS && value !== LISTING_CHANGES);

/** The plans, without "no filter". Mirrors `ModerationQueueQuery.AllowedPlans`. */
export const FILTERABLE_PLANS: readonly string[] = LISTING_PLAN_TABS.map((tab) => tab.value).filter(
  (value) => value !== "",
);

/**
 * Where the two rows point. Both are surface paths with no query string:
 * `/admin/listings` and `/admin/listing-changes`, or their `/super-admin` counterparts.
 */
export type ListingTabPaths = { listings: string; changes: string };

/** What the address says now. Every field is a plain string; "" means the filter is not applied. */
export type ListingFilterState = { status: string; plan: string; q: string };

/**
 * The address a filter tab goes to.
 *
 * Three rules, each of which has been a bug somewhere in this application:
 *
 *   - **the other filter survives.** Changing the status keeps the plan and vice versa, because
 *     they are independent questions and losing one is how somebody sets it three times.
 *   - **the search survives.** Narrowing a result you are already looking at is the normal next
 *     move.
 *   - **the page does not.** Page 4 of "Live" is not page 4 of "Draft"; the first page of the
 *     filter you just asked for is where you want to be, and keeping the number is how you land on
 *     an empty table that reports a total it cannot show.
 *
 * The staged-edit tab is the exception to the first two: it opens another screen, over another
 * table, which has neither a plan filter nor a text search to carry anything into.
 */
export function listingFilterHref(
  paths: ListingTabPaths,
  state: ListingFilterState,
  next: { status?: string; plan?: string },
): string {
  const status = next.status ?? state.status;
  if (status === LISTING_CHANGES) {
    return paths.changes;
  }

  const plan = next.plan ?? state.plan;
  const query = new URLSearchParams({ status: status || EVERY_STATUS });
  if (plan) query.set("plan", plan);
  if (state.q) query.set("q", state.q);
  return `${paths.listings}?${query.toString()}`;
}

/**
 * Which status tab is marked.
 *
 * On the staged-edit screen it is Listing Changes; everywhere else it is the status in the address,
 * and an unknown or missing one is All. The API validates the value again, so this decides what is
 * drawn and never what is allowed.
 */
export function currentStatusTab(status: string | undefined, onChangesScreen = false): string {
  if (onChangesScreen) return LISTING_CHANGES;
  if (!status || status === EVERY_STATUS) return EVERY_STATUS;
  return FILTERABLE_STATUSES.includes(status) ? status : EVERY_STATUS;
}

/** Which plan tab is marked. An unknown plan is no plan, which is All Plans. */
export function currentPlanTab(plan: string | undefined): string {
  return plan && FILTERABLE_PLANS.includes(plan) ? plan : "";
}
