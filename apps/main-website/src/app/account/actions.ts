"use server";

import { redirect } from "next/navigation";
import {
  createListing,
  discardPendingChanges,
  logoutSession,
  startNewListing,
  startPendingChanges,
  updateListing,
  type ListingFormInput,
  deleteListing,
} from "@/lib/owner-api";
import { suggestTaxonomy } from "@/lib/owner-api";
import { OTHER_VALUE } from "@/lib/searchable-other";
import { clearSessionCookies, readTokens } from "@/lib/session";
import type { ListingFormState } from "./form-state";

const FIELDS = ["name", "categorySlug", "localitySlug", "addressLine", "pincode", "phonePrimary", "phoneWhatsapp", "websiteUrl", "managedBy", "description"] as const;

/* The two text boxes behind "not listed". They are read back into the form's values so that a save
   which could not go through does not also lose what the owner typed, and they are deliberately
   not part of FIELDS: nothing on the listing itself is called `categoryOther`, and they must never
   reach `ListingFormInput`. */
const OTHER_FIELDS = ["categoryOther", "localityOther"] as const;

/**
 * Records a request for an area or a category that is not in the directory, and words the answer.
 *
 * Three outcomes, which are genuinely different things rather than one sentence with a name in it:
 * it already exists under another name, so there is nothing to wait for and the owner should search
 * again; it is now in the queue; or the API refused it, in which case its own message is the useful
 * one. This mirrors `onboarding/actions.ts`, which has worked this way since it was written -- the
 * listing editor simply had no "not listed" to record.
 *
 * Either way the owner still has to choose something that exists before the save can go through,
 * and the message says so. A form that quietly records a request and then refuses without
 * explaining is the worst of both.
 */
async function recordRequest(
  kind: "locality" | "category",
  name: string,
  word: string,
): Promise<string> {
  const result = await suggestTaxonomy({ kind, name });

  if (!result.ok) {
    return (
      result.fieldErrors.name ??
      `We could not record "${name}": ${result.message} Choose the nearest ${word} for now.`
    );
  }

  if (result.data.status === "already_exists" && result.data.existingName) {
    return `We already have that ${word}, under the name "${result.data.existingName}". Search for it in the list above.`;
  }

  return `Thank you \u2014 we have your request for "${name}" and it is with our team. Choose the nearest ${word} for now; we will move your listing once it is added.`;
}

function readInput(formData: FormData): { input: ListingFormInput; values: Record<string, string> } {
  const values: Record<string, string> = {};
  for (const field of FIELDS) values[field] = String(formData.get(field) ?? "");
  for (const field of OTHER_FIELDS) values[field] = String(formData.get(field) ?? "");

  /* Which of the two buttons was pressed, carried in the submitting button's own value -- plain
     HTML, so there is no second action to keep in step with the first. Anything that is not
     "submit" is a save, which is the answer that cannot surprise anybody. */
  const submitForReview = formData.get("intent") === "submit";

  return { input: { ...(values as unknown as ListingFormInput), submitForReview }, values };
}

/** Creates (listingId null) or updates a listing. Bind the id from the page: saveListingAction.bind(null, id). */
export async function saveListingAction(listingId: number | null, previous: ListingFormState, formData: FormData): Promise<ListingFormState> {
  const { input, values } = readInput(formData);
  const rev = previous.rev + 1;

  /* "Not listed" is answered here and never sent on.

     `OTHER_VALUE` is a sentinel, not a slug. It is compared against the value read from the form,
     and it is imported from `lib/searchable-other` rather than from the selector component: that
     module is `"use client"`, so importing the constant from it gave this server action a client
     reference instead of the string, the comparison was never true, and `__other__` went to the
     API as an area slug. The API answered "Unknown area", which is the wrong message in the wrong
     place. The constant lives in a plain module so both sides get the same string.

     Nothing is saved on this path. The request is recorded, the owner is told which of the three
     things happened, and they still have to choose something that exists -- a listing filed under
     a category that does not exist yet has no address to live at. */
  const fieldErrors: Record<string, string> = {};
  if (values.categorySlug === OTHER_VALUE) {
    fieldErrors.categorySlug = values.categoryOther
      ? await recordRequest("category", values.categoryOther, "category")
      : "Tell us what your business does.";
  }
  if (values.localitySlug === OTHER_VALUE) {
    fieldErrors.localitySlug = values.localityOther
      ? await recordRequest("locality", values.localityOther, "area")
      : "Tell us the name of your area.";
  }
  if (Object.keys(fieldErrors).length > 0) {
    return { rev, values, message: "Please fix the fields marked below.", fieldErrors };
  }

  const result = listingId === null ? await createListing(input) : await updateListing(listingId, input);
  if (!result.ok) return { rev, values, message: result.message, fieldErrors: result.fieldErrors };

  /* What happened, in the owner's words, decided by what the API says it did rather than by what
     was asked for.

     An edit to a published listing is made on a staged copy (S0034), so the row that comes back is
     that copy: `stagedForListingId` is set, the public page has not changed, and the two outcomes
     to tell apart are "saved privately" and "sent for review". A draft is written straight through
     and has its own two. "Changes saved" over a page that did not change is how somebody ends up
     pressing Save six times. */
  const submitted = input.submitForReview === true;
  const isStagedCopy = (result.data.stagedForListingId ?? null) !== null;
  const message = isStagedCopy
    ? submitted
      ? "Sent for review. Your listing stays on the site as it is until we approve the changes."
      : "Saved. Only you can see these changes \u2014 your listing is still on the site as it was. Press Submit when you want us to review them."
    : submitted
      ? "Sent for review. We will show it on the site once it is approved."
      : "Changes saved. It is still a draft until you press Submit.";

  /* A new business does not go back into the blank form it was just filled in from.
     Saved: straight on to the editor for the listing that now exists, where the four sections that
     need a listing to attach to are live and the same two buttons are at the foot of the page.
     `created=1` is what makes it say so. This replaced a "Saved -- what to do next" page listing
     links to the five screens that are sections of the editor now; it was a stop between the owner
     and the work, and the work is one click further on either way.
     Submitted: the listings page, which already has the "we will show it once approved" banner. */
  if (listingId === null) {
    redirect(
      submitted
        ? "/account/listings?submitted=1"
        : `/account/listings/${result.data.id}/edit?created=1`,
    );
  }
  /* Submitting a draft ends the creation workflow, so it ends on the listings page -- the same
     place the create-from-blank path above goes, and where the "we will show it once approved"
     banner already lives. Until now this returned a success message and left the owner sitting in
     the editor of a listing they had just finished with.

     A staged copy is deliberately excluded. That is an edit to a listing already on the site, and
     its message says something the listings page does not: the public page has not changed and
     stays as it is until the change is approved. Sending them away would lose that. */
  if (submitted && !isStagedCopy) {
    redirect("/account/listings?submitted=1");
  }

  return { rev, values, success: true, message, fieldErrors: {} };
}


