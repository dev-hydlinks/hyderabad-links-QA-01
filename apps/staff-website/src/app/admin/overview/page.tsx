import type { Metadata } from "next";
import Link from "next/link";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState } from "@/components/minia/FilterTabs";
import { PageTitle } from "@/components/minia/PageTitle";
import { StatCard } from "@/components/minia/StatCard";
import {
  PERMISSION_REVIEW_CHANGES,
  formatWhen,
  getAdminProfile,
  getQueue,
  listListingChanges,
  type ListingChangeQueueItem,
  type ListingPlan,
  type QueueItem,
} from "@/lib/admin-api";
import {
  DASHBOARD_GROUPS,
  DASHBOARD_TILES,
  LISTING_CHANGES,
  QUICK_LINKS,
  SAMPLE_SIZE,
  TILE_CHANGES,
  TILE_PENDING,
  TILE_TOTAL,
  allowed,
  type DashboardTile,
} from "@/lib/admin-dashboard";
import { listingFilterHref } from "@/lib/listing-tabs";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

/** Where every figure on this page links to. The admin surface only: the super one has its own. */
const PATHS = { listings: "/admin/listings", changes: "/admin/listing-changes" };

/** The Listings filter a tile counts, as an address. The same builder the filter tabs use. */
const hrefFor = (tile: DashboardTile): string =>
  listingFilterHref(PATHS, { status: tile.status, plan: tile.plan ?? "", q: "" }, {});

/** What one tile's request came back with: a figure, or nothing at all with a reason. */
type TileResult = { total: number | null; items: QueueItem[]; message: string | null };

/**
 * The moderation surface's dashboard.
 *
 * It did not exist. `/admin` was a single `redirect("/admin/listings")` and the sidebar's Dashboard
 * row pointed at it, so pressing Dashboard on the queue reloaded the queue — reported twice as a
 * button that does nothing (QA_STATUS 31o, 31s). This is the page it should always have opened, and
 * the row points here now.
 *
 * <b>Nothing here is computed on this surface.</b> Every tile names a filter of the moderation
 * queue and reads the `total` that `/api/v1/admin/listings` already returns for it, with
 * `pageSize=1` where only the figure is wanted; the staged-edit tile counts the rows of
 * `/api/v1/admin/listing-changes`. So a tile and the list it opens are the same query with the same
 * permission, and no count can drift from the screen behind it. Nine reads, issued in parallel —
 * see `lib/admin-dashboard.ts` for why that is preferred to a dashboard endpoint of its own.
 *
 * The figures are a count of rows that exist. There is no "visits", "views" or "revenue" tile, for
 * the reason the super-admin dashboard gives: nothing in the database records any of them, and a
 * tile that always reads zero is worse than no tile.
 */
