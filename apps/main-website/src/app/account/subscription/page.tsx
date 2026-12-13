import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/ui/EmptyState";
import { rupees } from "@/lib/format";
import { getSubscriptions } from "@/lib/owner-api";
import { formatDate, formatDateTime } from "@hl/dates";

export const metadata: Metadata = { title: "Plans and payment" };


/**
 * Every listing's plan in one place, with the paid plan explained once.
 *
 * This is the sidebar item that was deliberately left out while `subscriptions` did not exist, on
 * the rule that every item in the dashboard must reach a working page. The table exists now, and so
 * does a way to buy the plan, so it is here.
 *
 * The plan state for each listing is whatever the API reports — derived from the subscription period
 * against the clock — so a lapsed listing arrives as Free with the date it ended, and this page does
 * not work out expiry for itself.
 *
 * <b>Panes, not a list.</b> The listings were a divided list of one-line rows, which is the right
 * shape for a directory and the wrong one here: each listing has a plan, a state, a date and a
 * thing to do about it, and four facts squeezed onto one line read as a table with no headings.
 * One card per listing gives each of them room, and the cards sit in a grid so three listings are
 * still three things on one screen.
 *
 * <b>And the payments.</b> An owner could buy the plan and then find nowhere in the dashboard that
 * said they had — the only record was the e-mail from the gateway. "Recent transactions" is that
 * record: every attempt, not only the ones that worked, because the one somebody comes looking for
 * is usually the one that failed.
 */
