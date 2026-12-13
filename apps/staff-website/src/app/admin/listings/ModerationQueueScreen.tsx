import Link from "next/link";
import { Pagination } from "@/components/Pagination";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState, FilterTabs } from "@/components/minia/FilterTabs";
import { PageTitle } from "@/components/minia/PageTitle";
import {
  ALL_STATUSES,
  LISTING_PLANS,
  QUEUE_STATUSES,
  describeStatus,
  formatWhen,
  getAdminProfile,
  getQueue,
  type ListingPlan,
} from "@/lib/admin-api";
import {
  LISTING_CHANGES,
  LISTING_PLAN_TABS,
  LISTING_STATUS_TABS,
  listingFilterHref,
} from "@/lib/listing-tabs";
import { type StaffSurface, listingsPath, moderationPath, sectionPath } from "@/lib/staff-surface";

type Props = {
  /** Which surface is rendering this: it decides where every link on the screen points. */
  surface: StaffSurface;
  searchParams: Promise<{
    status?: string;
    plan?: string;
    page?: string;
    decided?: string;
    added?: string;
    q?: string;
    corrected?: string;
  }>;
};

/**
 * The moderation queue: what owners have submitted, and the decision on each.
 *
 * One screen, mounted twice, for the reason `lib/staff-surface.ts` gives against `moderationPath`.
 * This is where a listing is approved or rejected, and the most privileged account in the system
 * could not reach it: it was the only shared section still without a super-admin mount after the
 * fourteen that came before, because the super surface's own `/listings` was already taken by
 * listing management.
 *
 * Every link, filter, search target and pagination href is built from the surface it was given, so
 * neither mount can send somebody to the other surface.
 *
 * On the original's Minia layout.
 *
 * The rows were a `<ul>` of bordered boxes; they are a table now, which is what the original uses
 * for every list of listings, and which is also what put the stray bullet beside each card once
 * Bootstrap's list styling came back. The queue, the filters and the paging are unchanged — same
 * API call, same statuses, same URL-as-state.
 */
