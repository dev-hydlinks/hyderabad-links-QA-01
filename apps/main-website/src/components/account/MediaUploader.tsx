"use client";

import { useActionState } from "react";
import { uploadMediaAction } from "@/app/account/listings/[id]/photos/actions";
import { emptyMediaFormState, type MediaFormState } from "@/app/account/listings/[id]/photos/form-state";

type Kind = "logo" | "photo" | "video" | "award";

/**
 * One file picker and its upload button.
 *
 * `accept` only steers the file chooser. What the file really is gets decided by the API from the
 * file's own first bytes, so a renamed file is refused there however the picker was filled in.
 */
export function MediaUploader({
  listingId,
  kind,
  label,
  accept,
  maxLabel,
  /**
   * What to call the heading field, for the one kind that has one (S0041). Absent for a logo, a
   * photo and a video, which do not, so the field is not rendered at all rather than rendered
   * disabled.
   */
  headingLabel,
  headingPlaceholder,
}: {
  listingId: number;
  kind: Kind;
  label: string;
  accept: string;
  maxLabel: string;
  headingLabel?: string;
  headingPlaceholder?: string;
}) {
  const [state, formAction, pending] = useActionState<MediaFormState, FormData>(
    uploadMediaAction.bind(null, listingId, kind),
    emptyMediaFormState,
  );

  return (
    <form action={formAction} className="mt-4 rounded-xl border border-line bg-surface p-4">
      {/* key: a new input element after each upload, which is what clears the chosen filename */}
      <label className="block text-sm font-bold text-ink" htmlFor={`${kind}-file-${state.rev}`}>
        {label}
      </label>
      <input
        key={state.rev}
        id={`${kind}-file-${state.rev}`}
        name="file"
        type="file"
        accept={accept}
        required
        className="mt-2 block w-full cursor-pointer rounded-lg border border-line bg-white px-3 py-2 text-sm file:mr-3 file:cursor-pointer file:rounded-full file:border-0 file:bg-brand-50 file:px-4 file:py-1.5 file:text-sm file:font-bold file:text-brand-700"
      />
      <p className="mt-1.5 text-xs text-muted">{maxLabel}</p>

      {headingLabel ? (
        <>
          {/* 120 is OwnerMediaEndpoints.MaxLabelLength, which matches the nvarchar(120) column. */}
          <label className="mt-3 block text-sm font-bold text-ink" htmlFor={`${kind}-label-${state.rev}`}>
            {headingLabel}
          </label>
          <input
            key={`label-${state.rev}`}
            id={`${kind}-label-${state.rev}`}
            name="label"
            type="text"
            maxLength={120}
            required
            placeholder={headingPlaceholder}
            className="mt-2 block w-full rounded-lg border border-line bg-white px-3 py-2 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100"
          />
        </>
      ) : null}

      {state.message ? (
        <p
          role={state.success ? "status" : "alert"}
          className={
            state.success
              ? "mt-3 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-medium text-brand-800"
              : "mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800"
          }
        >
          {state.message}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="mt-3 cursor-pointer rounded-full bg-brand-700 px-5 py-2.5 text-sm font-extrabold text-white hover:bg-brand-800 disabled:cursor-default disabled:opacity-60"
      >
        {pending ? "Uploading..." : "Upload"}
      </button>
    </form>
  );
}