/**
 * Throws away a staged edit, so the listing goes back to being only what is published.
 *
 * <b>It must not land on the published listing's editor.</b> That address now makes a staged copy
 * if there is not one -- that is what removing the intermediate screen means -- so sending a
 * discard there would have created a fresh copy in the same breath as throwing one away, and the
 * owner would have watched the button do nothing. It goes to My Listings instead, which is the
 * page that can actually show the outcome: the card loses its "changes waiting" banner and reads
 * as a listing with nothing outstanding, which is exactly what has just become true.
 *
 * A failure keeps the owner on the copy they were editing, because it still exists.
 */
export async function discardChangesAction(listingId: number): Promise<void> {
  const result = await discardPendingChanges(listingId);
  redirect(
    result.ok
      ? `/account/listings?done=${encodeURIComponent(
          "Those changes are gone. Your listing on the site is unchanged.",
        )}`
      : `/account/listings/${listingId}/edit?error=${encodeURIComponent(result.message)}`,
  );
}

/**
 * Starts editing a listing that is on the site, and takes the owner to the copy.
 *
 * The copy is a complete listing of its own (S0034), so from there every section is editable and
 * nothing they do reaches the public page until it is approved. Idempotent on the API's side, so a
 * double click lands on the same copy rather than making two.
 */
export async function startChangesAction(listingId: number): Promise<void> {
  const result = await startPendingChanges(listingId);
  redirect(
    result.ok
      ? `/account/listings/${result.data.id}/edit?editing=1`
      : `/account/listings/${listingId}/edit?error=${encodeURIComponent(result.message)}`,
  );
}

/**
 * Starts a new listing and takes the owner straight into the editor.
 *
 * A listing row exists from this moment, which is what makes all five sections usable before
 * anything is saved -- a photo, an opening time and a question all belong to a listing. It is a
 * draft nobody else can see, and pressing the button twice returns the same one.
 */
export async function startNewListingAction(): Promise<void> {
  const result = await startNewListing();
  redirect(
    result.ok
      /* The creation workflow has an address of its own. The editor is the same screen either way,
         but under /account/listings/new the sidebar marks Add New Listing rather than My Listings
         -- which is what pressing Start was doing before, because the editor's old path had
         /account/listings as its only prefix in that list. */
      ? `/account/listings/new/${result.data.id}?started=1`
      : `/account/listings?error=${encodeURIComponent(result.message)}`,
  );
}

/**
 * Deletes one of the owner's listings and comes back to the list with the outcome.
 *
 * The id is bound by the card that rendered it, but nothing here trusts that: the API establishes
 * ownership from the token and answers 404 for a listing that is not the caller's, so a tampered
 * form reaches nothing. Pressing twice is safe for the same reason -- the second answers 404.
 */
export async function deleteListingAction(listingId: number): Promise<void> {
  const result = await deleteListing(listingId);
  redirect(
    result.ok
      ? `/account/listings?done=${encodeURIComponent(result.data.message)}`
      : `/account/listings?error=${encodeURIComponent(result.message)}`,
  );
}

export async function signOutAction(): Promise<void> {
  const { refresh } = await readTokens();
  if (refresh) await logoutSession(refresh);
  await clearSessionCookies();
  redirect("/");
}
