"use client";

import { useActionState } from "react";
import type { AdminCategory } from "@/lib/admin-api";
import { initialCorrectionState, type CorrectionState } from "../correction-state";

type Props = {
  action: (previous: CorrectionState, formData: FormData) => Promise<CorrectionState>;
  /** The whole tree; only its leaves are offered, because a listing is filed under one. */
  categories: AdminCategory[];
  values: {
    description: string;
    addressLine: string;
    pincode: string;
    phonePrimary: string;
    phoneWhatsapp: string;
    websiteUrl: string;
    categorySlug: string;
  };
};

/**
 * Correcting the facts of a listing that is already on the site.
 *
 * **Deliberately not the super admin's listing form.** That one is a whole-listing PUT with a name
 * field and a contact-name field, and this surface may change neither: a staff rename moves the
 * public web address and leaves a redirect behind it, and the contact name is part of what the
 * Verified plan sells. Reusing that component here would put two controls on the screen whose
 * values the API does not read -- a form that silently does nothing is worse than no form.
 *
 * So this is a shorter form that says what it cannot do, and the name is shown above it as a fact
 * rather than as a box.
 */
export function CorrectionForm({ action, categories, values }: Props) {
  const [state, formAction, pending] = useActionState(action, initialCorrectionState);

  /* A listing is filed under one category, and in this tree that is always a leaf: a parent is a
     section of the directory. Flattened to "Parent / Child" so the option says where it sits. */
  const options = categories
    .filter((parent) => parent.isActive)
    .flatMap((parent) =>
      parent.children
        .filter((child) => child.isActive)
        .map((child) => ({ slug: child.slug, label: `${parent.name} / ${child.name}` })),
    );

  return (
    <form key={state.rev ?? 0} action={formAction}>
      {state.error ? (
        <div role="alert" className="alert alert-danger">
          {state.error}
        </div>
      ) : null}
      {state.saved ? (
        <div role="status" className="alert alert-success">
          Saved. The public page shows the change within a minute.
        </div>
      ) : null}

      <div className="mb-3">
        <label className="form-label" htmlFor="correct-category">
          Category
        </label>
        <select
          id="correct-category"
          name="categorySlug"
          defaultValue={values.categorySlug}
          className="form-select"
        >
          {/* The stored value may be a category that has since been switched off, or none at all.
              Either way it has to be an option, or opening the form would silently re-file the
              business under whatever happens to be first. */}
          {options.some((option) => option.slug === values.categorySlug) ? null : (
            <option value={values.categorySlug}>
              {values.categorySlug === "" ? "Not filed under a category" : values.categorySlug}
            </option>
          )}
          {options.map((option) => (
            <option key={option.slug} value={option.slug}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      <div className="mb-3">
        <label className="form-label" htmlFor="correct-phone">
          Phone number
        </label>
        <input
          id="correct-phone"
          name="phonePrimary"
          defaultValue={values.phonePrimary}
          required
          maxLength={20}
          className="form-control"
        />
        <div className="form-text">The number a visitor dials. This is the one worth getting right.</div>
      </div>

      <div className="mb-3">
        <label className="form-label" htmlFor="correct-whatsapp">
          WhatsApp number
        </label>
        <input
          id="correct-whatsapp"
          name="phoneWhatsapp"
          defaultValue={values.phoneWhatsapp}
          maxLength={20}
          className="form-control"
        />
        <div className="form-text">Leave it empty to remove it.</div>
      </div>

      <div className="mb-3">
        <label className="form-label" htmlFor="correct-address">
          Address
        </label>
        <input
          id="correct-address"
          name="addressLine"
          defaultValue={values.addressLine}
          maxLength={300}
          className="form-control"
        />
      </div>

      <div className="mb-3">
        <label className="form-label" htmlFor="correct-pincode">
          Pincode
        </label>
        <input
          id="correct-pincode"
          name="pincode"
          defaultValue={values.pincode}
          maxLength={10}
          inputMode="numeric"
          className="form-control"
        />
      </div>

      <div className="mb-3">
        <label className="form-label" htmlFor="correct-website">
          Website
        </label>
        <input
          id="correct-website"
          name="websiteUrl"
          defaultValue={values.websiteUrl}
          maxLength={300}
          className="form-control"
        />
      </div>

      <div className="mb-3">
        <label className="form-label" htmlFor="correct-description">
          Description
        </label>
        <textarea
          id="correct-description"
          name="description"
          defaultValue={values.description}
          rows={5}
          maxLength={2000}
          className="form-control"
        />
      </div>

      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Saving…" : "Save correction"}
      </button>
    </form>
  );
}
