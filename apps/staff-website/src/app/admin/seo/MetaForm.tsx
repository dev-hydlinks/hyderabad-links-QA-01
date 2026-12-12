"use client";

import { useActionState } from "react";
import type { StaffSurface } from "@/lib/staff-surface";
import type { PageMeta } from "@/lib/admin-api";
import { addMetaAction, saveMetaAction, type MetaState } from "./actions";

type Props = {
  surface: StaffSurface;
  entityType: string;
  entityKey: string;
  /**
   * The configuration being edited, or undefined when this form adds a new one.
   *
   * It decides which action runs: editing addresses the row by its own id and updates it in place,
   * while adding creates another configuration for the same page. The distinction matters because a
   * page may now hold several, so "save" can no longer mean "replace whatever is there".
   */
  existing?: PageMeta;
  /**
   * The public page this configuration is about, when the caller knows it.
   *
   * A static page's key names its route, so the action works the path out on its own. Everything
   * else is addressed by numeric id, and an id is not a path — so the screen that already knows the
   * slug sends it along, and the page whose title just changed is the page that gets refreshed.
   */
  publicPath?: string;
  /** Whether the page already has a live configuration, which decides what the Live control says. */
  pageHasLive?: boolean;
};

/**
 * One SEO configuration: its name, the five fields, and whether it is the live one.
 *
 * Every field except the name is optional. An empty field means "use what the page works out for
 * itself", which is why nothing is pre-filled with the derived value: showing it would make a
 * configuration look like it already overrode something, and saving would then freeze a title that
 * was supposed to follow the page's own content.
 *
 * The lengths named in the labels are the point. Google truncates titles around 60 characters and
 * descriptions around 160, so writing past those is writing something nobody reads.
 */
export function MetaForm({ surface, entityType, entityKey, existing, publicPath, pageHasLive }: Props) {
  /* Two actions, one form. Binding here rather than branching inside keeps the fields identical
     between adding and editing — the only honest difference is what happens on submit. */
  const action = existing
    ? saveMetaAction.bind(null, surface, existing.id, entityType, entityKey)
    : addMetaAction.bind(null, surface, entityType, entityKey);

  const [state, formAction, pending] = useActionState<MetaState, FormData>(action, {});

  /* Unique per form on the page: several of these are open at once inside the accordions, and
     duplicate ids would point every label at the first form's field. */
  const uid = existing ? `edit-${existing.id}` : `new-${entityType}-${entityKey}`;

  return (
    <form action={formAction}>
      {publicPath ? <input type="hidden" name="publicPath" value={publicPath} /> : null}

      <div className="row g-3">
        <div className="col-12 col-xxl-9">
          <label htmlFor={`name-${uid}`} className="form-label">
            Configuration name <span className="text-danger">*</span>
          </label>
          <input
            id={`name-${uid}`}
            name="name"
            defaultValue={existing?.name ?? ""}
            maxLength={120}
            required
            placeholder="Main SEO"
            className="form-control"
          />
          <div className="form-text">
            Only you see this. It is how you tell this configuration from the others on the same page.
          </div>
        </div>

        <div className="col-6 col-xxl-3">
          <label htmlFor={`priority-${uid}`} className="form-label">
            Priority
          </label>
          <input
            id={`priority-${uid}`}
            name="priority"
            type="number"
            defaultValue={existing?.priority ?? 0}
            className="form-control"
          />
          <div className="form-text">
            When more than one configuration for this page is live, the highest priority is the one
            the page shows. Ties go to whichever was edited most recently.
          </div>
        </div>

        <div className="col-12 col-xxl-9">
          <label htmlFor={`title-${uid}`} className="form-label">
            Page title <span className="text-muted fw-normal">(about 60 characters)</span>
          </label>
          <input
            id={`title-${uid}`}
            name="metaTitle"
            defaultValue={existing?.metaTitle ?? ""}
            maxLength={200}
            className="form-control"
          />
        </div>

        <div className="col-12 col-xxl-9">
          <label htmlFor={`desc-${uid}`} className="form-label">
            Description <span className="text-muted fw-normal">(about 160 characters)</span>
          </label>
          <textarea
            id={`desc-${uid}`}
            name="metaDescription"
            rows={3}
            defaultValue={existing?.metaDescription ?? ""}
            maxLength={400}
            className="form-control"
          />
        </div>

        <div className="col-md-7">
          <label htmlFor={`og-${uid}`} className="form-label">
            Link preview image URL
          </label>
          {/* 500 matches AdminSeoEndpoints.MaxImageUrlLength and the og_image_url column. */}
          <input
            id={`og-${uid}`}
            name="ogImageUrl"
            defaultValue={existing?.ogImageUrl ?? ""}
            maxLength={500}
            placeholder="https://…"
            className="form-control"
          />
        </div>

        <div className="col-md-5">
          <label htmlFor={`kw-${uid}`} className="form-label">
            Keywords
          </label>
          <input
            id={`kw-${uid}`}
            name="metaKeywords"
            defaultValue={existing?.metaKeywords ?? ""}
            maxLength={400}
            className="form-control"
          />
          <div className="form-text">Google ignores these; the old site had them.</div>
        </div>
      </div>

      <div className="form-check mt-4 mb-3">
        <input
          className="form-check-input"
          type="checkbox"
          name="noindex"
          id={`noindex-${uid}`}
          defaultChecked={existing?.noindex ?? false}
        />
        <label className="form-check-label" htmlFor={`noindex-${uid}`}>
          Keep this page out of search engines
          <span className="d-block text-muted font-size-12">
            Also removes it from the sitemap, so the two cannot disagree. Use it for a thin page you
            do not want indexed yet, rather than deleting it.
          </span>
        </label>
      </div>

      {existing ? null : (
        <div className="form-check mb-3">
          <input
            className="form-check-input"
            type="checkbox"
            name="activate"
            id={`activate-${uid}`}
            defaultChecked={!pageHasLive}
          />
          <label className="form-check-label" htmlFor={`activate-${uid}`}>
            Publish this configuration
            <span className="d-block text-muted font-size-12">
              {pageHasLive
                ? "The page already has a live configuration. Both stay live, and the page shows whichever has the higher priority."
                : "This page has nothing live yet, so this one will be the configuration it shows."}
            </span>
          </label>
        </div>
      )}

      <div className="d-flex align-items-center gap-3">
        <button type="submit" disabled={pending} className="btn btn-primary">
          {pending ? "Saving…" : existing ? "Save changes" : "Add configuration"}
        </button>
        {state.saved ? (
          <span role="status" className="text-success fw-semibold font-size-13">
            Saved.
          </span>
        ) : null}
      </div>

      {state.error ? (
        <div role="alert" className="alert alert-danger py-2 px-3 mt-3 mb-0 font-size-13">
          {state.error}
        </div>
      ) : null}
    </form>
  );
}
