import type { PageMeta } from "@/lib/admin-api";
import { formatWhen } from "@/lib/admin-api";
import { ConfirmButton } from "@/components/ConfirmButton";
import { deleteMetaAction, setActiveMetaAction } from "./actions";
import type { StaffSurface } from "@/lib/staff-surface";

/**
 * Every configuration saved for the pages in one section, in one table.
 *
 * <b>Why a table as well as the cards above it.</b> The cards are for writing; this is for seeing.
 * With several configurations per page, answering "what is actually published?" by opening each
 * accordion in turn is the kind of thing that makes people stop trusting a screen. This reads
 * straight from the API's list, so it shows what is stored rather than what the page thinks it
 * stored.
 *
 * The description is truncated with the full text one click away rather than hidden behind a
 * tooltip: a tooltip cannot be read on a touch screen and cannot be copied anywhere.
 */
export function SavedAndLive({
  surface,
  title,
  items,
  targetFor,
  pathFor,
  effectiveIds,
}: {
  surface: StaffSurface;
  title: string;
  items: PageMeta[];
  /** How this section names the page a row belongs to. */
  targetFor: (meta: PageMeta) => string;
  /** The public path, so publishing or deleting can refresh the right page. */
  pathFor: (meta: PageMeta) => string;
  /**
   * The ids that are actually rendered — one per page, the winner of
   * `priority DESC, updated_at DESC, id DESC` among that page's live configurations.
   *
   * Live and effective are different things now that several may be live at once, and showing only
   * "Live" would leave a staff member with three live configurations unable to tell which one the
   * site is using. Worked out by the caller, which holds every page's rows.
   */
  effectiveIds: ReadonlySet<number>;
}) {
  return (
    <div className="card mt-4 mb-0">
      <div className="card-body">
        <h5 className="card-title mb-1">{title}</h5>
        <p className="text-muted font-size-12 mb-3">
          What is stored right now. A page can have several live configurations; it renders the one
          marked <strong>Showing</strong> — the live one with the highest priority.
        </p>

        {items.length === 0 ? (
          <p className="text-muted font-size-13 mb-0">
            Nothing saved yet. A page with no configuration uses the title it works out for itself.
          </p>
        ) : (
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0 hl-stacked">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Page</th>
                  <th scope="col">Title</th>
                  <th scope="col">Description</th>
                  <th scope="col">Priority</th>
                  <th scope="col">Status</th>
                  <th scope="col">Updated</th>
                  <th scope="col" className="text-end">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((meta) => (
                  <tr key={meta.id}>
                    <td data-label="Name" className="fw-semibold">{meta.name}</td>
                    <td data-label="Page" className="text-muted font-size-13">{targetFor(meta)}</td>
                    <td data-label="Title" className="font-size-13">{meta.metaTitle ?? <span className="text-muted">—</span>}</td>
                    <td data-label="Description" className="font-size-13" style={{ maxWidth: "22rem" }}>
                      {meta.metaDescription === null ? (
                        <span className="text-muted">—</span>
                      ) : meta.metaDescription.length <= 70 ? (
                        meta.metaDescription
                      ) : (
                        <details>
                          <summary className="text-muted" style={{ cursor: "pointer" }}>
                            {meta.metaDescription.slice(0, 70)}…
                          </summary>
                          <span className="d-block mt-1">{meta.metaDescription}</span>
                        </details>
                      )}
                    </td>
                    <td data-label="Priority" className="text-muted font-size-13">{meta.priority}</td>
                    <td data-label="Status">
                      {effectiveIds.has(meta.id) ? (
                        <span className="badge bg-success">Showing</span>
                      ) : meta.isActive ? (
                        <span className="badge bg-info-subtle text-info">Live</span>
                      ) : (
                        <span className="badge bg-secondary-subtle text-secondary">Saved</span>
                      )}
                      {meta.noindex ? (
                        <span className="badge bg-warning-subtle text-warning ms-1">noindex</span>
                      ) : null}
                    </td>
                    <td data-label="Updated" className="text-muted font-size-12">{formatWhen(meta.updatedAt)}</td>
                    <td data-label="Actions" className="text-end">
                      <div className="d-flex gap-2 justify-content-end">
                        <form
                          action={setActiveMetaAction.bind(
                            null,
                            surface,
                            meta.id,
                            !meta.isActive,
                            meta.entityType,
                            meta.pageKey ?? String(meta.entityId),
                            pathFor(meta),
                          )}
                        >
                          <button
                            type="submit"
                            className={`btn btn-sm ${meta.isActive ? "btn-outline-secondary" : "btn-outline-success"}`}
                          >
                            {meta.isActive ? "Unpublish" : "Publish"}
                          </button>
                        </form>
                        {/* Edit is the accordion above: this points at it rather than opening a
                            second form for the same row, so there is one place a change is made. */}
                        <a href={`#seo-config-${meta.id}`} className="btn btn-sm btn-outline-secondary">
                          Edit
                        </a>
                        <form
                          action={deleteMetaAction.bind(
                            null,
                            surface,
                            meta.id,
                            meta.entityType,
                            meta.pageKey ?? String(meta.entityId),
                            pathFor(meta),
                          )}
                        >
                          {/* Deleting is the one act here that cannot be undone, so it asks first.
                              The text is passed bare: ConfirmButton wraps its children in a <p>,
                              and a <p> inside a <p> is repaired by the parser into siblings, which
                              broke hydration on another screen once already. */}
                          <ConfirmButton
                            label="Delete"
                            title="Delete this SEO configuration?"
                            subject={meta.name}
                            confirmLabel="Delete configuration"
                          >
                            {meta.isActive
                              ? "This one is live, so the page will go back to the title it works out for itself unless another configuration is made live."
                              : "The page keeps whatever else it has. This configuration is not recoverable."}
                          </ConfirmButton>
                        </form>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
