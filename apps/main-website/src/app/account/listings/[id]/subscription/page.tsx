import { ListingNav } from "@/components/account/ListingNav";
import { startChangesAction } from "@/app/account/actions";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { UpgradeButton } from "@/components/account/UpgradeButton";
import { VerifiedFeatures } from "@/components/account/VerifiedFeatures";
import { EmptyState } from "@/components/ui/EmptyState";
import { rupees } from "@/lib/format";
import { getListingMedia, getListingSubscription, getMyListing } from "@/lib/owner-api";

export const metadata: Metadata = { title: "Plan and payment" };

type Props = {
  params: Promise<{ id: string }>;
  /**
   * `payment` is set when the payment provider has sent the owner back here, and it is **only ever
   * displayed**. The API verified the payment with the provider server to server before
   * redirecting, and the subscription state rendered on this page comes from the database -- so a
   * hand-typed `?payment=success` changes a sentence and nothing else.
   */
  searchParams: Promise<{ payment?: string }>;
};


function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
}

/**
 * This listing's plan, and how to buy or renew the paid one.
 *
 * Everything shown here comes from the API, which derives it from the subscription period against
 * the clock. This page decides nothing about expiry: a lapsed listing arrives as `free` with the
 * date it ended, so the wording can explain what happened without this side having to work it out.
 */
