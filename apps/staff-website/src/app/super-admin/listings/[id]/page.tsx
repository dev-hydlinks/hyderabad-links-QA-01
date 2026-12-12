import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ListingForm } from "@/components/ListingForm";
import { ListingStaffNav } from "@/components/ListingStaffNav";
import { PageTitle } from "@/components/minia/PageTitle";
import {
  PERMISSION_LISTINGS_DELETE,
  PERMISSION_LISTINGS_EDIT,
  PERMISSION_LISTINGS_FEATURE,
  describeStatus,
  formatWhen,
  getCategories,
  getListing,
  getListingAlerts,
  getProfile,
  type ListingDetail,
} from "@/lib/super-admin-api";
import { archiveListingAction, deleteListingAction, saveListingAction, setFeaturedAction } from "../actions";
import { AlertForm } from "./AlertForm";
import { ConfirmButton } from "@/components/ConfirmButton";

export const metadata: Metadata = { title: "Listing" };
export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ added?: string; done?: string; error?: string }>;
};

const TONES: Record<string, string> = {
  grey: "bg-secondary-subtle text-secondary",
  amber: "bg-warning-subtle text-warning",
  green: "bg-success-subtle text-success",
  red: "bg-danger-subtle text-danger",
};

export default async function ListingPage({ params, searchParams }: Props) {
  const { id: rawId } = await params;
  const { added, done, error } = await searchParams;
  const id = Number.parseInt(rawId, 10);
  if (!Number.isSafeInteger(id) || id < 1) notFound();

  const [result, me, categories, alerts] = await Promise.all([
    getListing(id),
    getProfile(),
    getCategories(),
    getListingAlerts(id),
  ]);

  if (!result.ok) {
    /* A listing that is not there -- a mistyped id, or one somebody deleted while this tab was
       open -- is a 404 and gets the not-found screen next to this file, which says so and offers
       the way back. Everything else is a failure of the call rather than of the id. */
    if (result.status === 404) notFound();
    return <ListingUnavailable status={result.status} message={result.message} id={id} />;
  }

  const listing = result.data;
  const tone = describeStatus(listing.status);
  const mayEdit = me.ok && me.data.permissions.includes(PERMISSION_LISTINGS_EDIT);
  const mayRemove = me.ok && me.data.permissions.includes(PERMISSION_LISTINGS_DELETE);
  const mayFeature = me.ok && me.data.permissions.includes(PERMISSION_LISTINGS_FEATURE);

  return (
    <>
      <PageTitle
        title={listing.name}
        breadcrumb={[{ label: "Listings", href: "/super-admin/listings" }, { label: listing.name }]}
        action={
          <Link href="/super-admin/listings" className="btn btn-outline-secondary">
            <i className="mdi mdi-arrow-left me-1" /> Back to listings
          </Link>
        }
      />

      <ListingStaffNav listingId={listing.id} current="detail" />

      {added ? (
        <div role="status" className="alert alert-success">
          Added and published.
        </div>
      ) : null}
      {done ? (
        <div role="status" className="alert alert-success">
          {done}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="alert alert-danger">
          {error}
        </div>
      ) : null}

      <div className="row g-3 mb-4">
        {/* The edit form takes the width; the facts about the listing sit beside it rather than
            above, so correcting a detail does not mean scrolling past six read-only rows first. */}
        <div className="col-xl-7">
          <div className="card h-100">
            <div className="card-body">
              <h4 className="card-title mb-1">Correct the details</h4>
              <p className="card-title-desc mb-3">
                Editing never changes the status: one waiting for review still needs a decision, and
                a live one stays live. The area is fixed, because it is part of the public web
                address.
              </p>

              {listing.status === "archived" ? (
                <div className="alert alert-light border mb-0 font-size-13">
                  This listing is archived, so it can no longer be edited.
                </div>
              ) : mayEdit ? (
                <ListingForm
                  action={saveListingAction.bind(null, listing.id)}
                  categories={categories}
                  lockedLocalityName={listing.localityName}
                  initialValues={{
                    name: listing.name,
                    categorySlug: listing.categorySlug ?? "",
                    addressLine: listing.addressLine ?? "",
                    pincode: listing.pincode ?? "",
                    phonePrimary: listing.phonePrimary,
                    phoneWhatsapp: listing.phoneWhatsapp ?? "",
                    websiteUrl: listing.websiteUrl ?? "",
                    description: listing.description ?? "",
                    managedBy: listing.managedBy ?? "",
                  }}
                  submitLabel="Save changes"
                />
              ) : (
                <div className="alert alert-light border mb-0 font-size-13">
                  Your account cannot edit listings. It needs the &quot;Edit any listing&quot;
                  permission.
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="col-xl-5">
          <div className="card mb-3">
            <div className="card-body">
              <div className="d-flex align-items-start justify-content-between gap-2 mb-3">
                <div className="min-w-0">
                  <h5 className="font-size-15 mb-1">{listing.name}</h5>
                  <p className="text-muted font-size-13 mb-0">
                    {listing.categoryName ?? "No category"} &middot; {listing.localityName}
                  </p>
                </div>
                <span className={`badge ${TONES[tone.tone] ?? TONES.grey}`}>{tone.label}</span>
              </div>

              <div className="table-responsive mb-0">
                <table className="table table-sm mb-0">
                <tbody>
                  <Fact label="Web address" value={listing.url ?? "No category, so no public page"} block />
                  <Fact label="Submitted by" value={listing.submittedByPhone ?? "Added by staff"} />
                  <Fact label="Added" value={formatWhen(listing.createdAt)} />
                  <Fact label="Last changed" value={formatWhen(listing.updatedAt)} />
                  <Fact
                    label="Verified plan"
                    value={listing.isVerified ? `Paid until ${formatWhen(listing.paidUntil)}` : "Free"}
                  />
                  <Fact
                    label="Last decision"
                    value={
                      listing.reviewedBy
                        ? `${listing.reviewedBy}, ${formatWhen(listing.reviewedAt)}`
                        : "None"
                    }
                  />
                </tbody>
                </table>
              </div>
            </div>
          </div>

          <FeaturedSection listing={listing} mayFeature={mayFeature} />
        </div>
      </div>

      {/* Asking the owner to fix something, and what has already been asked. Both apply whatever
          the listing's status is, so they sit outside the edit form above. */}
      <div className="row g-3 mb-4">
        <div className="col-xl-5">
          <div className="card h-100">
            <div className="card-body">
              <h4 className="card-title mb-3">Ask the owner to change something</h4>
              {mayEdit && alerts.ok ? (
                <AlertForm listingId={listing.id} reasons={alerts.data.reasons} />
              ) : (
                <p className="text-muted font-size-13 mb-0">
                  {mayEdit
                    ? "We could not load the message form. Reload the page to try again."
                    : "Your account cannot write to business owners. It needs the “Edit any listing” permission."}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="col-xl-7">
          <div className="card h-100">
            <div className="card-body">
              <h4 className="card-title mb-3">What has been asked already</h4>
              {!alerts.ok || alerts.data.items.length === 0 ? (
                <p className="text-muted font-size-13 mb-0">Nobody has written to this owner yet.</p>
              ) : (
                alerts.data.items.map((alert) => (
                  <div key={alert.id} className="border rounded p-3 mb-2">
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                      <span className="fw-semibold font-size-13">{alert.reasonLabel}</span>
                      <span
                        className={`badge ${
                          alert.acknowledgedAt === null
                            ? "bg-warning-subtle text-warning"
                            : "bg-secondary-subtle text-secondary"
                        }`}
                      >
                        {alert.acknowledgedAt === null ? "Not read yet" : "Read by the owner"}
                      </span>
                    </div>
                    <p className="mt-2 mb-2" style={{ whiteSpace: "pre-wrap" }}>
                      {alert.message}
                    </p>
                    <p className="text-muted font-size-12 mb-0">
                      {alert.sentByName} &middot; {formatWhen(alert.createdAt)}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {mayRemove ? <RemoveSection listing={listing} /> : null}
    </>
  );
}

/**
 * What this screen says when the listing could not be read, as opposed to not existing.
 *
 * <b>Why this is more than the one alert it replaces.</b> That alert printed `result.message`, and
 * for a 5xx with no JSON body `super-admin-api.ts` has nothing better to offer than "Something went
 * wrong. Please try again." -- which is exactly what this page showed for every listing while
 * `LoadDetail` was throwing on `location.Lat` (see `AdminListingEndpoints.LoadDetail`). A screen
 * saying only that gives a staff member nothing to act on and no way out: they cannot tell whether
 * the id is wrong, whether their session has gone, or whether the API is down, and the only link on
 * the page is a breadcrumb.
 *
 * So the three cases that actually happen are named, the HTTP status is shown -- it is the one
 * detail that makes a report to whoever maintains the API actionable -- and both a retry and a way
 * back are offered. The API's own message is still shown when it had one, because when the API
 * explains itself that explanation is better than anything written here.
 *
 * Nothing is faked and nothing is hidden: there is no mock listing behind this, and the screen does
 * not pretend the listing loaded.
 */
function ListingUnavailable({
  status,
  message,
  id,
}: {
  status: number;
  message: string;
  id: number;
}) {
  // status 0 is `send`'s own marker for a fetch that never got an answer: DNS, TLS, or the timeout.
  const unreachable = status === 0;
  const refused = status === 403;

  return (
    <>
      <PageTitle
        title="Listing"
        breadcrumb={[{ label: "Listings", href: "/super-admin/listings" }, { label: "Unavailable" }]}
        action={
          <Link href="/super-admin/listings" className="btn btn-outline-secondary">
            <i className="mdi mdi-arrow-left me-1" /> Back to listings
          </Link>
        }
      />

      <div className="row">
        <div className="col-12">
          <div className="card border border-danger-subtle mb-0">
            <div className="card-body">
              <h4 className="card-title text-danger mb-2" role="alert">
                This listing could not be loaded
              </h4>

              <p className="card-title-desc mb-3">
                {refused
                  ? "Your account is not allowed to open listings. It needs the “Edit any listing” permission."
                  : unreachable
                    ? "The API did not answer. The listing itself is almost certainly fine — nothing has been changed."
                    : "The API answered, but not with the listing. Nothing has been changed."}
              </p>

              <dl className="row mb-3 font-size-13">
                <dt className="col-sm-3 fw-normal text-muted">Listing id</dt>
                <dd className="col-sm-9 mb-2">{id}</dd>
                <dt className="col-sm-3 fw-normal text-muted">What the API said</dt>
                <dd className="col-sm-9 mb-2">
                  {unreachable ? "No response" : `HTTP ${status}`} &mdash; {message}
                </dd>
              </dl>

              <div className="d-flex flex-wrap gap-2">
                {/* A plain link to this same address: the page is force-dynamic, so following it is
                    a fresh read rather than a re-render of what failed. */}
                <Link href={`/super-admin/listings/${id}`} className="btn btn-sm btn-primary">
                  Try again
                </Link>
                <Link href="/super-admin/listings" className="btn btn-sm btn-outline-secondary">
                  Back to listings
                </Link>
              </div>

              {!refused && !unreachable ? (
                <p className="text-muted font-size-12 mt-3 mb-0">
                  If this keeps happening for every listing rather than this one, it is the API and
                  not the listing. Quote the status above.
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * Whether this listing is on the homepage Featured shelf, and the one button that changes it.
 *
 * Only a live listing can be put on it — the API refuses the rest, because a card on the homepage
 * leading to a page the public cannot see is worse than an emptier shelf. The reason is said here
 * too, rather than leaving someone to discover it by pressing the button.
 */
function FeaturedSection({ listing, mayFeature }: { listing: ListingDetail; mayFeature: boolean }) {
  const featured = listing.featuredAt !== null;
  const live = listing.status === "active";

  return (
    <div className="card mb-0">
      <div className="card-body">
        <h4 className="card-title mb-1">Homepage Featured shelf</h4>
        <p className="card-title-desc mb-3">
          {featured
            ? `On the shelf since ${formatWhen(listing.featuredAt)}.`
            : "Not on the shelf. Featured is chosen by hand; Trending next to it is counted from real activity and cannot be set."}
        </p>

        {!mayFeature ? (
          <p className="text-muted font-size-13 mb-0">
            Your account cannot change it. It needs the &quot;Choose which listings appear on the
            homepage Featured shelf&quot; permission.
          </p>
        ) : !live && !featured ? (
          <p className="text-muted font-size-13 mb-0">
            Only a live listing can be featured. This one is{" "}
            {describeStatus(listing.status).label.toLowerCase()}.
          </p>
        ) : (
          <form action={setFeaturedAction.bind(null, listing.id)}>
            <button
              type="submit"
              name="intent"
              value={featured ? "unfeature" : "feature"}
              className={`btn btn-sm ${featured ? "btn-outline-secondary" : "btn-primary"}`}
            >
              <i className={`${featured ? "bx bxs-star" : "bx bx-star"} align-middle me-1`} />
              {featured ? "Take off the shelf" : "Put on the homepage"}
            </button>
          </form>
        )}

        <p className="font-size-12 mt-3 mb-0">
          <Link href="/super-admin/featured">See the whole shelf</Link>
        </p>
      </div>
    </div>
  );
}

/**
 * Archive and delete. Archive is the one to reach for: it takes the listing off the public site and
 * keeps its photos, enquiries, reviews and payment history.
 *
 * Delete removes all of that with it. A listing carrying a subscription or a payment can still be
 * deleted permanently, but only through the warning that names what it carries, and the API keeps
 * the subscription and payment records when it does (S0046). Without that acknowledgement the API
 * refuses the delete with a 409 and its counts, which is the state an out-of-date page would meet.
 */
function RemoveSection({ listing }: { listing: ListingDetail }) {
  /* The public pages travel with the form: after a delete there is nothing left to read them from.
     `deleteListingAction` falls back to reading them from the API when they are absent -- that is
     how the Listings table's own Delete button works -- but this page already has them, so it
     passes them and saves the extra call. */
  const hiddenPaths = (
    <>
      <input type="hidden" name="url" value={listing.url ?? ""} />
      <input type="hidden" name="citySlug" value={listing.citySlug} />
      <input type="hidden" name="localitySlug" value={listing.localitySlug} />
      <input type="hidden" name="categorySlug" value={listing.categorySlug ?? ""} />
    </>
  );

  return (
    <div className="row g-3">
      <div className="col-12">
        <div className="card border border-danger-subtle mb-0">
          <div className="card-body">
            <h4 className="card-title text-danger mb-3">Remove this listing</h4>

            <div className="row g-3">
              <div className="col-md-6">
                <div className="d-flex align-items-start gap-3">
                  {listing.status === "archived" ? (
                    <span className="badge bg-secondary-subtle text-secondary">Already archived</span>
                  ) : (
                    <form action={archiveListingAction.bind(null, listing.id)}>
                      {hiddenPaths}
                      <ConfirmButton
                        label="Archive"
                        title="Archive this listing?"
                        subject={listing.name}
                        confirmLabel="Archive listing"
                        tone="archive"
                        className="btn btn-sm btn-outline-secondary text-nowrap"
                      >
                        It comes off the public site. Its photos, enquiries, reviews and payments
                        stay, and it can be put back.
                      </ConfirmButton>
                    </form>
                  )}
                  <p className="text-muted font-size-13 mb-0">
                    Takes it off the public site and keeps everything attached to it. This is almost
                    always the one you want.
                  </p>
                </div>
              </div>

              <div className="col-md-6 border-start-md">
                <div className="d-flex align-items-start gap-3">
                  <form action={deleteListingAction.bind(null, listing.id)}>
                    {hiddenPaths}
                    {/* The acknowledgement travels in the form, so the API is asked for exactly
                        what this page showed and the person agreed to. A listing with nothing
                        financial attached never carries it. */}
                    {listing.hasFinancialHistory ? (
                      <>
                        <input type="hidden" name="acknowledgeFinancialHistory" value="true" />
                        <ConfirmButton
                          label="Delete Permanently"
                          title="Permanently delete this listing?"
                          subject={listing.name}
                          confirmLabel="Delete Permanently"
                          className="btn btn-sm btn-danger text-nowrap"
                        >
                          <strong>
                            This listing has a Verified subscription or payment history.
                          </strong>{" "}
                          Deleting it permanently removes the listing, its photos, enquiries and
                          reviews. Its subscription periods and payment records are kept, because
                          they are financial records and are not ours to erase. This action cannot
                          be undone.
                        </ConfirmButton>
                      </>
                    ) : (
                      <ConfirmButton
                        label="Delete Permanently"
                        title="Permanently delete this listing?"
                        subject={listing.name}
                        confirmLabel="Delete Permanently"
                        className="btn btn-sm btn-danger text-nowrap"
                      >
                        The listing goes, and so do its photos, enquiries and reviews. This action
                        cannot be undone.
                      </ConfirmButton>
                    )}
                  </form>
                  <p className="text-muted font-size-13 mb-0">
                    {listing.hasFinancialHistory
                      ? "Deletes the listing and its photos, enquiries and reviews. Its subscription and payment records are kept: a financial record must not disappear with a listing. Archive instead if you only want it off the site."
                      : "Deletes the listing and its photos, enquiries and reviews. This cannot be undone."}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * One labelled fact, as a table row: label left, value right, one line each.
 *
 * `block` is the same variant the admin review screen uses for a description — label on its own
 * line, value starting at the left margin. A full URL in a right-aligned 58% cell wraps into
 * ragged lines running away from the eye, which is the shape that was reported there and is true
 * of any long value.
 */
function Fact({ label, value, block = false }: { label: string; value: string; block?: boolean }) {
  if (block) {
    return (
      <tr>
        <td colSpan={2} className="px-0 py-3">
          <span className="d-block text-muted mb-1">{label}</span>
          <span className="d-block text-break">{value}</span>
        </td>
      </tr>
    );
  }

  return (
    <tr>
      <th scope="row" className="fw-normal text-muted ps-0" style={{ width: "42%" }}>
        {label}
      </th>
      <td className="text-end pe-0 text-break">{value}</td>
    </tr>
  );
}
