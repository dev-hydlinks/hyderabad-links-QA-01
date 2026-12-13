import type { Metadata } from "next";
import Link from "next/link";
import { PlanBanner } from "@/components/PlanBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { ButtonLink } from "@/components/ui/Button";
import { DeleteListingButton } from "@/components/account/DeleteListingButton";
import { startChangesAction, startNewListingAction } from "../actions";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  describePendingChanges,
  describeStatus,
  getSubscriptions,
  listMyListings,
} from "@/lib/owner-api";

export const metadata: Metadata = { title: "My listings" };

const MAX_LISTINGS = 5; // same limit the API enforces

type Props = { searchParams: Promise<{ submitted?: string; welcome?: string; error?: string; done?: string }> };

/* The four counters that used to sit across the top -- Live, In review, Drafts, Needs changes --
   are gone. Each card already carries its own status badge, so with five listings at most the
   counters were restating what was visible a few pixels below. */

export default async function MyListingsPage({ searchParams }: Props) {
  const { submitted, welcome, error, done } = await searchParams;

  /* Two requests, in parallel. The listings carry each one's plan; this adds the paid plan's price,
     which lives in the `plans` table, so the banner can say "₹399/year" without the figure being
     typed into a component. A failure here is not worth failing the page for: the banner simply
     names the plan without a price. */
  const [result, subscriptions] = await Promise.all([listMyListings(), getSubscriptions()]);
  const paidPlan = subscriptions.ok ? subscriptions.data.paidPlan : null;

  if (!result.ok) {
    return (
      <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8">
        <h1 className="text-3xl font-black tracking-tight text-brand-800">My listings</h1>
        <div className="mt-6">
          <EmptyState tone="error" mark="&#9888;" title="We could not load your listings">
            <p>{result.message}</p>
          </EmptyState>
        </div>
      </div>
    );
  }

  const listings = result.data;
  /* The limit counts businesses, not attempts. A new listing that has been started and never saved
     is in this list so its owner can get back to it (S0034), and the API leaves it out of the
     limit -- so counting it here would hide "Add a business" while the API would still allow one,
     which is the kind of disagreement nobody can debug from the outside. */
  const saved = listings.filter((listing) => !listing.isPlaceholder);
  const canAddMore = saved.length > 0 && saved.length < MAX_LISTINGS;

  return (
    <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
        <div>
          <p className="text-[11px] font-black tracking-[0.22em] text-muted">BUSINESS OWNER</p>
          <h1 className="mt-1 text-3xl font-black tracking-tight text-brand-800">My listings</h1>
        </div>
        {/* A form, not a link: pressing this creates the draft listing the editor opens, so that
            photos, opening times and questions have something to belong to from the start (S0034).
            Pressing it twice returns the same draft rather than making two. A link would also be
            prefetched on hover, which would create one by pointing at it. */}
        {canAddMore ? (
          <form action={startNewListingAction}>
            <button
              type="submit"
              className="cursor-pointer rounded-full bg-brand-700 px-6 py-2.5 text-sm font-black text-white hover:bg-brand-800"
            >
              Add a business
            </button>
          </form>
        ) : null}
      </div>

      {welcome ? (
        <div role="status" className="mt-6 rounded-2xl border border-brand-200 bg-brand-50 px-5 py-4">
          <p className="font-black text-brand-800">
            <span aria-hidden="true">&#10003;</span> Your account is ready.
          </p>
          <p className="mt-1 text-sm text-muted">
            We saved your business below as a draft. Open it, fill in the address and a description,
            and press Submit when you are ready for us to review it.
          </p>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mt-6 rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      {submitted ? (
        <p role="status" className="mt-6 rounded-2xl border border-brand-200 bg-brand-50 px-5 py-4 text-sm text-brand-800">
          Submitted for review. We will show your listing on the site once it is approved.
        </p>
      ) : null}

      {/* The API's own words, because it knows which of the two things happened: a listing with a
          payment history is archived rather than removed, and the owner is told so. */}
      {done && !error ? (
        <p role="status" className="mt-6 rounded-2xl border border-brand-200 bg-brand-50 px-5 py-4 text-sm text-brand-800">
          {done}
        </p>
      ) : null}

      {listings.length === 0 ? (
        <div className="mt-8">
          <EmptyState
            mark="&#8962;"
            title="You have not added a business yet"
            action={
              <form action={startNewListingAction}>
                <button
                  type="submit"
                  className="cursor-pointer rounded-full bg-brand-700 px-6 py-3 text-base font-black text-white hover:bg-brand-800"
                >
                  Add your business <span aria-hidden="true">&rarr;</span>
                </button>
              </form>
            }
          >
            <p>It takes a few minutes. Customers nearby will be able to call or WhatsApp you.</p>
          </EmptyState>
        </div>
      ) : (
        <>
          <ul className="mt-8 grid gap-5 lg:grid-cols-2">
            {listings.map((listing) => (
              <li
                key={listing.id}
                className="flex flex-col rounded-xl border border-line bg-white p-5 shadow-[0_8px_22px_#002a340b]"
              >
                <PlanBanner
                  planSlug={listing.planSlug}
                  planName={listing.planName}
                  verified={listing.verified}
                  pricePaise={paidPlan?.pricePaise}
                  periodMonths={paidPlan?.periodMonths}
                />

                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {/* The name is the way in. It was plain text, so the only route to a listing was
                        the button at the bottom of the card -- and a business name is the thing
                        anybody looks at first. */}
                    <h2 className="text-lg leading-snug font-black">
                      {/* A listing that has been started but not named has a blank name, which is
                          the truth rather than a stand-in. The card still needs something to show,
                          so it labels the state instead of inventing a name the owner would then
                          have to delete. */}
                      {(() => {
                        const label = listing.isPlaceholder ? (
                          <span className="text-muted italic">Unnamed listing</span>
                        ) : (
                          listing.name
                        );
                        const className = "text-ink hover:text-brand-700 hover:underline";

                        /* A live listing is edited on a copy of itself, and the copy is made by a
                           POST rather than reached by a link. That is not a style choice: a
                           `<Link>` is prefetched when the mouse passes over it, and the address
                           that makes the copy would then have made one for every card the owner
                           merely glanced at. A form submits only when it is pressed. */
                        if (listing.status === "active" && !listing.pendingChanges) {
                          return (
                            <form action={startChangesAction.bind(null, listing.id)} className="inline">
                              <button type="submit" className={`cursor-pointer text-left ${className}`}>
                                {label}
                              </button>
                            </form>
                          );
                        }

                        return (
                          <Link
                            href={`/account/listings/${
                              listing.pendingChanges ? listing.pendingChanges.listingId : listing.id
                            }/edit`}
                            className={className}
                          >
                            {label}
                          </Link>
                        );
                      })()}
                    </h2>
                    <p className="mt-1 text-xs font-black tracking-[0.1em] text-muted uppercase">
                      {listing.categoryName} &middot; {listing.localityName}
                    </p>
                  </div>
                  <StatusBadge status={listing.status} />
                </div>

                {/* Which plan this listing is on, said on the listing itself.

                    It was only ever said on the plans screen, which meant the answer to "is this
                    one the one I paid for?" lived somewhere other than the card the owner was
                    looking at. A plan is per listing, so an owner with one Verified business and
                    two free ones had no way to tell them apart here at all.

                    Not drawn on a placeholder: a listing nobody has saved has no plan worth
                    discussing, and offering to sell one for a row that may never be filled in is
                    a sales pitch in the wrong place. */}
                {!listing.isPlaceholder ? (
                  <p className="mt-3 flex flex-wrap items-center gap-2">
                    {listing.verified ? (
                      <span className="rounded-full bg-brand-700 px-3 py-1 text-[11px] font-black tracking-wide text-white uppercase">
                        <span aria-hidden="true">&#10003;</span> Verified listing
                      </span>
                    ) : (
                      <>
                        <span className="rounded-full bg-neutral-100 px-3 py-1 text-[11px] font-black tracking-wide text-neutral-700 uppercase">
                          Free listing
                        </span>
                        <Link
                          href={`/account/listings/${listing.id}/subscription`}
                          className="inline-flex min-h-6 items-center text-sm font-black text-brand-700 hover:underline"
                        >
                          Upgrade listing <span aria-hidden="true">&rarr;</span>
                        </Link>
                      </>
                    )}
                  </p>
                ) : null}

                <p className="mt-3 text-sm text-muted">{describeStatus(listing.status).help}</p>

                {/* A new listing nobody has saved yet. It is in this list so its owner can get
                    back to it, and labelled so it does not read as a business they have forgotten
                    about (S0034). */}
                {listing.isPlaceholder ? (
                  <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <span className="font-black">Not saved yet.</span> You started this and have not
                    saved it. It does not count towards your five listings.
                  </p>
                ) : null}

                {/* A published listing with an edit waiting looks exactly like one nobody has
                    touched, which is how an owner loses track of whether they sent it (S0034). The
                    link goes to the copy, which is where the work is. */}
                {listing.pendingChanges ? (
                  <div
                    className={`mt-3 rounded-lg border px-4 py-3 text-sm ${
                      listing.pendingChanges.status === "rejected"
                        ? "border-red-200 bg-red-50 text-red-900"
                        : listing.pendingChanges.status === "pending_review"
                          ? "border-amber-300 bg-amber-50 text-amber-900"
                          : "border-brand-200 bg-brand-50 text-brand-800"
                    }`}
                  >
                    <p>
                      <span className="font-black">
                        {describePendingChanges(listing.pendingChanges).label}
                      </span>{" "}
                      {describePendingChanges(listing.pendingChanges).help}
                    </p>
                    <Link
                      href={`/account/listings/${listing.pendingChanges.listingId}/edit`}
                      className="mt-2 inline-block text-xs font-black underline"
                    >
                      {listing.pendingChanges.status === "pending_review"
                        ? "See what you sent"
                        : "Carry on editing"}{" "}
                      <span aria-hidden="true">&rarr;</span>
                    </Link>
                  </div>
                ) : null}

                {listing.status === "rejected" && listing.reviewNote ? (
                  <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
                    <span className="font-black">What to change:</span> {listing.reviewNote}
                  </p>
                ) : null}

                {/* Amber, not red: the listing is still live and nothing has been taken down —
                    somebody has asked for a correction, which is a different thing from a
                    rejection and has to look like one. */}
                {listing.openAlerts > 0 ? (
                  <Link
                    href={`/account/listings/${listing.id}/alerts`}
                    className="mt-3 block rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:border-amber-500"
                  >
                    <span className="font-black">
                      {listing.openAlerts === 1
                        ? "We have asked you to change something"
                        : `We have asked you to change ${listing.openAlerts} things`}
                    </span>{" "}
                    &mdash; read {listing.openAlerts === 1 ? "it" : "them"}{" "}
                    <span aria-hidden="true">&rarr;</span>
                  </Link>
                ) : null}

                <div className="mt-auto flex flex-wrap items-center gap-3 border-t border-line pt-4">
                  {listing.status === "active" && !listing.pendingChanges ? (
                    /* Straight into the editor. This used to link to a screen that explained that
                       editing a live listing works on a copy and offered one button; the copy is
                       now taken on the way through, and the explanation is on the editor itself
                       where it is read while it is relevant. Idempotent, so a second press lands
                       on the same copy. */
                    <form action={startChangesAction.bind(null, listing.id)}>
                      <button
                        type="submit"
                        className="cursor-pointer rounded-full border border-brand-200 px-5 py-2 text-sm font-bold text-brand-700 hover:border-brand-700 hover:bg-brand-50"
                      >
                        Edit
                      </button>
                    </form>
                  ) : (
                    <Link
                      href={`/account/listings/${
                        listing.pendingChanges ? listing.pendingChanges.listingId : listing.id
                      }/edit`}
                      className="rounded-full border border-brand-200 px-5 py-2 text-sm font-bold text-brand-700 hover:border-brand-700 hover:bg-brand-50"
                    >
                      {listing.isPlaceholder
                        ? "Finish this listing"
                        : listing.status === "draft" || listing.status === "rejected"
                          ? "Finish and send for review"
                          : listing.pendingChanges
                            ? "Carry on editing"
                            : "Edit"}
                    </Link>
                  )}
                  {/* Opening hours and About & FAQs were separate links from here. They are
                      sections of the listing editor now, so the card has one way in. */}
                  {/* `url` as well as the status: a listing with no category has no public path,
                      which PublicUrl.ForListing reports as null rather than guessing one. */}
                  {listing.status === "active" && listing.url ? (
                    <Link href={listing.url} className="inline-flex min-h-6 items-center text-sm font-black text-brand-700 hover:underline">
                      View public page <span aria-hidden="true">&rarr;</span>
                    </Link>
                  ) : null}

                  {/* Pushed to the far end by its own `ms-auto`, so it reads as the way out rather
                      than another thing to do. A placeholder counts as a draft: nobody has seen it. */}
                  <DeleteListingButton
                    listingId={listing.id}
                    isDraft={listing.isPlaceholder || listing.status === "draft"}
                  />
                </div>

                {/* Whether *this* listing can be contacted through the site.

                    The enquiry channel is a Verified-plan feature: the API reads
                    `listing_entitlements.is_verified` and refuses a post to anything else, so an
                    unverified listing has no contact form on its public page and can never produce
                    a row in the inbox. The card says which it is, per listing, because the plan is
                    per listing -- an owner with one verified business and one free one would
                    otherwise have no way to tell which of their pages people can write from.

                    Shown only on a live listing. On a draft or a listing in review there is no
                    public page yet, so nobody could be contacting it through one either way, and a
                    lock there would be noise about the wrong problem. */}
                {listing.status === "active" && !listing.isPlaceholder ? (
                  listing.verified ? (
                    <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line pt-3 text-xs text-muted">
                      <span className="font-black text-green-800">
                        <span aria-hidden="true">&#10003;</span> Enquiries on
                      </span>
                      <span>The contact form is live on this page.</span>
                      <Link href="/account/enquiries" className="font-black text-brand-700 hover:underline">
                        Open inbox <span aria-hidden="true">&rarr;</span>
                      </Link>
                    </p>
                  ) : (
                    <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line pt-3 text-xs text-muted">
                      <span className="font-black text-neutral-600">
                        <span aria-hidden="true">&#128274;</span> Enquiries locked
                      </span>
                      <span>Verify this listing to put a contact form on its page.</span>
                      <Link href="/account/subscription" className="font-black text-brand-700 hover:underline">
                        Get Verified <span aria-hidden="true">&rarr;</span>
                      </Link>
                    </p>
                  )
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}

      {saved.length >= MAX_LISTINGS ? (
        <p className="mt-5 text-sm text-muted">You have reached the limit of {MAX_LISTINGS} listings.</p>
      ) : null}
    </div>
  );
}
