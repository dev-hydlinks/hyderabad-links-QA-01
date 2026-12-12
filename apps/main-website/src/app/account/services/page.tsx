import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/ui/EmptyState";
import { getServices, listMyListings } from "@/lib/owner-api";
import { RequestServiceForm, WithdrawButton } from "./ServiceForms";

export const metadata: Metadata = { title: "Services" };

/**
 * Services: the things we can do for a business beyond its listing.
 *
 * ## Why this page exists
 *
 * Advertising and Promote used to be two rows in the navigation of every single listing, which put
 * them where an owner was editing their phone number and made the dashboard look as though each
 * listing had its own advertising account. They are services we sell, not sections of a listing, so
 * they are here with the three that were not offered anywhere at all: a website, a video shoot and
 * video editing.
 *
 * ## What it does not do
 *
 * It does not take money and it does not book anything. None of these five is a finished product
 * with a price and a checkout -- there is no ad inventory, no video rota and no builder behind a
 * button -- and a form that pretended otherwise would be the one real failure available here. What
 * each panel offers is the ability to *ask*, and what the list below it shows is what we said.
 *
 * Every word describing a service comes from the API (`OwnerServices.Catalogue`), including whether
 * it is open to ask about, so this page cannot advertise something the backend would refuse.
 */

const STATUS_WORDS: Record<string, { label: string; tone: string }> = {
  new: { label: "Waiting for us", tone: "bg-amber-50 text-amber-900" },
  in_review: { label: "We are looking at it", tone: "bg-amber-50 text-amber-900" },
  accepted: { label: "We can help", tone: "bg-green-50 text-green-900" },
  declined: { label: "Not this time", tone: "bg-red-50 text-red-900" },
  withdrawn: { label: "You withdrew this", tone: "bg-brand-50 text-muted" },
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export default async function ServicesPage() {
  const [result, listingsResult] = await Promise.all([getServices(), listMyListings()]);

  if (!result.ok) {
    return (
      <EmptyState tone="error" mark="&#9888;" title="We could not load the services">
        <p>{result.message}</p>
      </EmptyState>
    );
  }

  const { services, requests } = result.data;

  /* The dropdown needs a name and whether the plan covers it. A failed read is not fatal: the
     Verified-only panels then say to upgrade, which is true, and the three open services still
     accept a request about no particular listing. */
  const listings = (listingsResult.ok ? listingsResult.data : [])
    .filter((listing) => !listing.isPlaceholder)
    .map((listing) => ({ id: listing.id, name: listing.name, verified: listing.verified }));

  const open = requests.filter((request) => request.status === "new" || request.status === "in_review");

  return (
    <>
      <h1 className="text-2xl font-black text-ink">Services</h1>
      <p className="mt-1 text-muted">
        Things we can do for your business beyond its listing. Each one starts with you telling us
        what you need — nothing here charges you and nothing is booked until we have spoken.
      </p>

      {open.length > 0 ? (
        <p className="mt-4 rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-800">
          You have {open.length} {open.length === 1 ? "request" : "requests"} with us. The status is
          below.
        </p>
      ) : null}

      <div className="mt-6 space-y-4">
        {services.map((service) => (
          <section key={service.key} className="rounded-2xl border border-line bg-white p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-black text-ink">{service.name}</h2>
              {service.verifiedOnly ? (
                <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-900">
                  Verified plan
                </span>
              ) : (
                <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-800">
                  Any plan
                </span>
              )}
            </div>
            <p className="mt-1 text-sm font-bold text-muted">{service.summary}</p>
            <p className="mt-2 text-sm text-ink">{service.detail}</p>

            {service.openToRequests ? (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-bold text-brand-700">
                  Ask about this
                </summary>
                <RequestServiceForm service={service} listings={listings} />
              </details>
            ) : (
              /* A service that is described but not open. No form at all, rather than a form that
                 records something nobody is going to answer. */
              <p className="mt-3 rounded-lg bg-brand-50 px-3 py-2 text-sm text-muted">
                Not open yet. This is here so you know it is coming.
              </p>
            )}
          </section>
        ))}
      </div>

      <h2 className="mt-10 text-xl font-black text-ink">What you have asked us</h2>
      {requests.length === 0 ? (
        <p className="mt-2 text-sm text-muted">
          Nothing yet. Anything you ask about above will appear here with its status.
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {requests.map((request) => {
            const words = STATUS_WORDS[request.status] ?? {
              label: request.status,
              tone: "bg-brand-50 text-muted",
            };
            return (
              <li key={request.id} className="rounded-2xl border border-line bg-white p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-bold text-ink">
                    {request.serviceName}
                    {request.listingName ? (
                      <span className="font-normal text-muted"> · {request.listingName}</span>
                    ) : null}
                  </p>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${words.tone}`}>
                    {words.label}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted">
                  Asked {formatDate(request.createdAt)}
                  {request.updatedAt !== request.createdAt
                    ? ` · updated ${formatDate(request.updatedAt)}`
                    : ""}
                </p>
                {request.note ? (
                  <p className="mt-2 text-sm text-muted">
                    <span className="font-bold">You said:</span> {request.note}
                  </p>
                ) : null}
                {request.adminNote ? (
                  <p className="mt-2 rounded-lg bg-brand-50 px-3 py-2 text-sm text-ink">
                    <span className="font-bold">We said:</span> {request.adminNote}
                  </p>
                ) : null}
                {request.status === "new" || request.status === "in_review" ? (
                  <p className="mt-2">
                    <WithdrawButton request={request} />
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-8 text-sm text-muted">
        Looking for the plan itself?{" "}
        <Link href="/account/subscription" className="font-bold text-brand-700 hover:underline">
          Plans and payment
        </Link>{" "}
        is where a listing is verified.
      </p>
    </>
  );
}
