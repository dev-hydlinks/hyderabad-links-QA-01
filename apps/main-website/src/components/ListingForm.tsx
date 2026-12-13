"use client";

import Link from "next/link";
import { useListingEditor } from "@/components/account/ListingEditor";
import { LockIcon } from "@/components/account/VerifiedFeatures";
import { Field, fieldClass } from "@/components/ui/Field";
import { SearchableSelect } from "@/components/account/SearchableSelect";
import type { Category } from "@/lib/types";

type Props = {
  categories: Category[];
  localities?: { slug: string; name: string }[]; // only when creating
  lockedLocalityName?: string; // only when editing
  /**
   * Whether this listing may name a contact (S0041). Absent when creating, because a listing being
   * created is on the Free plan and the API drops the field either way.
   *
   * The field is still rendered when this is false, with a padlock and no input: the dashboard
   * stopped hiding what a plan does not include, because a feature you cannot see is a feature you
   * cannot want. `listingId` is only needed for that link.
   */
  canSetManagedBy?: boolean;
  listingId?: number;
};

/**
 * The business details fields.
 *
 * The form element and the inputs live here, inside their accordion section; the buttons that
 * submit them live at the foot of the editor, in `ListingEditor`, which also owns the action state
 * and reports what the save answered. The two are joined by the form's id -- see the note there.
 *
 * Values and field errors come from the editor rather than from props, so the one server action
 * feeds both the fields and the action area, and there is no second copy of the state to keep in
 * step.
 */