export default async function AdminOverviewPage() {
  /* The tiles decide what is fetched, so a card cannot end up showing a figure from a different
     filter: each request is built from the tile it belongs to. The staged-edit tile is the one that
     is not a queue filter, so it is fetched separately and by its own client function. */
  const queueTiles = DASHBOARD_TILES.filter((tile) => tile.status !== LISTING_CHANGES);

  const [me, changes, ...queues] = await Promise.all([
    getAdminProfile(),
    listListingChanges("pending_review"),
    ...queueTiles.map((tile) =>
      getQueue(tile.status, 1, tile.plan as ListingPlan | undefined, undefined, tile.sample ?? 1),
    ),
  ]);

  const permissions = me.ok ? me.data.permissions : [];

  /* One entry per tile, keyed by the tile's own key. A refusal or a failure is kept as a message
     rather than as a zero: a dashboard that reports 0 listings because the API was unreachable is
     worse than one that says it could not count them. */
  const results = new Map<string, TileResult>();
  queueTiles.forEach((tile, index) => {
    const result = queues[index]!;
    results.set(
      tile.key,
      result.ok
        ? { total: result.data.total, items: result.data.items, message: null }
        : { total: null, items: [], message: result.message },
    );
  });
  results.set(
    TILE_CHANGES,
    changes.ok
      ? { total: changes.data.length, items: [], message: null }
      : { total: null, items: [], message: changes.message },
  );

  const changeRows: ListingChangeQueueItem[] = changes.ok
    ? changes.data.slice(0, SAMPLE_SIZE)
    : [];
  const recent = results.get(TILE_TOTAL)?.items ?? [];
  const waiting = results.get(TILE_PENDING)?.items ?? [];
  const mayReviewChanges = permissions.includes(PERMISSION_REVIEW_CHANGES);

  /* Whichever requests failed, named once at the top rather than as a broken tile each. The
     messages come from the shared `messageForStatus`, so a refusal reads as a refusal and a 502
     while the API cold-starts reads as the server having a problem.

     Only the tiles this account can see. The staged-edit count is requested in parallel with the
     profile that says whether it is allowed, so an account without `listings.review` gets a refusal
     back for a tile it is not shown -- and reporting that would be the page complaining about a
     request the person never asked for. */
  const failures = [
    ...new Set(
      allowed(DASHBOARD_TILES, permissions)
        .map((tile) => results.get(tile.key)?.message)
        .filter(Boolean),
    ),
  ];

  return (
    <>
      <PageTitle title="Dashboard" breadcrumb={[{ label: "Admin" }, { label: "Dashboard" }]} />

      {failures.length > 0 ? (
        <div role="alert" className="alert alert-warning">
          {failures.length === 1
            ? failures[0]
            : "Some of these figures could not be counted: " + failures.join(" ")}
        </div>
      ) : null}

      {DASHBOARD_GROUPS.map((group) => {
        const tiles = allowed(group.tiles, permissions);
        if (tiles.length === 0) return null;

        return (
          <div className="row g-3 mb-4" key={group.key}>
            <div className="col-12">
              <div className="card mb-0">
                <div className="card-body">
                  <h4 className="card-title mb-1">{group.heading}</h4>
                  <p className="card-title-desc mb-3">{group.description}</p>

                  <div className="row g-3">
                    {tiles.map((tile) => (
                      /* Every card is a link to the filter it counts -- the figure and the list
                         behind it are one query, so pressing a number shows exactly the rows it
                         counted. An uncounted tile shows a dash and still links. */
                      <StatCard
                        key={tile.key}
                        label={tile.label}
                        value={results.get(tile.key)?.total ?? "—"}
                        href={hrefFor(tile)}
                        width={group.width}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })}

      <div className="row g-3 mb-4">
        {/* ------------------------------------------------ what owners have submitted */}
        <div className="col-12 col-xl-6">
          <div className="card h-100 mb-0">
            <div className="card-body">
              <div className="d-flex flex-wrap align-items-start justify-content-between gap-2">
                <div>
                  <h4 className="card-title mb-1">Submitted and waiting for review</h4>
                  {/* The order is stated because it is not the obvious one: the queue is
                      first-come-first-served (`ModerationQueueQuery.OldestFirst`), so these are the
                      ones that have waited longest rather than the ones that arrived last. */}
                  <p className="card-title-desc mb-0">
                    The {SAMPLE_SIZE} that have waited longest, oldest first — the order the queue
                    works in.
                  </p>
                </div>
                <Link
                  href={listingFilterHref(PATHS, { status: "pending_review", plan: "", q: "" }, {})}
                  className="btn btn-sm btn-outline-secondary text-nowrap"
                >
                  Open the queue
                </Link>
              </div>

              {waiting.length === 0 ? (
                <div className="mt-3">
                  <EmptyState icon="bx bx-check-double" title="Nothing is waiting for review">
                    Submitted listings appear here as soon as an owner sends one in.
                  </EmptyState>
                </div>
              ) : (
                <div className="table-responsive mt-3">
                  <table className="table table-hover align-middle mb-0 hl-stacked">
                    <thead className="table-light">
                      <tr>
                        <th scope="col">Listing</th>
                        <th scope="col" className="text-center">
                          Status
                        </th>
                        <th scope="col" className="text-nowrap">
                          Submitted
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {waiting.map((listing) => (
                        <tr key={listing.id}>
                          <td data-label="Listing" className="py-3">
                            <Link href={`/admin/listings/${listing.id}`} className="fw-semibold text-body">
                              {listing.name}
                            </Link>
                            <span className="d-block text-muted font-size-12">
                              {listing.categoryName ?? "No category"} &middot; {listing.localityName}
                            </span>
                          </td>
                          <td data-label="Status" className="py-3 text-center">
                            <StatusBadge status={listing.status} />
                          </td>
                          <td data-label="Submitted" className="py-3 text-muted font-size-13 text-nowrap">
                            {formatWhen(listing.createdAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ------------------------------------------------ edits to listings already on the site */}
        <div className="col-12 col-xl-6">
          <div className="card h-100 mb-0">
            <div className="card-body">
              <div className="d-flex flex-wrap align-items-start justify-content-between gap-2">
                <div>
                  <h4 className="card-title mb-1">Listing changes awaiting review</h4>
                  <p className="card-title-desc mb-0">
                    Edits to listings that are already on the site. The live page does not change
                    until one is approved.
                  </p>
                </div>
                {mayReviewChanges ? (
                  <Link
                    href={PATHS.changes}
                    className="btn btn-sm btn-outline-secondary text-nowrap"
                  >
                    Open the changes
                  </Link>
                ) : null}
              </div>

              {!mayReviewChanges ? (
                <p className="alert alert-light border mt-3 mb-0 font-size-13">
                  Your account cannot review listings. Ask a super admin for the &quot;Review and
                  approve listings&quot; permission.
                </p>
              ) : changeRows.length === 0 ? (
                <div className="mt-3">
                  <EmptyState icon="bx bx-check-double" title="No changes waiting">
                    An owner&apos;s edit to a live listing appears here when they submit it.
                  </EmptyState>
                </div>
              ) : (
                <div className="table-responsive mt-3">
                  <table className="table table-hover align-middle mb-0 hl-stacked">
                    <thead className="table-light">
                      <tr>
                        <th scope="col">Listing</th>
                        <th scope="col" className="text-end text-nowrap">
                          Changed
                        </th>
                        <th scope="col" className="text-nowrap">
                          Submitted
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {changeRows.map((item) => (
                        <tr key={item.listingId}>
                          <td data-label="Listing" className="py-3">
                            <Link
                              href={`${PATHS.changes}?status=pending_review&listing=${item.listingId}`}
                              className="fw-semibold text-body"
                            >
                              {item.listingName}
                            </Link>
                            <span className="d-block text-muted font-size-12">
                              {item.localityName} &middot; listing is {item.listingStatus}
                            </span>
                          </td>
                          <td data-label="Changed" className="py-3 text-end text-nowrap">
                            {item.fieldsChanged} field{item.fieldsChanged === 1 ? "" : "s"}
                            {item.sectionsChanged > 0 ? (
                              <span className="d-block text-muted font-size-12">
                                +{item.sectionsChanged} section
                                {item.sectionsChanged === 1 ? "" : "s"}
                              </span>
                            ) : null}
                          </td>
                          <td data-label="Submitted" className="py-3 text-muted font-size-13 text-nowrap">
                            {formatWhen(item.submittedAt ?? item.updatedAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ------------------------------------------------ recently added or changed */}
      <div className="row g-3 mb-4">
        <div className="col-12">
          <div className="card mb-0">
            <div className="card-body">
              <h4 className="card-title mb-1">Recently added or changed</h4>
              <p className="card-title-desc mb-3">
                The last {SAMPLE_SIZE} listings to be touched, whatever their status — a submission,
                an approval or a correction all count as a change. Newest first.
              </p>

              {recent.length === 0 ? (
                <EmptyState icon="bx bx-list-ul" title="No listings yet">
                  Nothing has been added to the directory.
                </EmptyState>
              ) : (
                <div className="table-responsive">
                  <table className="table table-hover align-middle mb-0 hl-stacked">
                    <thead className="table-light">
                      <tr>
                        <th scope="col">Listing</th>
                        <th scope="col">Category</th>
                        <th scope="col" className="text-center">
                          Status
                        </th>
                        <th scope="col" className="text-nowrap">
                          Added
                        </th>
                        <th scope="col" className="text-nowrap">
                          Last change
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {recent.map((listing) => (
                        <tr key={listing.id}>
                          <td data-label="Listing" className="py-3">
                            <div className="d-flex align-items-center gap-2">
                              <Link href={`/admin/listings/${listing.id}`} className="fw-semibold text-body">
                                {listing.name}
                              </Link>
                              {listing.isVerified ? (
                                <span className="badge bg-primary-subtle text-primary">Verified</span>
                              ) : null}
                            </div>
                            <span className="d-block text-muted font-size-12">
                              {listing.localityName}
                            </span>
                          </td>
                          <td data-label="Category" className="py-3 text-muted">{listing.categoryName ?? "No category"}</td>
                          <td data-label="Status" className="py-3 text-center">
                            <StatusBadge status={listing.status} />
                          </td>
                          <td data-label="Added" className="py-3 text-muted font-size-13 text-nowrap">
                            {formatWhen(listing.createdAt)}
                          </td>
                          <td data-label="Last change" className="py-3 text-muted font-size-13 text-nowrap">
                            {formatWhen(listing.updatedAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ------------------------------------------------ where to go next */}
      <div className="row g-3">
        <div className="col-12">
          <div className="card mb-0">
            <div className="card-body">
              <h4 className="card-title mb-1">Quick links</h4>
              <p className="card-title-desc mb-3">
                Only what this account may open: each row is gated on the permission the API checks.
              </p>

              <div className="row g-2">
                {allowed(QUICK_LINKS, permissions).map((link) => (
                  <div className="col-12 col-md-6 col-xl-4" key={link.href}>
                    <Link
                      href={link.href}
                      className="btn btn-outline-secondary w-100 text-start d-block py-2"
                    >
                      <span className="d-block fw-semibold">{link.label}</span>
                      <span className="d-block text-muted font-size-12 text-wrap">
                        {link.detail}
                      </span>
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