export default async function ListingSubscriptionPage({ params, searchParams }: Props) {
  const { id: rawId } = await params;
  const { payment } = await searchParams;

  /*
   * The words for each outcome the API can redirect with. A value this map does not know shows
   * nothing at all rather than a default -- an unrecognised status is most likely somebody typing
   * in the address bar, and inventing reassuring text for it would be the one thing this notice
   * must never do.
   *
   * "pending" is its own case and deliberately not optimistic: some methods settle later, and the
   * server-to-server webhook is what finishes them.
   */
  const paymentNotice =
    {
      success: "Payment received. Your Verified plan is active — the details below are up to date.",
      already_applied: "This payment was already applied. Nothing has been charged twice.",
      pending:
        "This payment has not been confirmed yet. Nothing more is needed from you: if it completes, this page will show the Verified plan. Do not pay again.",
      failed:
        "That payment did not go through, so nothing has been charged. You can try again whenever you like.",
      amount_mismatch:
        "That payment did not match the order, so no plan was added. Please contact us and we will sort it out.",
      unknown_order:
        "We could not match that payment to this listing. Please contact us before paying again.",
      unavailable: "Online payment is not switched on yet, so nothing was charged.",
    }[payment ?? ""] ?? null;
  if (!/^\d{1,15}$/.test(rawId)) notFound();
  const id = Number(rawId);

  /* Media comes along for the usage figures on the feature list below -- "3 / 5" rather than
     "up to 5", which is the difference between a price list and a dashboard. A failure here is not
     fatal: the list falls back to the allowance alone. */
  const [listingResult, subscriptionResult, mediaResult] = await Promise.all([
    getMyListing(id),
    getListingSubscription(id),
    getListingMedia(id),
  ]);

  if (!listingResult.ok || !subscriptionResult.ok) {
    const failed = !listingResult.ok ? listingResult : subscriptionResult;
    if (failed.ok === false && failed.status === 404) notFound();   // also what another owner's listing looks like
    return (
      <div className="mx-auto max-w-4xl px-5 py-10 sm:px-8">
        <EmptyState tone="error" mark="&#9888;" title="We could not load this listing&rsquo;s plan">
          <p>{failed.ok === false ? failed.message : ""}</p>
        </EmptyState>
      </div>
    );
  }

  const listing = listingResult.data;
  const plan = subscriptionResult.data;
  const paidPlan = plan.paidPlan;
  const media = mediaResult.ok ? mediaResult.data.allowance : null;

  /* `x / limit` when the usage is known, the allowance alone when it is not. The limits come from
     the API either way, so nothing here can promise a number the database would refuse to grant. */
  const usage = (used: number | undefined, limit: number) =>
    used === undefined ? `up to ${limit}` : `${used} / ${limit}`;

  // Lapsed: nothing is in force, but this listing did buy the paid plan at some point. The date is
  // what makes that readable rather than a silent downgrade.
  const lapsed = !plan.verified && plan.subscribedPlanSlug !== "free";
  const publishable = listing.status === "active" || listing.status === "pending_review" || listing.status === "suspended";

  return (
    <div className="mx-auto max-w-4xl px-5 py-10 sm:px-8">
      <p className="text-[11px] font-black tracking-[0.22em] text-muted uppercase">Listing</p>
      <h1 className="mt-1 text-2xl font-black tracking-tight text-brand-800 sm:text-3xl">Plan and payment</h1>
      <p className="mt-1 font-bold text-muted">{listing.name}</p>

      {/* A live listing with no staged copy is edited by taking one, which is a POST: see
          ListingNav's note on why this row must not be a prefetchable link. */}
      <ListingNav
        listingId={id}
        current="subscription"
        verified={listing.verified}
        editAction={
          listing.status === "active" && !listing.pendingChanges
            ? startChangesAction.bind(null, id)
            : undefined
        }
        editHref={
          listing.pendingChanges ? `/account/listings/${listing.pendingChanges.listingId}/edit` : undefined
        }
      />

      {/* ------------------------------------------------------------ what is in force now */}
      <section className="mt-8 rounded-2xl border border-line bg-white px-6 py-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-black tracking-[0.18em] text-muted uppercase">Current plan</p>
            <p className="mt-1 text-xl font-black text-brand-800">{plan.planName}</p>
          </div>
          {plan.verified ? (
            <span className="rounded-full bg-brand-700 px-4 py-1.5 text-xs font-black tracking-wide text-white uppercase">
              Verified
            </span>
          ) : null}
        </div>

        {plan.verified && plan.paidUntil ? (
          <p className="mt-3 text-sm text-muted">
            Verified until {formatDate(plan.paidUntil)}. Renewing before then adds a full period to
            what is left, so nothing is lost by renewing early.
          </p>
        ) : lapsed ? (
          <p className="mt-3 text-sm text-muted">
            This listing&rsquo;s Verified plan has ended, so it is on the Free plan now. The photos,
            videos and links already saved are all still here &mdash; they are simply not shown on
            the public page until the plan is renewed.
          </p>
        ) : (
          <p className="mt-3 text-sm text-muted">
            The Free plan keeps this listing on the directory with its name, category, area and phone
            number.
          </p>
        )}
      </section>

      {/* ------------------------------------------------------------ what the paid plan buys */}
      {paidPlan ? (
        <section className="mt-6 rounded-2xl border border-brand-200 bg-brand-50 px-6 py-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-black text-brand-800">{paidPlan.name} plan</h2>
            <p className="text-lg font-black text-brand-800">
              {rupees(paidPlan.pricePaise)}
              <span className="text-sm font-bold text-muted">
                {paidPlan.periodMonths === 12 ? " a year" : ` for ${paidPlan.periodMonths} months`}
              </span>
            </p>
          </div>

          {/* One list, both states: a free listing sees padlocks and an Unlock on every row, a
              paid one sees what it is using. This is the screen that answers "what am I paying
              for", so it is the full set rather than a summary -- including the two that are built
              but not finished, which say so rather than being left out. */}
          <div className="mt-4">
            <VerifiedFeatures
              listingId={id}
              verified={plan.verified}
              priceLabel={rupees(paidPlan.pricePaise)}
              paymentsLive={plan.paymentsAvailable && publishable}
              features={[
                {
                  title: "Verified badge",
                  benefit: "Shown on your listing and on every card it appears in.",
                  usage: "Active",
                },
                {
                  title: "Banner images",
                  benefit: `Up to ${paidPlan.photoLimit} pictures of the place, the work or the products.`,
                  usage: usage(media?.photosUsed, paidPlan.photoLimit),
                  href: `/account/listings/${id}/edit`,
                },
                {
                  title: "Video",
                  benefit: `${paidPlan.videoLimit === 1 ? "A short clip" : `Up to ${paidPlan.videoLimit} short clips`} on your listing page.`,
                  usage: usage(media?.videosUsed, paidPlan.videoLimit),
                  href: `/account/listings/${id}/edit`,
                },
                /* Every row that is part of the listing itself points at the editor.
                   Three pointed at `/photos` and one at `/links`, which are `redirect()` stubs
                   left from when each section was its own screen: following one cost the owner a
                   second navigation to arrive where the first already could have taken them.
                   Promote and Ads below keep their own addresses, because those screens are real
                   pages -- they just have nothing finished behind them yet, which is what
                   `comingSoon` says. */
                {
                  title: "Business logo",
                  benefit: "Your shop or brand mark beside the business name, everywhere you appear.",
                  usage: usage(media?.logosUsed, paidPlan.logoLimit ?? 1),
                  href: `/account/listings/${id}/edit`,
                },
                {
                  title: "Awards and certifications",
                  benefit: `Up to ${paidPlan.awardLimit ?? 0} certificates or awards, each with its own heading, in a section of their own.`,
                  usage: usage(media?.awardsUsed, paidPlan.awardLimit ?? 0),
                  href: `/account/listings/${id}/edit`,
                },
                {
                  title: "Business managed by",
                  benefit: "Tell customers who to ask for when they call or visit.",
                  usage: "Enabled",
                  href: `/account/listings/${id}/edit`,
                },
                {
                  title: "Languages spoken",
                  benefit: `Up to ${paidPlan.languageLimit ?? 0} languages, so somebody can see you speak theirs before they ring.`,
                  usage: `up to ${paidPlan.languageLimit ?? 0}`,
                  href: `/account/listings/${id}/edit`,
                },
                {
                  title: "Questions and answers",
                  benefit: `Up to ${paidPlan.faqLimit ?? 0} of the questions you are asked every day, answered on your page.`,
                  usage: `up to ${paidPlan.faqLimit ?? 0}`,
                  href: `/account/listings/${id}/edit`,
                },
                {
                  title: "Your own headings",
                  benefit: `Up to ${paidPlan.contentSectionLimit ?? 0} sections in your own words, with your own headings.`,
                  usage: `up to ${paidPlan.contentSectionLimit ?? 0}`,
                  href: `/account/listings/${id}/edit`,
                },
                {
                  title: "Enquiries",
                  benefit: "A contact form on your page, so a missed call is not a lost customer.",
                  usage: "Enabled",
                  href: "/account/enquiries",
                },
                {
                  title: "Make your own field",
                  benefit:
                    "Name each link yourself — “Our menu”, “Book a table” — instead of Link 1, Link 2. Links themselves are unlimited on every plan.",
                  usage: "Enabled",
                  href: `/account/listings/${id}/edit`,
                },
                /* Both point at Services now (S0044), where they are described once and can
                   actually be asked about. `comingSoon` stays true: asking is open, the service
                   itself is not a product with a price, and the row should not imply otherwise. */
                {
                  title: "Promote",
                  benefit: "Ask to be considered for the homepage and the shelves staff curate.",
                  usage: null,
                  href: "/account/services",
                  comingSoon: true,
                },
                {
                  title: "Ads",
                  benefit: "Ask about paid placements on search results and category pages.",
                  usage: null,
                  href: "/account/services",
                  comingSoon: true,
                },
              ]}
            />
          </div>

          {/*
            What the provider said, as a sentence. The badge, the allowances and the "paid until"
            date on this page are all read from the database above, so this notice adds information
            for the owner and authority for nothing.
          */}
          {paymentNotice ? (
            <p
              role="status"
              className={
                payment === "success" || payment === "already_applied"
                  ? "mt-5 rounded-xl bg-brand-50 px-5 py-4 text-sm font-bold text-brand-800"
                  : "mt-5 rounded-xl bg-amber-50 px-5 py-4 text-sm font-bold text-amber-900"
              }
            >
              {paymentNotice}
            </p>
          ) : null}

          <div className="mt-5">
            {!publishable ? (
              // Taking the money before there is a public page to put a badge on would leave the
              // owner wondering where it went.
              <p className="text-sm font-bold text-muted">
                Submit this listing for review first. Once it is published you can add the Verified
                plan from here.
              </p>
            ) : !plan.paymentsAvailable ? (
              /* No provider configured. The plan and its price are still shown, because they are
                 real, but there is no button: sending someone into a checkout that cannot complete
                 is worse than telling them it is not ready. */
              <p className="text-sm font-bold text-muted">
                Online payment is not switched on yet. Nothing can be charged from this page today.
              </p>
            ) : (
              <UpgradeButton
                listingId={id}
                priceLabel={rupees(paidPlan.pricePaise)}
                renewal={plan.verified || lapsed}
              />
            )}
          </div>

          <p className="mt-4 text-xs text-muted">
            Payment is taken by Cashfree. Card and UPI details are entered on their checkout and
            never reach HYDERABAD LINKS.
          </p>
        </section>
      ) : (
        <p className="mt-6 text-sm text-muted">There is no paid plan on sale at the moment.</p>
      )}
    </div>
  );
}
