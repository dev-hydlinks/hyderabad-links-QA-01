"use client";

import { useActionState } from "react";
import {
  removeAttributeAction,
  removeContentAction,
  removeFaqAction,
} from "@/app/account/listings/[id]/about/actions";
import { type RemoveState, emptyRemoveState } from "@/app/account/listings/[id]/about/remove-state";

/**
 * Removes one question, content section or amenity from the listing editor.
 *
 * One component for the three because the three are the same interaction on the same screen, and
 * the alternative was three files differing only in which action they import — the sort of
 * duplication that leaves two of them fixed and the third not.
 *
 * The confirmation is the browser's, matching `RemoveLinkButton` and `RemoveMediaButton` beside it
 * on this page. The staff site uses its own `ConfirmButton` dialog; the owner screens have always
 * used `window.confirm`, and making this one the exception would be the inconsistency rather than
 * the fix.
 */
const ACTIONS = {
  faq: removeFaqAction,
  content: removeContentAction,
  attribute: removeAttributeAction,
} as const;

/** What each kind is called in the question the browser asks. */
const NOUN = {
  faq: "question",
  content: "section",
  attribute: "item",
} as const;

export function RemoveAboutItemButton({
  listingId,
  itemId,
  kind,
  label,
  compact = false,
}: {
  listingId: number;
  itemId: number;
  kind: keyof typeof ACTIONS;
  /** Shown in the confirmation so it is clear which one is about to go. */
  label: string;
  /** The chip form used inside the amenity lists, where the button sits on one line with a label. */
  compact?: boolean;
}) {
  const [state, formAction, pending] = useActionState<RemoveState>(
    () => ACTIONS[kind](listingId, itemId),
    emptyRemoveState,
  );

  /* Trimmed because a content section's heading can be a sentence, and a confirmation that runs off
     the dialog stops being readable — which defeats the point of naming the item at all. */
  const shown = label.length > 60 ? `${label.slice(0, 60)}…` : label;

  return (
    <form
      action={formAction}
      className={compact ? "contents" : undefined}
      onSubmit={(event) => {
        if (!window.confirm(`Remove the ${NOUN[kind]} “${shown}”? This cannot be undone.`)) {
          event.preventDefault();
        }
      }}
    >
      <button
        type="submit"
        disabled={pending}
        aria-label={`Remove ${NOUN[kind]} ${shown}`}
        className={
          compact
            ? "cursor-pointer rounded-full px-1.5 text-sm font-black text-brand-700 hover:bg-red-50 hover:text-red-700 disabled:cursor-default disabled:opacity-60"
            : "cursor-pointer rounded-full border border-line bg-white px-3 py-1.5 text-xs font-bold text-red-700 hover:border-red-300 hover:bg-red-50 disabled:cursor-default disabled:opacity-60"
        }
      >
        {compact ? (pending ? "…" : "×") : pending ? "Removing..." : "Remove"}
      </button>
      {state.message ? (
        <p role="alert" className="mt-1 text-xs font-medium text-red-700">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