export default async function SubscriptionsPage() {
  const result = await getSubscriptions();
  if (!result.ok) {
    return (
      <>
        <EmptyState tone="error" mark="&#9888;" title="We could not load your plans">
          <p>{result.message}</p>
        </EmptyState>
      </>
    );
  }

  const { items, paidPlan, paymentsAvailable } = result.data;
  /* Defaulted rather than destructured bare: this field arrived with S0049's release, and a
     browser holding a page from the deployment before it would otherwise map over undefined. */
  const recentPayments = result.data.recentPayments ?? [];
  const verifiedCount = items.filter((item) => item.verified).length;

  return (
    <>
      <h1 className="text-2xl font-black text-ink">Plans and payment</h1>
      <p className="mt-1 text-muted">
        Each listing has its own plan, so you can verify one business without paying for all of them.
      </p>

      {paidPlan ? (
        <section className="mt-7 rounded-2xl border border-brand-200 bg-brand-50 px-6 py-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-black text-brand-800">{paidPlan.name} plan</h2>
            <p className="text-lg font-black text-brand-800">
              {rupees(paidPlan.pricePaise)}
              <span className="text-sm font-bold text-muted">
                {paidPlan.periodMonths === 12 ? " a year, per listing" : ` for ${paidPlan.periodMonths} months, per listing`}
              </span>
            </p>
          </div>
          {/* The same things the per-listing Plan and payment screen lists, in the same order.
              They had drifted once already: this screen offered four and left out Promote and Ads
              entirely, so an owner who reached it from the dashboard nav saw a smaller plan than
              the one the listing's own screen was selling for the same ₹399. The two not finished
              yet say so rather than being quietly dropped. */}
          <ul className="mt-4 grid gap-2 text-sm font-medium text-ink sm:grid-cols-2">
            <li>The Verified badge on the public page</li>
            <li>Up to {paidPlan.photoLimit} banner images and a logo</li>
            <li>Up to {paidPlan.videoLimit} videos</li>
            <li>Up to {paidPlan.awardLimit ?? 0} awards or certifications, each with its own heading</li>
            <li>Tell customers who to ask for</li>
            <li>Up to {paidPlan.languageLimit ?? 0} languages spoken</li>
            <li>Up to {paidPlan.faqLimit ?? 0} questions and answers</li>
            <li>Up to {paidPlan.contentSectionLimit ?? 0} sections with your own headings</li>
            <li>A contact form, so enquiries reach your dashboard</li>
            <li>Your own names for your links, instead of Link 1, Link 2</li>
            <li>
              Promote <span className="text-muted">&middot; coming soon</span>
            </li>
            <li>
              Ads <span className="text-muted">&middot; coming soon</span>
            </li>
          </ul>
          {!paymentsAvailable ? (
            <p className="mt-4 text-sm font-bold text-muted">
              Online payment is not switched on yet, so nothing can be charged today.
            </p>
          ) : null}
        </section>
      ) : null}

      {items.length === 0 ? (
        <div className="mt-7">
          <EmptyState mark="&#128269;" title="No listings yet">
            <p>
              A plan belongs to a listing, so there is nothing to show until you have one.{" "}
              <Link href="/account/listings/new" className="font-bold text-brand-700 hover:underline">
                Create your first listing
              </Link>
              .
            </p>
          </EmptyState>
        </div>
      ) : (
        <>
          <p className="mt-8 text-sm font-bold text-muted">
            {verifiedCount} of {items.length} {items.length === 1 ? "listing" : "listings"} verified
          </p>

          <ul className="mt-3 grid gap-4 sm:grid-cols-2">
            {items.map((item) => (
              <li
                key={item.listingId}
                className="flex flex-col rounded-2xl border border-line bg-white p-5 shadow-[0_8px_22px_#002a340b]"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <p className="min-w-0 font-black text-ink">{item.listingName}</p>
                  {item.verified ? (
                    <span className="rounded-full bg-brand-700 px-3 py-1 text-[11px] font-black tracking-wide text-white uppercase">
                      Verified
                    </span>
                  ) : (
                    <span className="rounded-full bg-neutral-100 px-3 py-1 text-[11px] font-black tracking-wide text-neutral-700 uppercase">
                      Free
                    </span>
                  )}
                </div>

                <p className="mt-2 text-sm text-muted">
                  <span className="font-bold text-ink">{item.planName} plan</span>
                  {item.verified && item.paidUntil
                    ? ` · until ${formatDate(item.paidUntil)}`
                    : !item.verified && item.subscribedPlanSlug !== "free" && item.paidUntil
                      ? ` · Verified ended ${formatDate(item.paidUntil)}`
                      : ""}
                </p>

                <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-line pt-4">
                  <Link
                    href={`/account/listings/${item.listingId}/subscription`}
                    className="inline-flex min-h-6 items-center text-sm font-black text-brand-700 hover:underline"
                  >
                    {item.verified ? "Manage plan" : "Upgrade listing"}{" "}
                    <span aria-hidden="true">&rarr;</span>
                  </Link>
                  <Link
                    href={`/account/listings/${item.listingId}/edit`}
                    className="inline-flex min-h-6 items-center text-sm font-bold text-muted hover:underline"
                  >
                    Edit listing
                  </Link>
                </div>
              </li>
            ))}
          </ul>

          {/* ------------------------------------------------------------- recent transactions */}
          <section className="mt-10">
            <h2 className="text-lg font-black text-brand-800">Recent transactions</h2>
            {recentPayments.length === 0 ? (
              <p className="mt-2 text-sm text-muted">
                Nothing yet. Payments for the Verified plan will be listed here, including any that
                did not go through.
              </p>
            ) : (
              <>
                <p className="mt-1 text-sm text-muted">
                  Every payment across your listings, newest first. Quote the reference if you need
                  to ask us about one.
                </p>
                <ul className="mt-3 divide-y divide-line rounded-2xl border border-line bg-white">
                  {recentPayments.map((payment) => (
                    <li
                      key={payment.id}
                      className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 py-4"
                    >
                      <div className="min-w-0">
                        <p className="font-black text-ink">{payment.listingName}</p>
                        <p className="mt-0.5 text-sm text-muted">
                          {/* `paidAt` for one that went through, `createdAt` for one that did not:
                              an attempt that never completed has no paid_at, and showing a blank
                              there is how somebody concludes the record is broken. */}
                          {formatDateTime(payment.paidAt ?? payment.createdAt)}
                          {payment.providerPaymentId ? (
                            <>
                              {" · "}
                              <span className="break-all">{payment.providerPaymentId}</span>
                            </>
                          ) : null}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-black text-ink">{rupees(payment.amountPaise)}</span>
                        <PaymentStatus status={payment.status} />
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </>
      )}
    </>
  );
}

/**
 * One payment's state, in the owner's words rather than the gateway's.
 *
 * `created` and `pending` are the same thing to somebody reading this — a payment that was started
 * and has not finished — so they are shown as one. They are kept apart in the database because the
 * webhook and the return URL distinguish them, which is a fact about the gateway and not about the
 * owner's money.
 */
function PaymentStatus({ status }: { status: string }) {
  const { label, className } =
    status === "paid"
      ? { label: "Paid", className: "bg-green-100 text-green-900" }
      : status === "failed"
        ? { label: "Failed", className: "bg-red-100 text-red-900" }
        : status === "refunded"
          ? { label: "Refunded", className: "bg-amber-100 text-amber-900" }
          : { label: "Not completed", className: "bg-neutral-100 text-neutral-700" };

  return (
    <span className={`rounded-full px-3 py-1 text-[11px] font-black tracking-wide uppercase ${className}`}>
      {label}
    </span>
  );
}
