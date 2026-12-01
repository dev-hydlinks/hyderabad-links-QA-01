"use client";

import { useActionState } from "react";
import { deleteListingAction } from "@/app/account/actions";

/**
 * Removes one of the owner's listings, after asking.
 *
 * The confirmation is the browser's, matching `RemoveLinkButton`, `RemoveMediaButton` and
 * `RemoveAboutItemButton` on the owner's screens. The staff site uses its own dialog; making this
 * the one exception would be the inconsistency rather than the fix.
 *
 * <b>The wording changes with what is being lost.</b> A draft is the owner's own unfinished work
 * and nobody else has seen it. A listing that has been submitted, reviewed or published is on the
 * directory, and saying so is the difference between a decision somebody meant and one they
 * regret.
 *
 * This is deliberately not styled as a button. It sits after the primary action, in muted text,
 * so the card still reads as one obvious thing to do and one quiet way out — asked for as "easy to
 * find but visually separated".
 */
export function DeleteListingButton({
  listingId,
  isDraft,
}: {
  listingId: number;
  /** A draft or an unsaved placeholder: never public, so the question is softer. */
  isDraft: boolean;
}) {
  /* The action redirects, so it never returns a state to render. `pending` is what this is for:
     the control disables itself for the moment between the click and the new page, which is what
     stops a second submit sending a second request. */
  const [, formAction, pending] = useActionState(
    () => deleteListingAction(listingId),
    null,
  );

  const question = isDraft
    ? "Delete this draft? This will permanently delete your unfinished listing. This action cannot be undone."
    : "Delete this listing? This will remove the listing from HyderabadLinks. This action cannot be undone.";

  return (
    <form
      action={formAction}
      className="ms-auto"
      onSubmit={(event) => {
        if (!window.confirm(question)) event.preventDefault();
      }}
    >
      <button
        type="submit"
        disabled={pending}
        className="cursor-pointer rounded-full px-3 py-2 text-sm font-bold text-muted hover:bg-red-50 hover:text-red-700 disabled:cursor-default disabled:opacity-60"
      >
        {pending ? "Deleting..." : isDraft ? "Delete draft" : "Delete listing"}
      </button>
    </form>
  );
}
