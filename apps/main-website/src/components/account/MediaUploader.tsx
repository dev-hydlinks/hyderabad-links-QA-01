"use client";

import { useActionState, useState } from "react";
import { uploadMediaAction } from "@/app/account/listings/[id]/photos/actions";
import { emptyMediaFormState, type MediaFormState } from "@/app/account/listings/[id]/photos/form-state";
import { describeFileProblem, sniffError, type ListingMediaKind } from "@/lib/media-limits";

/**
 * One file picker and its upload button.
 *
 * `accept` steers the file chooser, and the checks in `onChange` tell the owner about a file that
 * cannot work before they wait for it to upload: too big, the wrong format, or a file whose first
 * bytes are not what its name claims.
 *
 * **None of that is the control.** It all runs in the browser and can be skipped. The API decides,
 * from the file's own bytes and its own structure, and a file this component waved through is still
 * refused there. What this buys is an owner who finds out in a second rather than in a minute.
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
  kind: ListingMediaKind;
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

  /* The browser's own verdict on the chosen file, kept apart from the server's so that picking a
     new file clears it without erasing the last upload's result. */
  const [localProblem, setLocalProblem] = useState<string | null>(null);

  async function inspect(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      setLocalProblem(null);
      return;
    }

    // Size, extension and declared type first: they are free.
    const problem = describeFileProblem(file, kind);
    if (problem) {
      setLocalProblem(problem);
      return;
    }

    // Then the first twelve bytes, which is what catches a renamed file.
    setLocalProblem(await sniffError(file, kind));
  }

  // A file the browser has already refused must not be submitted: the upload would cost an API
  // round trip and a storage reservation to be told the same thing.
  const blocked = localProblem !== null;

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
        onChange={inspect}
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

      {/* The browser's objection takes precedence: it is about the file now in the picker, while
          state.message is about the last one that was sent. */}
      {localProblem ? (
        <p
          role="alert"
          className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800"
        >
          {localProblem}
        </p>
      ) : state.message ? (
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
        disabled={pending || blocked}
        className="mt-3 cursor-pointer rounded-full bg-brand-700 px-5 py-2.5 text-sm font-extrabold text-white hover:bg-brand-800 disabled:cursor-default disabled:opacity-60"
      >
        {pending ? "Uploading..." : "Upload"}
      </button>
    </form>
  );
}
