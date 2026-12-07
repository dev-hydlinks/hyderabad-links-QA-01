import Link from "next/link";
import type { Metadata } from "next";
import { PageTitle } from "@/components/minia/PageTitle";

export const metadata: Metadata = {
  title: "Listing not found",
  robots: { index: false, follow: false, nocache: true },
};

/**
 * What `/super-admin/listings/[id]` shows for an id that is not there.
 *
 * The site already has a 404 at `app/not-found.tsx`, and this screen exists because that one is
 * deliberately generic: it covers ten different `notFound()` calls, so it can only say "that screen
 * does not exist" and offer the two dashboards. Three things reach *this* `notFound()`, and all
 * three are ordinary rather than exceptional:
 *
 *   - an id that is not a positive integer, refused before any call is made;
 *   - an id the API answers 404 for, which is nearly always a mistyped number;
 *   - a listing somebody deleted while this tab was open, or in another tab — which is the one that
 *     matters, because after deleting a listing from its own page the obvious next action is the
 *     browser's back button, and that lands here.
 *
 * So it says which of those it probably is and sends you back to the table, which is where the
 * answer is. It renders inside `SuperAdminChrome` because `listings/layout.tsx` wraps the
 * not-found branch too, so the navigation stays put and a mistyped id does not look like being
 * signed out.
 */
export default function ListingNotFound() {
  return (
    <>
      <PageTitle
        title="Listing"
        breadcrumb={[{ label: "Listings", href: "/super-admin/listings" }, { label: "Not found" }]}
        action={
          <Link href="/super-admin/listings" className="btn btn-outline-secondary">
            <i className="mdi mdi-arrow-left me-1" /> Back to listings
          </Link>
        }
      />

      <div className="row">
        <div className="col-12">
          <div className="card mb-0">
            <div className="card-body">
              <h4 className="card-title mb-2">There is no listing at this address</h4>
              <p className="card-title-desc mb-3">
                Either the id is mistyped, or this listing has been deleted — including by you or
                another staff member a moment ago. Nothing has been changed by opening this page.
              </p>
              <Link href="/super-admin/listings" className="btn btn-sm btn-primary">
                Back to listings
              </Link>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
