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
import { OTHER_VALUE } from "@/lib/searchable-other";
import { clearSessionCookies, readTokens } from "@/lib/session";
import type { ListingFormState } from "./form-state";

const FIELDS = ["name", "categorySlug", "localitySlug", "addressLine", "pincode", "phonePrimary", "phoneWhatsapp", "websiteUrl", "managedBy", "contactName", "contactPhone", "contactRole", "description"] as const;


function readInput(formData: FormData): { input: ListingFormInput; values: Record<string, string> } {
  const values: Record<string, string> = {};
  for (const field of FIELDS) values[field] = String(formData.get(field) ?? "");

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

  /* The category and the area must each be something that already exists, chosen from the list.

     The selector posts a slug in a hidden input and clears it the moment the owner types again, so
     an answer that was typed but never chosen arrives here as an empty string. That is the case
     this refuses, by name, before anything is sent on -- the owner sees "Choose a category from the
     list" against the box they left unfinished rather than the API's "Unknown category" against the
     form as a whole.

     Nothing is created and nothing is queued. This screen used to record a taxonomy request for an
     unmatched word and then refuse the save anyway; it no longer does either, because an existing
     listing has a public address built from its category and its area and cannot wait in limbo for
     a new taxonomy row. `/onboarding` still offers that path for a business with no listing yet.

     `OTHER_VALUE` is still refused explicitly, and that is not dead code. The constant is a
     sentinel, not a slug, and it is imported from `lib/searchable-other` rather than from the
     selector component -- that module is `"use client"`, so importing it from there gave this
     server action a client reference instead of the string, the comparison was never true, and
     `__other__` went to the API as an area slug. The editor no longer renders the row that produces
     it, but a stale page still open in a tab, or a hand-made post, can still send it; it must never
     be forwarded as a slug. */
  const fieldErrors: Record<string, string> = {};
  if (values.categorySlug === "" || values.categorySlug === OTHER_VALUE) {
    fieldErrors.categorySlug = "Choose a category from the list.";
  }
  /* Only when the form offered the box. `localities` is null for a listing that may not move right
     now -- one waiting for review, or suspended -- and that form posts no area at all, which is not
     the owner leaving it blank. */
  const areaOffered = formData.has("localitySlug");
  if (areaOffered && (values.localitySlug === "" || values.localitySlug === OTHER_VALUE)) {
    fieldErrors.localitySlug = "Choose an area from the list.";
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
