import type { Metadata } from "next";
import Link from "next/link";
import { Pagination } from "@/components/Pagination";
import { EmptyState, FilterTabs } from "@/components/minia/FilterTabs";
import { PageTitle } from "@/components/minia/PageTitle";
import {
  EVERY_STATUS,
  LISTING_PLAN_TABS,
  LISTING_STATUS_TABS,
  currentPlanTab,
  currentStatusTab,
  listingFilterHref,
} from "@/lib/listing-tabs";
import {
  PERMISSION_LISTINGS_CREATE,
  PERMISSION_LISTINGS_DELETE,
  PERMISSION_LISTINGS_FEATURE,
  describeStatus,
  formatWhen,
  getProfile,
  listListings,
} from "@/lib/super-admin-api";
import { ConfirmButton } from "@/components/ConfirmButton";
import { deleteListingAction } from "./actions";
import { FeatureToggle } from "./FeatureToggle";

export const metadata: Metadata = { title: "Listings" };
export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{
    q?: string;
    status?: string;
    plan?: string;
    page?: string;
    done?: string;
    error?: string;
  }>;
};

/** The theme's soft badge per status tone, matching the admin site's StatusBadge. */
const TONES: Record<string, string> = {
  grey: "bg-secondary-subtle text-secondary",
  amber: "bg-warning-subtle text-warning",
  green: "bg-success-subtle text-success",
  red: "bg-danger-subtle text-danger",
};

/**
 * Every listing on the platform, on the original's Minia layout.
 *
 * A table, as the original uses for its own listing lists, with the Feature toggle in the row
 * rather than below it. Adding, correcting and removing a listing happens here; approving and
 * rejecting what owners submit happens on the admin site.
 */
