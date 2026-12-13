import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/AccessDenied";
import { ListingStaffNav } from "@/components/ListingStaffNav";
import { PageTitle } from "@/components/minia/PageTitle";
import { PERMISSION_LISTINGS_EDIT, getListing, getListingHours, getProfile } from "@/lib/super-admin-api";
import { saveStaffHoursAction } from "../facilities-actions";

export const metadata: Metadata = { title: "Opening hours" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; error?: string }> };

/** Monday first, matching `day_of_week` 0..6 in `listing_opening_hours` (S0019). */
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/**
 * Staff editing a listing's opening hours.
 *
 * Same reason as the About and FAQ editors: a business added by staff for somebody who walked in or
 * phoned has no account to enter its own hours with, and "when does it open" is the question a
 * directory exists to answer.
 *
 * **One switch and one pair of times per day**, which is the shape the owner's own editor settled
 * on: a row of controls that can express a split shift is a row almost nobody needs and everybody
 * has to read. A listing that already *has* a split shift is not quietly flattened, though — any
 * further interval on a day is shown, carried back in hidden fields, and only removed if somebody
 * ticks it off. Without that, the first staff save on such a listing would delete the business's
 * afternoon.
 *
 * No client JavaScript. The switch is a checkbox and the times are `<input type="time">`, which
 * gives a real time control on a phone and typing on a desktop; the form posts.
 */
export default async function StaffHoursPage({ params, searchParams }: Props) {
  const { id: rawId } = await params;
  const { done, error } = await searchParams;
  if (!/^\d{1,15}$/.test(rawId)) notFound();
  const id = Number(rawId);

  const [listing, hours, me] = await Promise.all([getListing(id), getListingHours(id), getProfile()]);
  const mayEdit = me.ok && me.data.permissions.includes(PERMISSION_LISTINGS_EDIT);

  if (me.ok && !mayEdit) {
    return <AccessDenied surface="super" permission={PERMISSION_LISTINGS_EDIT} what="this listing" />;
  }
  if (!listing.ok && listing.status === 404) notFound();

  const name = listing.ok ? listing.data.name : `Listing ${id}`;
  const intervals = hours.ok ? hours.data.intervals : [];

  /* The day's intervals in time order. The first is the pair the form edits; anything after it is a
     period this listing already had, shown so that it is visible rather than silently preserved. */
  const forDay = (day: number) =>
    intervals.filter((interval) => interval.dayOfWeek === day).sort((a, b) => a.opens.localeCompare(b.opens));

  return (
    <>
      <PageTitle
        title={name}
        breadcrumb={[{ label: "Listings", href: "/super-admin/listings" }, { label: "Hours" }]}
        action={
          <Link href={`/super-admin/listings/${id}`} className="btn btn-outline-secondary">
            <i className="mdi mdi-arrow-left me-1" /> Listing
          </Link>
        }
      />

      <ListingStaffNav listingId={id} current="hours" />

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

      {!hours.ok ? (
        <div role="alert" className="alert alert-danger">
          {hours.message}
        </div>
      ) : (
        <div className="row g-3">
          <div className="col-xl-8">
            <div className="card">
              <div className="card-body">
                <h4 className="card-title mb-1">Opening hours</h4>
                <p className="card-title-desc mb-3">
                  Switch a day off if the business is closed that day. A closing time earlier than
                  the opening time means it stays open past midnight — 18:00 to 02:00 is allowed.
                </p>

                <form action={saveStaffHoursAction.bind(null, id)}>
                  <div className="table-responsive">
                    <table className="table align-middle mb-3 hl-stacked">
                      <thead className="table-light">
                        <tr>
                          <th scope="col">Day</th>
                          <th scope="col">Open</th>
                          <th scope="col">Opens</th>
                          <th scope="col">Closes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {DAYS.map((label, day) => {
                          const [first, ...extras] = forDay(day);
                          return (
                            <tr key={label}>
                              <th scope="row" className="fw-normal">
                                {label}
                                {extras.map((extra, index) => (
                                  <div key={`${extra.opens}-${extra.closes}`} className="mt-2 font-size-12">
                                    {/* Carried back so a replace does not delete it. */}
                                    <input type="hidden" name={`extra-opens-${day}-${index}`} value={extra.opens} />
                                    <input type="hidden" name={`extra-closes-${day}-${index}`} value={extra.closes} />
                                    <span className="text-muted">
                                      Also open {extra.opens}&ndash;{extra.closes}
                                    </span>
                                    <div className="form-check">
                                      <input
                                        className="form-check-input"
                                        type="checkbox"
                                        id={`drop-extra-${day}-${index}`}
                                        name={`drop-extra-${day}-${index}`}
                                      />
                                      <label className="form-check-label" htmlFor={`drop-extra-${day}-${index}`}>
                                        Remove it
                                      </label>
                                    </div>
                                  </div>
                                ))}
                              </th>
                              <td data-label="Open">
                                <div className="form-check form-switch">
                                  <input
                                    className="form-check-input"
                                    type="checkbox"
                                    role="switch"
                                    id={`open-${day}`}
                                    name={`open-${day}`}
                                    defaultChecked={first !== undefined}
                                  />
                                  <label className="form-check-label visually-hidden" htmlFor={`open-${day}`}>
                                    Open on {label}
                                  </label>
                                </div>
                              </td>
                              <td data-label="Opens">
                                <label className="visually-hidden" htmlFor={`opens-${day}`}>
                                  {label} opens at
                                </label>
                                <input
                                  id={`opens-${day}`}
                                  name={`opens-${day}`}
                                  type="time"
                                  /* Left filled in for a closed day on purpose: switching the day
                                     back on then finds last week's hours waiting. The switch is
                                     what decides, not the box. */
                                  defaultValue={first?.opens ?? "09:00"}
                                  className="form-control"
                                  style={{ maxWidth: "9rem" }}
                                />
                              </td>
                              <td data-label="Closes">
                                <label className="visually-hidden" htmlFor={`closes-${day}`}>
                                  {label} closes at
                                </label>
                                <input
                                  id={`closes-${day}`}
                                  name={`closes-${day}`}
                                  type="time"
                                  defaultValue={first?.closes ?? "18:00"}
                                  className="form-control"
                                  style={{ maxWidth: "9rem" }}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <button type="submit" className="btn btn-primary">
                    Save hours
                  </button>
                </form>
              </div>
            </div>
          </div>

          <div className="col-xl-4">
            <div className="card">
              <div className="card-body">
                <h4 className="card-title mb-3">What the public page shows</h4>
                {intervals.length === 0 ? (
                  <p className="text-muted font-size-13 mb-0">
                    Nothing yet. A listing with no hours shows no opening times at all, which is not
                    the same as showing “closed”.
                  </p>
                ) : (
                  <ul className="list-unstyled mb-0 font-size-13">
                    {DAYS.map((label, day) => {
                      const periods = forDay(day);
                      return (
                        <li key={label} className="d-flex justify-content-between border-bottom py-2">
                          <span>{label}</span>
                          <span className={periods.length === 0 ? "text-muted" : ""}>
                            {periods.length === 0
                              ? "Closed"
                              : periods.map((p) => `${p.opens}–${p.closes}`).join(", ")}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
