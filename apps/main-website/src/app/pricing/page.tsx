import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/PageHero";
import { ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { getPageMeta, getPublicPlans, withPageMeta } from "@/lib/api";
import { BRAND_NAME } from "@/lib/brand";
import { absoluteUrl, rupees } from "@/lib/format";

export const revalidate = 3600;

export async function generateMetadata(): Promise<Metadata> {
  const applied = withPageMeta(
    {
      title: "Pricing",
      description: `List your business on ${BRAND_NAME} free, or take the Verified plan for a badge, photos, videos and links.`,
    },
    await getPageMeta("static", "pricing"),
  );

  return { ...applied, alternates: { canonical: absoluteUrl("/pricing") } };
}

/** What each plan gets, in the order a business owner cares about it. */
function features(plan: {
  grantsVerifiedBadge: boolean;
  photoLimit: number;
  videoLimit: number;
  logoLimit: number;
  canNameLinks?: boolean;
  faqLimit: number;
  contentSectionLimit: number;
  awardLimit?: number;
  languageLimit?: number;
}): { text: string; included: boolean }[] {
  /* `?? 0` reads an older API as "not sent", which renders the row as not included rather than
     crashing or claiming an allowance. The same reading `canNameLinks` gets below. */
  const awardLimit = plan.awardLimit ?? 0;
  const languageLimit = plan.languageLimit ?? 0;
  return [
    { text: "Your business found by name, category and area", included: true },
    { text: "Customers call or WhatsApp you directly", included: true },
    { text: "Opening hours and Open now", included: true },
    /* Verified only. The contact form is the *recorded* channel, which is what the plan buys;
       call and WhatsApp above reach the owner on every plan, which is why those two rows are
       separate from this one and still read `true`. This row said `included: true` for both plans
       until S0041 -- left over from before enquiries followed verification, so the page people buy
       from was advertising a paid feature as free. */
    { text: "A contact form, with enquiries in your dashboard", included: plan.grantsVerifiedBadge },
    { text: "Verified badge on your page", included: plan.grantsVerifiedBadge },
    {
      text: plan.logoLimit > 0 ? "A logo" : "No logo",
      included: plan.logoLimit > 0,
    },
    {
      text: plan.photoLimit > 0 ? `Up to ${plan.photoLimit} banner images` : "No banner images",
      included: plan.photoLimit > 0,
    },
    {
      text: plan.videoLimit > 0 ? `Up to ${plan.videoLimit} videos` : "No videos",
      included: plan.videoLimit > 0,
    },
    // Unlimited on both plans since S0029, so it is listed as included either way; what the
    // paid plan adds is naming them.
    { text: "Unlimited website and social links", included: true },
    {
      // `?? grantsVerifiedBadge` so this page is correct against an API from before S0029, which
      // does not send canNameLinks and decided the same thing from the badge.
      text: (plan.canNameLinks ?? plan.grantsVerifiedBadge)
        ? "Name your own link fields"
        : "Links named Link 1, Link 2, …",
      included: plan.canNameLinks ?? plan.grantsVerifiedBadge,
    },
    {
      text: plan.faqLimit > 0 ? `Up to ${plan.faqLimit} questions and answers` : "No questions and answers",
      included: plan.faqLimit > 0,
    },
    {
      text:
        plan.contentSectionLimit > 0
          ? `Up to ${plan.contentSectionLimit} sections with your own headings`
          : "No sections of your own",
      included: plan.contentSectionLimit > 0,
    },
    {
      text:
        awardLimit > 0
          ? `Up to ${awardLimit} awards or certifications, each with its own heading`
          : "No awards or certifications",
      included: awardLimit > 0,
    },
    {
      text:
        languageLimit > 0 ? `Up to ${languageLimit} languages spoken` : "No languages spoken",
      included: languageLimit > 0,
    },
    {
      text: plan.grantsVerifiedBadge ? "Tell customers who to ask for" : "No contact person",
      included: plan.grantsVerifiedBadge,
    },
  ];
}

/**
 * What a listing costs.
 *
 * Every number on this page is read from the `plans` table. Nothing here writes 399 into the
 * markup, so the day the price changes this page changes with it — and it cannot quietly disagree
 * with what the checkout actually charges.
 *
 * The free plan is shown as a real option rather than a lead-in, because it is one: most listings
 * will never pay, and a directory that only lists paying businesses is a worse directory.
 */
export default async function PricingPage() {
  const plans = await getPublicPlans();

  return (
    <>
      <PageHero
        crumbs={[{ label: "Home", href: "/" }, { label: "Membership" }]}
        title="Membership and pricing"
        subtitle="Being listed is free. The Verified plan adds everything that helps somebody choose you over the shop next door."
      />

      <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8">
      {plans.length === 0 ? (
        <div>
          <EmptyState tone="error" mark="&#9888;" title="We could not load our plans">
            <p>Please try again in a moment.</p>
          </EmptyState>
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          {plans.map((plan) => {
            const paid = plan.pricePaise > 0;
            return (
              <section
                key={plan.slug}
                className={`rounded-2xl border p-6 shadow-[0_8px_28px_#002a3412] sm:p-8 ${
                  paid ? "border-amber-300 bg-gradient-to-b from-amber-50/60 to-white" : "border-line bg-white"
                }`}
              >
                {paid ? (
                  <p className="mb-2 inline-block rounded-full bg-amber-100 px-3 py-1 text-[11px] font-black tracking-wider text-amber-900">
                    MOST USEFUL
                  </p>
                ) : null}

                <h2 className="text-xl font-black text-brand-800">{plan.name} Listing</h2>
                <p className="mt-2">
                  <span className="text-4xl font-black text-ink">{rupees(plan.pricePaise)}</span>
                  <span className="ml-1 text-sm font-bold text-muted">{paid ? "a year" : "forever"}</span>
                </p>

                <ul className="mt-6 grid gap-2.5">
                  {features(plan).map((feature) => (
                    <li key={feature.text} className="flex items-start gap-2.5 text-[15px]">
                      <span
                        aria-hidden="true"
                        className={`mt-0.5 shrink-0 font-black ${feature.included ? "text-green-700" : "text-neutral-300"}`}
                      >
                        {feature.included ? "✓" : "—"}
                      </span>
                      <span className={feature.included ? "text-ink" : "text-muted"}>{feature.text}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-7">
                  <ButtonLink tone={paid ? "cta" : "ghost"} href="/account/listings/new">
                    {paid ? "Add your business" : "Start free"}
                  </ButtonLink>
                </div>
              </section>
            );
          })}
        </div>
      )}

      <section className="mt-12 rounded-2xl border border-line bg-brand-50/50 p-6 sm:p-8">
        <h2 className="text-lg font-black text-brand-800">Questions</h2>
        <dl className="mt-4 grid gap-5 sm:grid-cols-2">
          <div>
            <dt className="font-black text-ink">Is there a contract?</dt>
            <dd className="mt-1 text-sm leading-relaxed text-muted">
              No. The Verified plan runs for a year. If you do not renew, your listing stays on the
              site as a free listing.
            </dd>
          </div>
          <div>
            <dt className="font-black text-ink">What happens to my photos if I stop paying?</dt>
            <dd className="mt-1 text-sm leading-relaxed text-muted">
              They are kept, not deleted. They stop being shown, and they come back the moment you
              renew.
            </dd>
          </div>
          <div>
            <dt className="font-black text-ink">Can I pay for one business and not another?</dt>
            <dd className="mt-1 text-sm leading-relaxed text-muted">
              Yes. Each listing has its own plan, so you can pay for the ones that need it.
            </dd>
          </div>
          <div>
            <dt className="font-black text-ink">How do I pay?</dt>
            <dd className="mt-1 text-sm leading-relaxed text-muted">
              Pay with UPI, a card or netbanking through Cashfree. Your payment details are
              entered on Cashfree's own checkout and never reach {BRAND_NAME}.
            </dd>
          </div>
        </dl>
      </section>

      <p className="mt-8 text-center text-sm text-muted">
        Still deciding?{" "}
        <Link href="/about" className="font-bold text-brand-700 hover:underline">
          Read about {BRAND_NAME}
        </Link>
        .
      </p>
      </main>
    </>
  );
}