export async function ModerationQueueScreen({ surface, searchParams }: Props) {
  const {
    status: rawStatus,
    plan: rawPlan,
    page: rawPage,
    decided,
    q: rawQuery,
    corrected,
  } = await searchParams;

  /** This screen's own address on the surface it is being drawn on. */
  const here = moderationPath(surface);

  // Anything unknown falls back to the review queue; the API validates the value again.
  const known = QUEUE_STATUSES.includes(rawStatus as (typeof QUEUE_STATUSES)[number]);
  const status = known || rawStatus === ALL_STATUSES ? rawStatus! : "pending_review";
  const plan = LISTING_PLANS.includes(rawPlan as ListingPlan) ? (rawPlan as ListingPlan) : undefined;
  const page = Math.max(Number.parseInt(rawPage ?? "1", 10) || 1, 1);
  const search = rawQuery?.trim() ? rawQuery.trim() : undefined;

  const [result, me] = await Promise.all([getQueue(status, page, plan, search), getAdminProfile()]);

  /* Where the filter rows point. `lib/listing-tabs.ts` decides what a tab does -- the other filter
     survives, the search survives, the page number does not -- and both Listings pages draw their
     rows from it, so the two surfaces cannot drift apart on the question of which listings there
     are. */
  const paths = { listings: here, changes: sectionPath(surface, "/listing-changes") };
  const state = { status, plan: plan ?? "", q: search ?? "" };
  const filterHref = (next: { status?: string; plan?: string }) =>
    listingFilterHref(paths, state, next);

  /* The same filters with the search taken off, which is what Clear goes to. */
  const clearedHref = () => listingFilterHref(paths, { ...state, q: "" }, {});

  /* Whether the staged-edit tab belongs on this mount.

     This screen is the Listings page on the admin surface, and the *submission queue* on the
     super-admin one -- there, Listings is the directory at `/super-admin/listings`. The tab is
     offered where its row comes back to, which is the Listings page. On the submission queue it
     would send somebody to a screen whose own All tab returns them to a different list than the one
     they left. */
  const offersChangesTab = here === listingsPath(surface);
  const statusTabs = offersChangesTab
    ? LISTING_STATUS_TABS
    : LISTING_STATUS_TABS.filter((tab) => tab.value !== LISTING_CHANGES);

  const heading = status === ALL_STATUSES ? "All listings" : describeStatus(status).label;

  return (
    <>
      <PageTitle title="Listings" breadcrumb={[{ label: "Listings" }, { label: heading }]} />

      <div className="row mb-3">
        <div className="col-12">
          <div className="card">
            <div className="card-body">
              <h4 className="card-title mb-1">Moderation queue</h4>
              <p className="card-title-desc mb-3">
                Owners submit listings for review. Nothing reaches the public site until someone
                approves it.
              </p>

              {/* A GET form, so the search is in the URL like every other filter here: the page
                  can be bookmarked, the back button works, and no client JavaScript is involved.
                  The hidden fields carry the current filters, because a search inside "Suspended"
                  should stay inside it. */}
              <form method="get" action={here} className="mb-3" role="search">
                <input type="hidden" name="status" value={status} />
                {plan ? <input type="hidden" name="plan" value={plan} /> : null}
                <label className="form-label font-size-13" htmlFor="listing-search">
                  Find a listing
                </label>
                <div className="d-flex gap-2" style={{ maxWidth: "32rem" }}>
                  <input
                    id="listing-search"
                    name="q"
                    type="search"
                    defaultValue={search ?? ""}
                    maxLength={80}
                    placeholder="Business name, URL or phone number"
                    className="form-control"
                  />
                  <button type="submit" className="btn btn-primary">
                    Search
                  </button>
                  {search ? (
                    <Link href={clearedHref()} className="btn btn-outline-secondary">
                      Clear
                    </Link>
                  ) : null}
                </div>
              </form>

              {/* The status row: All, the five statuses a listing can hold, and -- on the Listings
                  page -- the staged edits waiting on listings that are already live. The last is
                  not a status and does not filter this table: it opens the screen that compares the
                  published listing with what its owner proposes. */}
              <FilterTabs
                tabs={statusTabs}
                current={status}
                hrefFor={(value) => filterHref({ status: value })}
              />

              {/* The plan, on its own row of the same tabs the statuses use -- this is what the
                  Free Listings and Verified Listings menu rows open. Verified means paid up right
                  now, from the entitlement view, not what the listing once bought. Independent of
                  the row above: "Live" and "Verified" is a question somebody asks. */}
              <FilterTabs
                label="Filter by plan"
                tabs={LISTING_PLAN_TABS}
                current={plan ?? ""}
                hrefFor={(value) => filterHref({ plan: value })}
              />

              {corrected ? (
                <div role="status" className="alert alert-success">
                  Listing updated. The public page shows the change within a minute.
                </div>
              ) : null}

              {decided ? (
                <div role="status" className="alert alert-success">
                  {decided === "approved"
                    ? "Listing approved. It is live on the site now."
                    : "Listing rejected. The owner can edit it and submit it again."}
                </div>
              ) : null}

              {!result.ok ? (
                <div role="alert" className="alert alert-danger mb-0">
                  {result.message}
                </div>
              ) : result.data.items.length === 0 ? (
                <EmptyState
                  icon="bx bx-check-double"
                  title={
                    search
                      ? `Nothing matches “${search}”`
                      : status === "pending_review"
                        ? "Nothing is waiting for review"
                        : "No listings with this status"
                  }
                >
                  {result.data.total > 0
                    ? "That page is past the end of the list."
                    : search
                      ? "The search looks at the business name, the page address and the phone number. The status filter still applies, so try All."
                      : status === "pending_review"
                        ? "Submitted listings appear here as soon as an owner sends one in."
                        : "Try another status."}
                </EmptyState>
              ) : (
                <>
                  <p className="text-muted font-size-13">
                    {result.data.total} {result.data.total === 1 ? "listing" : "listings"}
                    {status === "pending_review" ? ", oldest submission first" : ""}
                  </p>

                  <div className="table-responsive">
                    <table className="table table-hover align-middle mb-0 hl-stacked">
                      <thead className="table-light">
                        <tr>
                          <th scope="col">Listing</th>
                          <th scope="col">Category</th>
                          <th scope="col">Contact</th>
                          {/* Fixed width so the badge column does not shuffle as statuses change
                              length between "Live" and "Waiting for review". */}
                          <th scope="col" className="text-center" style={{ width: "10rem" }}>
                            Status
                          </th>
                          <th scope="col">Submitted</th>
                          <th scope="col">Last change</th>
                          <th scope="col" className="text-end">
                            Action
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.data.items.map((listing) => (
                          <tr key={listing.id}>
                            <td data-label="Listing" className="py-3">
                              <div className="d-flex align-items-center gap-2">
                                <Link
                                  href={`${here}/${listing.id}`}
                                  className="fw-semibold text-body"
                                >
                                  {listing.name}
                                </Link>
                                {/* Whether this business is paying, which a reviewer could not see
                                    before. It comes from the entitlement view, so it disappears the
                                    day a plan lapses rather than showing what was once bought. */}
                                {listing.isVerified ? (
                                  <span className="badge bg-primary-subtle text-primary">Verified</span>
                                ) : null}
                              </div>
                            </td>
                            <td data-label="Category" className="py-3 text-muted">
                              {listing.categoryName ?? "No category"}
                              <span className="d-block font-size-12">{listing.localityName}</span>
                            </td>
                            {/* Phone and address on their own lines: run together they read as one
                                string, and the address is the longer of the two. */}
                            <td data-label="Contact" className="py-3 text-muted">
                              <span className="d-block text-nowrap">{listing.phonePrimary}</span>
                              {listing.addressLine ? (
                                <span className="d-block font-size-12">{listing.addressLine}</span>
                              ) : null}
                            </td>
                            <td data-label="Status" className="py-3 text-center">
                              <StatusBadge status={listing.status} />
                            </td>
                            <td data-label="Submitted" className="py-3 text-muted font-size-13 text-nowrap">
                              {formatWhen(listing.createdAt)}
                            </td>
                            <td data-label="Last change" className="py-3 text-muted font-size-13 text-nowrap">
                              {formatWhen(listing.updatedAt)}
                            </td>
                            <td data-label="Action" className="py-3 text-end">
                              <Link
                                href={`${here}/${listing.id}`}
                                className="btn btn-sm btn-primary"
                              >
                                {listing.status === "pending_review" ? "Review" : "Open"}
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <Pagination
                    page={result.data.page}
                    totalPages={result.data.totalPages}
                    /* Every filter travels with the page number. `plan` was missing here, so
                       page two of Verified Listings quietly showed every plan. */
                    params={{
                      status,
                      ...(plan ? { plan } : {}),
                      ...(search ? { q: search } : {}),
                    }}
                    basePath={here}
                  />
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
