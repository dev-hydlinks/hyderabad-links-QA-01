import { AccessDenied } from "@/components/AccessDenied";
import { PageTitle } from "@/components/minia/PageTitle";
import {
  PERMISSION_SERVICES,
  formatWhen,
  getAdminProfile,
  getServiceRequests,
} from "@/lib/admin-api";
import { DecisionForm } from "./DecisionForm";
import { type StaffSurface, sectionPath } from "@/lib/staff-surface";

type Props = {
  /** Which surface is rendering this: it decides where every link points. */
  surface: StaffSurface;
  searchParams: Promise<{ status?: string }> };

const STATUS_WORDS: Record<string, { label: string; badge: string }> = {
  new: { label: "New", badge: "bg-warning-subtle text-warning" },
  in_review: { label: "Looking at it", badge: "bg-info-subtle text-info" },
  accepted: { label: "We can help", badge: "bg-success-subtle text-success" },
  declined: { label: "Not this time", badge: "bg-danger-subtle text-danger" },
  withdrawn: { label: "Owner withdrew", badge: "bg-light text-muted" },
};

const FILTERS = ["all", "new", "in_review", "accepted", "declined", "withdrawn"] as const;

/**
 * Service requests: owners asking us for advertising, promotion, a website or a video (S0044).
 *
 * Open requests sort first, because those are the ones somebody has to do something about. Settled
 * ones stay listed and stay editable, so a decision can be read back and changed -- a request is a
 * conversation, and "declined" in March can become "we can help" in June.
 *
 * Gated on `services.manage`, which the reference seed grants to the admin role: answering is
 * day-to-day work, and making every reply wait on a super admin is how a queue stops being
 * answered. It confers nothing over the listing itself -- accepting a promotion request does not
 * put anybody on the homepage, which is still `listings.feature` and super-admin only.
 */
export async function ServicesScreen({ surface, searchParams }: Props) {
  const { status } = await searchParams;
  const filter = FILTERS.includes((status ?? "all") as (typeof FILTERS)[number])
    ? (status ?? "all")
    : "all";

  const [result, me] = await Promise.all([getServiceRequests(filter), getAdminProfile()]);
  const mayManage = me.ok && me.data.permissions.includes(PERMISSION_SERVICES);

  if (me.ok && !mayManage) {
    return <AccessDenied permission={PERMISSION_SERVICES} what="service requests" />;
  }

  const requests = result.ok ? result.data : [];
  const open = requests.filter((r) => r.status === "new" || r.status === "in_review").length;

  return (
    <>
      <PageTitle
        title="Service requests"
        breadcrumb={[{ label: "Owners" }, { label: "Service requests" }]}
      />

      {!result.ok ? (
        <div role="alert" className="alert alert-danger">
          {result.message}
        </div>
      ) : null}

      <div className="card">
        <div className="card-body">
          <h4 className="card-title mb-1">
            {filter === "all" ? "Everything asked" : STATUS_WORDS[filter]?.label ?? filter}
            {open > 0 ? <span className="text-muted font-size-13 ms-2">{open} open</span> : null}
          </h4>
          <p className="card-title-desc mb-3">
            Each answer is emailed to the owner and shown on their Services screen. Nothing here
            charges anybody or changes their listing.
          </p>

          <div className="mb-3 d-flex flex-wrap gap-2">
            {FILTERS.map((option) => (
              <a
                key={option}
                href={option === "all" ? sectionPath(surface, "/services") : `${sectionPath(surface, "/services")}?status=${option}`}
                className={`btn btn-sm ${option === filter ? "btn-primary" : "btn-outline-secondary"}`}
              >
                {option === "all" ? "All" : STATUS_WORDS[option]?.label ?? option}
              </a>
            ))}
          </div>

          {requests.length === 0 ? (
            <p className="text-muted font-size-13 mb-0">
              {filter === "all" ? "Nobody has asked for anything yet." : "Nothing with that status."}
            </p>
          ) : (
            <div className="d-flex flex-column gap-3">
              {requests.map((request) => {
                const words = STATUS_WORDS[request.status] ?? {
                  label: request.status,
                  badge: "bg-light text-muted",
                };
                return (
                  <div key={request.id} className="border rounded p-3">
                    <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
                      <div>
                        <span className="fw-semibold">{request.serviceName}</span>
                        {request.listingName ? (
                          <span className="text-muted font-size-13 ms-2">
                            {request.listingName}
                            {request.listingId ? ` (#${request.listingId})` : ""}
                          </span>
                        ) : (
                          <span className="text-muted font-size-13 ms-2">
                            not about one listing
                          </span>
                        )}
                        <span className="d-block text-muted font-size-12">
                          {request.ownerName ?? "Owner"}
                          {request.ownerPhone ? ` · ${request.ownerPhone}` : ""} · asked{" "}
                          {formatWhen(request.createdAt)}
                          {request.handledBy ? ` · last answered by ${request.handledBy}` : ""}
                        </span>
                      </div>
                      <span className={`badge ${words.badge}`}>{words.label}</span>
                    </div>

                    {request.note ? (
                      <p className="mt-2 mb-0 font-size-13">
                        <span className="fw-semibold">They said:</span> {request.note}
                      </p>
                    ) : null}
                    {request.adminNote ? (
                      <p className="mt-1 mb-0 font-size-13 text-muted">
                        <span className="fw-semibold">We said:</span> {request.adminNote}
                      </p>
                    ) : null}

                    {mayManage && request.status !== "withdrawn" ? (
                      <div className="mt-3">
                        <DecisionForm surface={surface} request={request} />
                      </div>
                    ) : null}
                    {request.status === "withdrawn" ? (
                      <p className="mt-2 mb-0 text-muted font-size-12">
                        The owner withdrew this, so there is nothing to answer.
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
