import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/AccessDenied";
import { ConfirmButton } from "@/components/ConfirmButton";
import { ListingStaffNav } from "@/components/ListingStaffNav";
import { PageTitle } from "@/components/minia/PageTitle";
import {
  PERMISSION_LISTINGS_EDIT,
  getListing,
  getListingAttributes,
  getProfile,
} from "@/lib/super-admin-api";
import { addAttributeAction, deleteAttributeAction } from "../facilities-actions";

export const metadata: Metadata = { title: "What it offers" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; error?: string }> };

/**
 * Staff editing what a business offers, the languages it speaks and what it has on site.
 *
 * One screen for all three, because they are one table with a kind (S0024). The original had three
 * of everything.
 *
 * **The plan allowance is shown and enforced.** Languages spoken are part of the Verified plan
 * (S0041), so a Free listing's language allowance is 0 and the API refuses the row. The temptation
 * is to let staff past it — they are trusted — but `dbo.listing_visible_attributes` applies the
 * allowance when the public page is read (D10), so the only thing a bypass buys is a staff member
 * who believes they have published something nobody can see. The screen therefore says what the
 * plan allows rather than offering a form that would be refused.
 *
 * Rows beyond the allowance are **marked hidden, never removed** (D10): if the business renews,
 * they come back exactly as they were.
 */
export default async function StaffOffersPage({ params, searchParams }: Props) {
  const { id: rawId } = await params;
  const { done, error } = await searchParams;
  if (!/^\d{1,15}$/.test(rawId)) notFound();
  const id = Number(rawId);

  const [listing, attributes, me] = await Promise.all([
    getListing(id),
    getListingAttributes(id),
    getProfile(),
  ]);
  const mayEdit = me.ok && me.data.permissions.includes(PERMISSION_LISTINGS_EDIT);

  if (me.ok && !mayEdit) {
    return <AccessDenied surface="super" permission={PERMISSION_LISTINGS_EDIT} what="this listing" />;
  }
  if (!listing.ok && listing.status === 404) notFound();

  const name = listing.ok ? listing.data.name : `Listing ${id}`;

  return (
    <>
      <PageTitle
        title={name}
        breadcrumb={[{ label: "Listings", href: "/super-admin/listings" }, { label: "What it offers" }]}
        action={
          <Link href={`/super-admin/listings/${id}`} className="btn btn-outline-secondary">
            <i className="mdi mdi-arrow-left me-1" /> Listing
          </Link>
        }
      />

      <ListingStaffNav listingId={id} current="offers" />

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

      {!attributes.ok ? (
        <div role="alert" className="alert alert-danger">
          {attributes.message}
        </div>
      ) : (
        <div className="row g-3">
          <div className="col-xl-5">
            <div className="card">
              <div className="card-body">
                <h4 className="card-title mb-1">Add one</h4>
                <p className="card-title-desc mb-3">
                  Services, languages and facilities. The suggestions are a starting point — anything
                  can be typed.
                </p>

                <form action={addAttributeAction.bind(null, id)}>
                  <div className="mb-3">
                    <label className="form-label" htmlFor="kind">
                      Which list
                    </label>
                    <select id="kind" name="kind" className="form-select" required>
                      {/* From the API, so a kind added to `ListingAttributes.Kinds` reaches this
                          screen without a change here. */}
                      {Object.entries(attributes.data.kinds).map(([kind, label]) => (
                        <option key={kind} value={kind}>
                          {label}
                          {kind === "language" && attributes.data.languageLimit === 0
                            ? ` — not on the ${attributes.data.planName} plan`
                            : ""}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="mb-3">
                    <label className="form-label" htmlFor="label">
                      What it is
                    </label>
                    <input
                      id="label"
                      name="label"
                      list="attribute-suggestions"
                      required
                      maxLength={60}
                      className="form-control"
                    />
                    {/* Every suggestion for every kind in one list: a datalist is a hint, and
                        narrowing it to the selected kind would need client JavaScript to do what
                        typing already does. */}
                    <datalist id="attribute-suggestions">
                      {Object.values(attributes.data.suggestions)
                        .flat()
                        .map((suggestion) => (
                          <option key={suggestion} value={suggestion} />
                        ))}
                    </datalist>
                  </div>

                  <button type="submit" className="btn btn-primary">
                    Add
                  </button>
                </form>

                <hr className="my-3" />
                <p className="text-muted font-size-12 mb-0">
                  Up to {attributes.data.maxPerKind} services and {attributes.data.maxPerKind}{" "}
                  facilities, on any plan.{" "}
                  {attributes.data.languageLimit === 0
                    ? `Languages spoken are part of the Verified plan, so this listing's would not be published while it is on ${attributes.data.planName}.`
                    : `Up to ${attributes.data.languageLimit} languages on ${attributes.data.planName}.`}
                </p>
              </div>
            </div>
          </div>

          <div className="col-xl-7">
            {Object.entries(attributes.data.kinds).map(([kind, kindLabel]) => {
              const rows = attributes.data.items.filter((item) => item.kind === kind);
              const limit = kind === "language" ? attributes.data.languageLimit : attributes.data.maxPerKind;

              return (
                <div key={kind} className="card">
                  <div className="card-body">
                    <div className="d-flex align-items-baseline justify-content-between gap-2 mb-2">
                      <h4 className="card-title mb-0">{kindLabel}</h4>
                      <span className="text-muted font-size-12">
                        {rows.length} of {limit}
                      </span>
                    </div>

                    {rows.length === 0 ? (
                      <p className="text-muted font-size-13 mb-0">Nothing on this list yet.</p>
                    ) : (
                      <ul className="list-unstyled mb-0">
                        {rows.map((row, index) => (
                          <li
                            key={row.id}
                            className="d-flex align-items-center justify-content-between gap-2 border-bottom py-2"
                          >
                            <span>
                              {row.label}
                              {/* Over the allowance, so the public page is hiding it. Said here
                                  because this is the screen where somebody would otherwise wonder
                                  why the page looks short. */}
                              {index >= limit ? (
                                <span className="badge bg-light text-muted ms-2">
                                  hidden — over the {attributes.data.planName} allowance
                                </span>
                              ) : null}
                            </span>
                            <form action={deleteAttributeAction.bind(null, id, row.id)}>
                              <ConfirmButton
                                label="Remove"
                                title="Remove this from the listing?"
                                subject={row.label}
                                confirmLabel="Remove it"
                              >
                                It stops appearing on the public page. Nothing else about the
                                listing changes, and it can be added again.
                              </ConfirmButton>
                            </form>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