export function ListingForm({
  categories,
  localities,
  lockedLocalityName,
  canSetManagedBy,
  listingId,
}: Props) {
  const { formId, state, formAction, markDirty, beginSubmit } = useListingEditor();
  const v = state.values;
  const e = state.fieldErrors;
  const aria = (field: string) => ({
    "aria-invalid": e[field] ? true : undefined,
    "aria-describedby": e[field] ? `${field}-error` : undefined,
  });

  return (
    // key: after each save the form re-mounts with exactly what the server returned, so typed text is never lost
    <form
      key={state.rev}
      id={formId}
      action={formAction}
      onSubmit={beginSubmit}
      onChange={markDirty}
      className="grid gap-5 rounded-2xl border border-line bg-white p-6 shadow-[0_8px_28px_#002a3410]"
    >
      {/* Save or Submit, set by whichever button was pressed. Read by the server action; "save" is
          the answer that cannot surprise anybody, so it is the one that is here by default. */}
      <input type="hidden" name="intent" defaultValue="save" />

      <Field id="name" label="Business name" error={e.name}>
        <input id="name" name="name" defaultValue={v.name} required maxLength={120} className={fieldClass} {...aria("name")} />
      </Field>

      {/* Both selectors are typed into, and both accept only an answer that is on the list.

          They were plain `<select>`s. A `<select>` cannot be typed into, so finding one area among
          103 or one trade among 158 meant scrolling a list. The same control has been on
          `/onboarding` since it was built; this is the screen it was missing from, which is the
          screen an owner uses for the rest of the listing's life.

          <b>Autocomplete and select, with no third option.</b> The owner types, matching categories
          or areas appear as the text changes, and they pick one. Matching is case-insensitive and
          looks at the hint as well as the label, so typing "food" finds the trades filed under
          Food. Typing after a choice clears the choice, so the box can never read one thing and
          post another. An unmatched word posts nothing, and `saveListingAction` answers "Choose a
          category from the list" rather than sending anything on.

          `otherLabel` is deliberately not passed here, so there is no "My category is not listed"
          row and no `OTHER_VALUE` to leak. This screen used to record a taxonomy request for
          unmatched text and then refuse the save; it no longer does either. An existing listing
          already has a public address built from its category and its area, so it cannot sit in
          limbo waiting for a new taxonomy row -- and nothing is created automatically, which is the
          rule that matters most: an area invented by whoever signed up last is one the whole
          directory then has to live with. `/onboarding` still offers that path, because a business
          with no listing yet has nothing to lose by waiting. */}
      <Field id="categorySlug" label="What kind of business is it?" error={e.categorySlug}>
        <SearchableSelect
          id="categorySlug"
          name="categorySlug"
          /* Flattened, with the path above it as the hint: the groups a `<select>` showed cannot be
             typed into, and carrying the parent along means typing "food" still finds the trades
             under it. The segment is included when the category has one (S0030). */
          options={categories.flatMap((parent) =>
            parent.children.map((child) => ({
              value: child.slug,
              label: child.name,
              hint: parent.segmentName ? `in ${parent.segmentName} · ${parent.name}` : `in ${parent.name}`,
            })),
          )}
          defaultValue={v.categorySlug ?? ""}
          placeholder="Start typing what you do"
          noMatchText="No matching category found."
          invalid={!!e.categorySlug}
          describedBy={e.categorySlug ? "categorySlug-error" : undefined}
        />
      </Field>

      {localities ? (
        <Field
          id="localitySlug"
          label="Area"
          help="This sets your page address. Changing it moves your page, and the old address keeps working."
          error={e.localitySlug}
        >
          <SearchableSelect
            id="localitySlug"
            name="localitySlug"
            options={localities.map((l) => ({ value: l.slug, label: l.name }))}
            defaultValue={v.localitySlug ?? ""}
            placeholder="Start typing your area"
            noMatchText="No matching area found."
            invalid={!!e.localitySlug}
            describedBy={e.localitySlug ? "localitySlug-error" : undefined}
          />
        </Field>
      ) : (
        /* No area list was passed, so this listing may not move right now -- a listing waiting for
           review or suspended, where the area is part of what a moderator is looking at. It is
           shown rather than hidden, and the reason is the state rather than the rule it used to be:
           a business that has actually moved can now say so, on a draft or on a copy of its live
           listing. */
        <div>
          <p className="text-xs font-black tracking-[0.12em] text-muted uppercase">Area</p>
          <p className="mt-1.5 rounded-lg border border-line bg-brand-50 px-3 py-2.5 text-base font-bold text-ink">
            {lockedLocalityName}
          </p>
          <p className="mt-1.5 text-sm text-muted">
            This is where your business is listed. You can change it while your listing is a draft,
            or by editing your live listing.
          </p>
        </div>
      )}

      <Field id="addressLine" label="Address" help="Needed before you can submit for review." error={e.addressLine}>
        <input
          id="addressLine"
          name="addressLine"
          defaultValue={v.addressLine}
          maxLength={300}
          autoComplete="street-address"
          className={fieldClass}
          {...aria("addressLine")}
        />
      </Field>

      <Field id="pincode" label="Pincode" error={e.pincode}>
        <input
          id="pincode"
          name="pincode"
          defaultValue={v.pincode}
          inputMode="numeric"
          maxLength={6}
          autoComplete="postal-code"
          className={`${fieldClass} sm:max-w-40`}
          {...aria("pincode")}
        />
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          id="phonePrimary"
          label="Phone customers can call"
          help="Leave empty to use the number you signed in with."
          error={e.phonePrimary}
        >
          <input
            id="phonePrimary"
            name="phonePrimary"
            type="tel"
            defaultValue={v.phonePrimary}
            inputMode="numeric"
            className={fieldClass}
            {...aria("phonePrimary")}
          />
        </Field>
        <Field id="phoneWhatsapp" label="WhatsApp number (optional)" error={e.phoneWhatsapp}>
          <input
            id="phoneWhatsapp"
            name="phoneWhatsapp"
            type="tel"
            defaultValue={v.phoneWhatsapp}
            inputMode="numeric"
            className={fieldClass}
            {...aria("phoneWhatsapp")}
          />
        </Field>
      </div>

      <Field id="websiteUrl" label="Website (optional)" error={e.websiteUrl}>
        <input
          id="websiteUrl"
          name="websiteUrl"
          defaultValue={v.websiteUrl}
          inputMode="url"
          maxLength={300}
          placeholder="example.com"
          className={fieldClass}
          {...aria("websiteUrl")}
        />
      </Field>

      {/* The contact person (S0049). Three fields, on every plan, every one of them optional and
          every one typed in: the person a customer should ask for is often not the person who
          registered the business, so neither the name nor the number is inferred from the account.

          Separate from "Business managed by" below, which is a Verified-plan field. The public
          page shows this block when there is a name here and falls back to that line otherwise, so
          a listing never prints two names for the same person. */}
      <fieldset className="grid gap-5 rounded-xl border border-line bg-surface p-4">
        <legend className="px-1 text-sm font-black text-ink">Contact person (optional)</legend>
        <p className="-mt-1 text-[13px] text-muted">
          Who a customer should ask for, and how to reach them. Shown on your public listing page.
        </p>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field id="contactName" label="Name" error={e.contactName}>
            <input
              id="contactName"
              name="contactName"
              defaultValue={v.contactName}
              maxLength={120}
              placeholder="Ravi Kumar"
              className={fieldClass}
              {...aria("contactName")}
            />
          </Field>
          <Field id="contactRole" label="Their role" error={e.contactRole}>
            <input
              id="contactRole"
              name="contactRole"
              defaultValue={v.contactRole}
              maxLength={60}
              placeholder="Manager"
              className={fieldClass}
              {...aria("contactRole")}
            />
          </Field>
        </div>
        <Field
          id="contactPhone"
          label="Their phone number"
          help="A 10-digit Indian mobile number. It can be the same as the business number."
          error={e.contactPhone}
        >
          <input
            id="contactPhone"
            name="contactPhone"
            type="tel"
            defaultValue={v.contactPhone}
            inputMode="numeric"
            className={fieldClass}
            {...aria("contactPhone")}
          />
        </Field>
      </fieldset>

      {/* Who to ask for. A Verified field (S0041): the API ignores a submitted value on a listing
          that may not set one, so this is the screen agreeing with that rather than the control. */}
      {canSetManagedBy ? (
        <Field
          id="managedBy"
          label="Business managed by (optional)"
          help="The person a customer should ask for. Shown on your listing page."
          error={e.managedBy}
        >
          <input
            id="managedBy"
            name="managedBy"
            defaultValue={v.managedBy}
            maxLength={120}
            placeholder="Ravi Kumar"
            className={fieldClass}
            {...aria("managedBy")}
          />
        </Field>
      ) : listingId !== undefined ? (
        <div>
          <p className="flex items-center gap-1.5 text-sm font-bold text-ink">
            <LockIcon className="size-3.5 shrink-0 text-muted" />
            Business managed by
          </p>
          <p className="mt-1 text-[13px] text-muted">
            Tell customers who to ask for. Part of the Verified plan.{" "}
            <Link
              href={`/account/listings/${listingId}/subscription`}
              className="font-black text-brand-700 hover:underline"
            >
              See the plan
            </Link>
            .
          </p>
        </div>
      ) : null}

      <Field
        id="description"
        label="About your business"
        help="At least 20 characters before you submit. What you do, and what makes you a good choice."
        error={e.description}
      >
        <textarea
          id="description"
          name="description"
          defaultValue={v.description}
          rows={5}
          maxLength={2000}
          className={fieldClass}
          {...aria("description")}
        />
      </Field>
    </form>
  );
}
