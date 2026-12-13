"use client";

import { useState } from "react";
import {
  IMAGE_ACCEPT,
  describeFileProblem,
  limitLabel,
  sniffError,
} from "@/lib/media-limits";

/**
 * The file picker that gives a category its own icon (S0047).
 *
 * ## What replaced what
 *
 * This is where forty-one radio buttons used to be. Choosing an icon by reading the word
 * "paw-print" and imagining the drawing was the part staff could not use, and it was the wrong
 * choice to be offering: a category's icon is not a preference, it follows from what the category
 * is, so it is now automatic. `@hl/category-icons` resolves one from the slug with nothing stored
 * at all, and every category in the directory has one. What the list could never do is the case
 * that is left -- a brand, a logo, a drawing somebody made -- and that is a file, from the staff
 * member's own computer, which is what this is.
 *
 * ## The checks here are a courtesy, not a control
 *
 * Everything in this component runs in the browser and can be skipped by anyone who opens the
 * network tab. Its job is to say "that is 2 MB, the limit is 100 KB" before the upload is spent
 * rather than after it. The server action re-checks the size and the type, and the API re-checks
 * both from the file's own bytes and walks its container -- and that is the check that decides.
 *
 * ## Why the upload button goes dead
 *
 * A file the browser has already refused must not be submitted. Sending it would cost a round trip
 * and a storage reservation to be told the same sentence that is already on the screen.
 */
export function CategoryIconUpload({
  categoryId,
  action,
}: {
  categoryId: number;
  /** The bound server action. Reads `file` from the form. */
  action: (formData: FormData) => void | Promise<void>;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);

  async function inspect(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      setProblem(null);
      setChosen(null);
      return;
    }

    setChosen(file.name);

    // Size, extension and the browser's own declared type first: all three are free.
    const immediate = describeFileProblem(file, "category-icon");
    if (immediate) {
      setProblem(immediate);
      return;
    }

    // Then the first twelve bytes, which is what catches a .png that is really something else.
    setProblem(await sniffError(file, "category-icon"));
  }

  const inputId = `icon-file-${categoryId}`;

  return (
    <form action={action} className="mt-2">
      <label className="visually-hidden" htmlFor={inputId}>
        Icon image
      </label>
      <input
        id={inputId}
        name="file"
        type="file"
        accept={IMAGE_ACCEPT}
        required
        onChange={inspect}
        className="form-control form-control-sm"
      />
      <p className="text-muted font-size-11 mt-1 mb-2">{limitLabel("category-icon")}</p>

      {problem ? (
        <p role="alert" className="alert alert-danger py-2 px-2 font-size-12 mb-2">
          {problem}
        </p>
      ) : null}

      <button
        type="submit"
        className="btn btn-sm btn-primary"
        disabled={problem !== null || chosen === null}
      >
        Upload icon
      </button>
    </form>
  );
}
