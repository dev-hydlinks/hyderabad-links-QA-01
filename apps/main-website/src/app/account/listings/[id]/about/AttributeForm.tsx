"use client";

import Link from "next/link";
import { useActionState } from "react";
import { RemoveAboutItemButton } from "@/components/account/RemoveAboutItemButton";
import { LockIcon } from "@/components/account/VerifiedFeatures";
import { addAttributeAction, type AboutState } from "./actions";

const INPUT =
  "w-full rounded-lg border border-line px-3 py-2 text-base outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100";

type Props = {
  listingId: number;
  kind: string;
  heading: string;
  placeholder: string;
  /** Common answers, offered as one-click buttons. Empty for offerings, which are trade-specific. */
  suggestions: string[];
  /**
   * What is on this list now, with ids so each one can be taken off again.
   *
   * This used to be `existing: string[]` and was read only to filter the suggestions, which meant
   * the labels an owner had added were never shown back to them. Adding "Parking" made it vanish:
   * it dropped out of the suggestion row and appeared nowhere else, so the list could be written to
   * and never read — and once it was full, the form said "Remove one to add another" above nothing
   * at all.
   */
  items: { id: number; label: string }[];
  used: number;
  max: number;
};

/**
 * One of the three lists: offerings, languages or amenities.
 *
 * The suggestion buttons are the point of the design. The field is free text, because no fixed
 * list contains every service in Hyderabad — but left entirely free, five businesses write
 * "Telugu", "telugu", "Telugu speaking", "TELUGU" and "Telugu/English", and the labels stop being
 * worth anything to somebody comparing two listings. A one-click common spelling fixes most of
 * that without forbidding anything.
 *
 * Each suggestion is its own submit button carrying its value, so the whole thing works with no
 * client JavaScript.
 *
 * <b>Two things about the markup are load-bearing, and both were bugs.</b>
 *
 * **The suggestion buttons carry `name="suggestion"`, not `name="label"`.** They used to carry
 * `label`, the same name as the text box beside them — so a click submitted *two* `label` entries,
 * the empty box first and the chosen word second. `FormData.get` returns the first, so pressing
 * "+ Parking" sent an empty label and the API answered, correctly, "Enter something." A separate
 * name is what makes the clicked word unambiguous; `addAttributeAction` prefers it.
 *
 * **The chips, with their remove buttons, sit outside the add form.** `RemoveAboutItemButton`
 * renders a `<form>` of its own, and this component's add `<form>` used to wrap the whole card
 * including the chips. A form inside a form is not valid HTML: the parser drops the inner tag, so
 * every "×" became a submit button for the *add* form — it sent an empty label, showed the same
 * "Enter something", and removed nothing. Nesting is the fault, so the fix is to stop nesting,
 * which is also why the card's border is on a `<div>` now and the `<form>` holds only the controls
 * that add.
 */
export function AttributeForm({
  listingId,
  kind,
  heading,
  placeholder,
  suggestions,
  items,
  used,
  max,
}: Props) {
  const [state, formAction, pending] = useActionState<AboutState, FormData>(
    addAttributeAction.bind(null, listingId, kind),
    {},
  );

  /* Nothing allowed at all, which is the Free plan's languages list (S0041). Kept separate from
     `full` because the answer is "upgrade", not "remove one" -- and there is nothing to remove.
     Only the languages list can reach this: offerings and amenities have a flat cap no plan
     changes. */
  const locked = max === 0;
  const full = used >= max;
  const existing = items.map((item) => item.label);
  const unused = suggestions.filter((s) => !existing.includes(s));

  return (
    <div className="rounded-lg border border-line p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-1.5 font-black text-ink">
          {locked ? <LockIcon className="size-3.5 shrink-0 text-muted" /> : null}
          {heading}
        </h3>
        <span className="text-xs text-muted">
          {locked ? "Verified plan" : `${used} of ${max}`}
        </span>
      </div>

      {/* What is on the list, before the ways to add to it. Shown whether or not the list is full,
          because "Remove one to add another" is only actionable next to the ones to remove. */}
      {items.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex items-center gap-1 rounded-full border border-line bg-brand-50 py-1 pr-1 pl-3 text-[13px] font-bold text-brand-800"
            >
              {item.label}
              <RemoveAboutItemButton
                listingId={listingId}
                itemId={item.id}
                kind="attribute"
                label={item.label}
                compact
              />
            </li>
          ))}
        </ul>
      ) : null}

      {locked ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-1.5 text-sm text-muted">
          <span>
            {heading} is part of the Verified plan.{" "}
            <Link
              href={`/account/listings/${listingId}/subscription`}
              className="font-black text-brand-700 hover:underline"
            >
              See the plan
            </Link>
            .
          </span>
        </p>
      ) : full ? (
        <p className="mt-2 text-sm text-muted">
          That is the most we show. Remove one to add another.
        </p>
      ) : (
        <form action={formAction}>
          <div className="mt-3 flex flex-wrap gap-2">
            {/* 80 is ListingAttributes.MaxLabelLength, which matches the nvarchar(80) column. */}
            <input name="label" maxLength={80} placeholder={placeholder} aria-label={heading} className={`${INPUT} flex-1`} />
            <button
              type="submit"
              disabled={pending}
              className="rounded-full bg-brand-700 px-5 py-2 text-sm font-black text-white hover:bg-brand-800 disabled:opacity-60"
            >
              {pending ? "Adding…" : "Add"}
            </button>
          </div>

          {unused.length > 0 ? (
            <div className="mt-3">
              <p className="text-xs font-bold text-muted">Common ones:</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {unused.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="submit"
                    name="suggestion"
                    value={suggestion}
                    disabled={pending}
                    className="rounded-full border border-line px-3 py-1 text-[13px] font-bold text-brand-700 transition hover:border-brand-700 hover:bg-brand-50 disabled:opacity-60"
                  >
                    + {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {state.error ? (
            <p role="alert" className="mt-2 text-sm text-red-700">
              {state.error}
            </p>
          ) : null}
        </form>
      )}
    </div>
  );
}
