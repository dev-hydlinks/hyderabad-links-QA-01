import type { PageMeta } from "@/lib/admin-api";
import { MetaForm } from "./MetaForm";
import type { StaffSurface } from "@/lib/staff-surface";

/**
 * One SEO configuration as a collapsible card.
 *
 * Built on the browser's own `<details>` rather than the theme's accordion. The theme's needs
 * JavaScript and co-ordinates "only one open at a time", which is the opposite of what is wanted
 * here — comparing two configurations for the same page means having both open. `<details>` also
 * keeps the whole screen usable with scripts off, which the rest of this panel already manages.
 *
 * The collapsed header carries the name, the live badge and the title, because that is what makes
 * one card findable among several for the same page.
 */
export function ConfigCard({
  surface,
  meta,
  entityType,
  entityKey,
  publicPath,
  defaultOpen,
  effective,
}: {
  surface: StaffSurface;
  meta: PageMeta;
  entityType: string;
  entityKey: string;
  publicPath?: string;
  defaultOpen?: boolean;
  /** Whether this is the configuration the page actually renders. */
  effective?: boolean;
}) {
  return (
    <details
      id={`seo-config-${meta.id}`}
      open={defaultOpen}
      className={`border rounded mb-2 ${effective ? "border-success" : ""}`}
    >
      <summary className="d-flex align-items-center gap-2 p-3" style={{ cursor: "pointer" }}>
        <span className="fw-semibold">{meta.name}</span>
        {/* Three states, not two. "Live" means published; "Showing" means this is the live one the
            page actually renders. With several live at once the difference is the only thing that
            answers "why is my title not the one I just wrote?". */}
        {effective ? (
          <span className="badge bg-success">Showing</span>
        ) : meta.isActive ? (
          <span className="badge bg-info-subtle text-info">Live</span>
        ) : (
          <span className="badge bg-secondary-subtle text-secondary">Saved</span>
        )}
        {meta.priority !== 0 ? (
          <span className="badge bg-light text-muted">priority {meta.priority}</span>
        ) : null}
        {meta.noindex ? (
          <span className="badge bg-warning-subtle text-warning">noindex</span>
        ) : null}
        <span className="text-muted font-size-12 text-truncate ms-auto" style={{ maxWidth: "28rem" }}>
          {meta.metaTitle ?? "no title set"}
        </span>
      </summary>

      <div className="border-top p-3">
        <MetaForm
          surface={surface}
          entityType={entityType}
          entityKey={entityKey}
          existing={meta}
          publicPath={publicPath}
        />
      </div>
    </details>
  );
}

/**
 * The "add another one" card, collapsed until someone wants it.
 *
 * Collapsed by default on purpose: the common case is reading what is already there, and an open
 * empty form at the top of every section would push the real content down the page.
 */
export function AddConfigCard({
  surface,
  entityType,
  entityKey,
  publicPath,
  pageHasLive,
  label,
}: {
  surface: StaffSurface;
  entityType: string;
  entityKey: string;
  publicPath?: string;
  pageHasLive: boolean;
  label: string;
}) {
  return (
    <details className="border border-primary rounded mb-2">
      <summary className="d-flex align-items-center gap-2 p-3 text-primary fw-semibold" style={{ cursor: "pointer" }}>
        <i className="mdi mdi-plus-circle-outline" aria-hidden="true" />
        Add SEO configuration
        <span className="text-muted fw-normal font-size-12 ms-auto">{label}</span>
      </summary>

      <div className="border-top p-3">
        <MetaForm
          surface={surface}
          entityType={entityType}
          entityKey={entityKey}
          publicPath={publicPath}
          pageHasLive={pageHasLive}
        />
      </div>
    </details>
  );
}