export default async function ListingsPage({ searchParams }: Props) {
  const { q, status: rawStatus, plan: rawPlan, page: rawPage, done, error } = await searchParams;
  const page = Number.parseInt(rawPage ?? "1", 10);

  /* The two filter rows, from `lib/listing-tabs.ts`, which the admin surface's Listings page draws
     from as well. They were two `<select>` boxes inside the search form here: the same filters, one
     press further away, and labelled differently from the other surface's. */
  const statusTab = currentStatusTab(rawStatus);
  const planTab = currentPlanTab(rawPlan);

  /* "All" is the absence of a status filter wearing a name, so it can travel in a query string
     (`ModerationQueueQuery.AllStatuses`). The endpoint compares `li.status = @status`, so sending
     it would match nothing at all: it is translated here rather than passed on. An unknown status
     is All too -- `currentStatusTab` decides that -- which is why a hand-typed `?status=live` now
     shows the list instead of an empty table. */
  const status = statusTab === EVERY_STATUS ? undefined : statusTab;
  const plan = planTab || undefined;

  const paths = { listings: "/super-admin/listings", changes: "/super-admin/listing-changes" };
  const filterHref = (next: { status?: string; plan?: string }) =>
    listingFilterHref(paths, { status: statusTab, plan: planTab, q: q ?? "" }, next);
  /* The same filters with the search taken off, which is what Clear goes to. */
  const clearedHref = listingFilterHref(paths, { status: statusTab, plan: planTab, q: "" }, {});

  /* Where the Feature toggle sends you back to: this same page, with the search, filter and page
     intact, so curating the shelf does not lose your place in a list of hundreds. */
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (status) params.set("status", status);
  if (plan) params.set("plan", plan);
  if (rawPage) params.set("page", rawPage);
  const returnTo = params.size > 0 ? `/super-admin/listings?${params}` : "/super-admin/listings";

  /* What the breadcrumb says, taken from the tab that is marked rather than written again here. */
  const currentTabLabel =
    LISTING_STATUS_TABS.find((tab) => tab.value === statusTab)?.label ?? "All";

  const [result, me] = await Promise.all([
    listListings({ q, status, plan, page: Number.isSafeInteger(page) && page > 0 ? page : 1 }),
    getProfile(),
  ]);

  const mayAdd = me.ok && me.data.permissions.includes(PERMISSION_LISTINGS_CREATE);
  const mayFeature = me.ok && me.data.permissions.includes(PERMISSION_LISTINGS_FEATURE);
  /* `listings.delete` is a super-admin-only permission (AdminPermissions.SuperAdminOnly), so an
     administrator signing in here never holds it and the column is simply absent for them. The
     column being absent is not the control: the API refuses the call. */
  const mayRemove = me.ok && me.data.permissions.includes(PERMISSION_LISTINGS_DELETE);

  return (
    <>
      <PageTitle
        title="Listings"
        breadcrumb={[{ label: "Listings" }, { label: currentTabLabel }]}
        action={
          mayAdd ? (
            <Link href="/super-admin/listings/new" className="btn btn-primary">
              <i className="bx bx-plus align-middle me-1" /> Add a listing
            </Link>
          ) : null
        }
      />

      {done ? (
        <div role="status" className="alert alert-success">
          {done}
        </div>
      ) : null}

      {/* Featuring is refused when the shelf is full or the listing is not live, and the reason is
          worth reading rather than swallowing into a toggle that silently did not move. */}
      {error ? (
        <div role="alert" className="alert alert-danger">
          {error}
        </div>
      ) : null}

      <div className="row g-3">
        <div className="col-12">
          <div className="card mb-0">
            <div className="card-body">
              <h4 className="card-title mb-1">Every listing on the platform</h4>
              <p className="card-title-desc mb-3">
                Adding, correcting and removing one happens here; approving and rejecting what
                owners submit happens on the admin site.
              </p>

              {/* A plain GET form, so the search and the filters end up in the URL and can be
                  shared. The two filters are hidden fields rather than boxes of their own: they are
                  the tab rows below, and a search inside "Draft" should stay inside it. */}
              <form method="get" action="/super-admin/listings" className="mb-3" role="search">
                {status ? <input type="hidden" name="status" value={status} /> : null}
                {plan ? <input type="hidden" name="plan" value={plan} /> : null}
                <label htmlFor="q" className="form-label font-size-13">
                  Search by name
                </label>
                <div className="d-flex gap-2" style={{ maxWidth: "32rem" }}>
                  <input
                    id="q"
                    name="q"
                    type="search"
                    defaultValue={q ?? ""}
                    maxLength={80}
                    placeholder="Smile Care"
                    className="form-control"
                  />
                  <button type="submit" className="btn btn-primary">
                    Search
                  </button>
                  {q ? (
                    <Link href={clearedHref} className="btn btn-outline-secondary">
                      Clear
                    </Link>
                  ) : null}
                </div>
              </form>

              {/* The status row: All, the five statuses a listing can hold, and the staged edits
                  waiting on listings that are already live. The last is not a status and does not
                  filter this table -- it opens the screen that compares the published listing with
                  what its owner proposes.

                  An archived listing has no tab of its own, as it has no row in
                  `ModerationQueueQuery.AllowedStatuses`: it is off the site and out of moderation.
                  It is still listed and counted under All, with "Archived" on its badge. */}
              <FilterTabs
                tabs={LISTING_STATUS_TABS}
                current={statusTab}
                hrefFor={(value) => filterHref({ status: value })}
              />

              {/* The plan, on its own row, because it is an independent question: "Live" and
                  "Verified" is one somebody asks. Verified means paid up right now, from the
                  entitlement view, not what the listing once bought. */}
              <FilterTabs
                label="Filter by plan"
                tabs={LISTING_PLAN_TABS}
                current={planTab}
                hrefFor={(value) => filterHref({ plan: value })}
              />

              {!result.ok ? (
                <div role="alert" className="alert alert-danger mb-0">
                  {result.message}
                </div>
              ) : result.data.items.length === 0 ? (
                <EmptyState icon="bx bx-search-alt" title="No listings match that">
                  {q
                    ? "The search looks at the business name and the page address. Both filters still apply, so try All."
                    : "No listing has this status and plan. Try All, or All Plans."}
                </EmptyState>
              ) : (
                <>
                  <p className="text-muted font-size-13">
                    {result.data.total} listing{result.data.total === 1 ? "" : "s"}
                  </p>

                  <div className="table-responsive">
                    <table className="table table-hover align-middle mb-0 hl-stacked">
                      <thead className="table-light">
                        <tr>
                          <th scope="col">Listing</th>
                          <th scope="col">Category</th>
                          <th scope="col">Contact</th>
                          <th scope="col">Added</th>
                          <th scope="col" className="text-center" style={{ width: "10rem" }}>
                            Status
                          </th>
                          {mayFeature ? (
                            <th scope="col" className="text-end">
                              Featured
                            </th>
                          ) : null}
                          {mayRemove ? (
                            <th scope="col" className="text-end">
                              Remove
                            </th>
                          ) : null}
                        </tr>
                      </thead>
                      <tbody>
                        {result.data.items.map((listing) => {
                          const tone = describeStatus(listing.status);
                          return (
                            <tr key={listing.id}>
                              <td data-label="Listing" className="py-3">
                                <div className="d-flex align-items-center gap-2">
                                  <Link
                                    href={`/super-admin/listings/${listing.id}`}
                                    className="fw-semibold text-body"
                                  >
                                    {listing.name}
                                  </Link>
                                  {listing.isVerified ? (
                                    <span className="badge bg-primary-subtle text-primary">Verified</span>
                                  ) : null}
                                </div>
                              </td>
                              <td data-label="Category" className="py-3 text-muted">
                                {listing.categoryName ?? "No category"}
                                <span className="d-block font-size-12">{listing.localityName}</span>
                              </td>
                              <td data-label="Contact" className="py-3 text-muted text-nowrap">{listing.phonePrimary}</td>
                              <td data-label="Added" className="py-3 text-muted font-size-13 text-nowrap">
                                {formatWhen(listing.createdAt)}
                              </td>
                              <td data-label="Status" className="py-3 text-center">
                                <span className={`badge ${TONES[tone.tone]}`}>{tone.label}</span>
                              </td>
                              {mayFeature ? (
                                <td data-label="Featured" className="py-3 text-end">
                                  <FeatureToggle
                                    listingId={listing.id}
                                    featured={listing.featuredAt !== null}
                                    live={listing.status === "active"}
                                    returnTo={returnTo}
                                  />
                                </td>
                              ) : null}
                              {mayRemove ? (
                                <td data-label="Remove" className="py-3 text-end">
                                  {/* One form per row, so each row's own submit state disables its
                                      own button and nothing else. `returnTo` brings you back to
                                      this search, filter and page rather than to the top of the
                                      list; the action refuses anything that is not a path on this
                                      site. */}
                                  <form action={deleteListingAction.bind(null, listing.id)}>
                                    <input type="hidden" name="returnTo" value={returnTo} />
                                    {/* Two deletions, two confirmations. The flag is in the form
                                        rather than decided in the action, so what the API is asked
                                        for is exactly what the person was shown and agreed to; a
                                        row with no financial history never carries it, and the API
                                        would refuse it with a 409 if the page were out of date. */}
                                    {listing.hasFinancialHistory ? (
                                      <>
                                        <input
                                          type="hidden"
                                          name="acknowledgeFinancialHistory"
                                          value="true"
                                        />
                                        <ConfirmButton
                                          label="Delete"
                                          title="Permanently delete this listing?"
                                          subject={listing.name}
                                          confirmLabel="Delete Permanently"
                                          className="btn btn-sm btn-outline-danger text-nowrap"
                                        >
                                          <strong>
                                            This listing has a Verified subscription or payment
                                            history.
                                          </strong>{" "}
                                          Deleting it permanently removes the listing, its photos,
                                          enquiries and reviews. Its subscription periods and
                                          payment records are kept, because they are financial
                                          records and are not ours to erase. This action cannot be
                                          undone.
                                        </ConfirmButton>
                                      </>
                                    ) : (
                                      <ConfirmButton
                                        label="Delete"
                                        title="Permanently delete this listing?"
                                        subject={listing.name}
                                        confirmLabel="Delete Permanently"
                                        className="btn btn-sm btn-outline-danger text-nowrap"
                                      >
                                        The listing goes, and so do its photos, enquiries and
                                        reviews. This action cannot be undone.
                                      </ConfirmButton>
                                    )}
                                  </form>
                                </td>
                              ) : null}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <Pagination
                    page={result.data.page}
                    totalPages={result.data.totalPages}
                    params={{ q, status, plan }}
                    basePath="/super-admin/listings"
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
