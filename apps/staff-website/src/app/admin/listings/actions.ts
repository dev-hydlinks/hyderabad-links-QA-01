"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  adminLogout,
  approveListing,
  correctListing,
  reinstateListing,
  rejectListing,
  sendListingAlert,
  suspendListing,
} from "@/lib/admin-api";
import { pagesAffectedBy, revalidatePublicPages } from "@/lib/revalidate";
import { type StaffSurface, bothModerationPaths, moderationPath } from "@/lib/staff-surface";
import { clearSessionCookies, readTokens } from "@/lib/session";
import type { AlertState } from "./alert-state";
import type { CorrectionState } from "./correction-state";
import type { DecisionState } from "./decision-state";

/**
 * Approves or rejects one listing. The pressed button says which ("intent"), and the API decides
 * whether this admin may do it: these actions never check permissions themselves, because a server
 * action is just another caller.
 */
export async function decideAction(
  surface: StaffSurface,
  listingId: number,
  _previous: DecisionState,
  formData: FormData,
): Promise<DecisionState> {
  const intent = String(formData.get("intent") ?? "");
  const reason = String(formData.get("reason") ?? "");

  const result = intent === "approve" ? await approveListing(listingId) : await rejectListing(listingId, reason);

  if (!result.ok) {
    return { error: result.message, reason };
  }

  // The listing just appeared on (or disappeared from) the public site: refresh those pages now
  // rather than leaving a visitor to wait out the public site's cache window.
  await revalidatePublicPages(pagesAffectedBy(result.data));

  /* The queue changed on BOTH surfaces: they are separate cache entries over the same rows, and
     revalidating only the one the moderator used leaves the other showing a listing as still
     waiting after somebody has decided it. The redirect goes back to the surface they are on. */
  for (const path of bothModerationPaths()) revalidatePath(path);
  redirect(
    `${moderationPath(surface)}?decided=${intent === "approve" ? "approved" : "rejected"}`,
  );
}

/**
 * Takes a live listing off the site, or puts a suspended one back. Same shape as decideAction:
 * the pressed button says which, and the API decides whether this admin may do it.
 */
export async function liveStatusAction(
  surface: StaffSurface,
  listingId: number,
  _previous: DecisionState,
  formData: FormData,
): Promise<DecisionState> {
  const suspending = formData.get("intent") === "suspend";
  const reason = String(formData.get("reason") ?? "");

  if (suspending && reason.trim() === "") {
    return { error: "Say why it is being suspended. The owner sees this.", reason };
  }

  const result = suspending ? await suspendListing(listingId, reason) : await reinstateListing(listingId);
  if (!result.ok) {
    return { error: Object.values(result.fieldErrors)[0] ?? result.message, reason };
  }

  // It has just left or rejoined the public site, so refresh those pages now.
  await revalidatePublicPages(pagesAffectedBy(result.data));
  for (const path of bothModerationPaths()) revalidatePath(path);
  for (const path of bothModerationPaths("/" + listingId)) revalidatePath(path);
  redirect(
    moderationPath(surface, "/" + listingId) +
      "?live=" +
      (suspending ? "suspended" : "reinstated"),
  );
}

export async function signOutAction(): Promise<void> {
  const { refresh } = await readTokens("admin");
  if (refresh) await adminLogout(refresh);
  await clearSessionCookies("admin");
  redirect("/login");
}

/**
 * Asks the owner to correct something, leaving the listing where it is.
 *
 * This is the proportionate tool that was missing. Before it, the only thing an admin could do
 * about a wrong phone number on a live listing was suspend the business — which punishes a customer
 * looking for them far more than it does the owner who mistyped a digit.
 *
 * Like every action here, it checks nothing itself: the API decides whether this admin holds
 * listings.alert, and validates the reason and the message.
 */
export async function sendAlertAction(
  listingId: number,
  _previous: AlertState,
  formData: FormData,
): Promise<AlertState> {
  const reason = String(formData.get("reason") ?? "");
  const message = String(formData.get("message") ?? "");

  const result = await sendListingAlert(listingId, reason, message);
  if (!result.ok) {
    // The field error first: "Say what needs changing, in at least 10 characters" is more use than
    // "One or more validation errors occurred".
    return { error: Object.values(result.fieldErrors)[0] ?? result.message, reason, message };
  }

  // The listing page lists what has already been asked for, so staff can see it without
  // resending -- on both surfaces, because both show the same list.
  for (const path of bothModerationPaths("/" + listingId)) revalidatePath(path);
  return { sent: true };
}

/**
 * Corrects the details of a listing that is already on the site.
 *
 * The proportionate tool beside the other two. Asking the owner to fix it is right when the owner
 * is the one who knows; suspending is right when the listing should not be up. Neither of those
 * helps when a moderator is looking at a transposed digit in a phone number with the business on
 * the other end of the line.
 *
 * Like every action here it checks nothing itself: the API decides whether this admin holds
 * `listings.edit.moderated`, validates each field, and refuses to touch a name, a status or what
 * the Verified plan sells however this form is submitted.
 *
 * An empty box means "clear this", not "leave it alone" -- the form is prefilled from what is
 * stored, so a box somebody emptied was emptied on purpose. The phone number is the exception the
 * API enforces: a listing without one is a listing nobody can reach.
 */
export async function correctListingAction(
  listingId: number,
  previous: CorrectionState,
  formData: FormData,
): Promise<CorrectionState> {
  const text = (field: string) => String(formData.get(field) ?? "").trim();

  const result = await correctListing(listingId, {
    description: text("description"),
    addressLine: text("addressLine"),
    pincode: text("pincode"),
    phonePrimary: text("phonePrimary"),
    phoneWhatsapp: text("phoneWhatsapp"),
    websiteUrl: text("websiteUrl"),
    categorySlug: text("categorySlug"),
  });

  if (!result.ok) {
    // The field error first: "Enter a valid phone number" is more use than "One or more
    // validation errors occurred".
    return { error: Object.values(result.fieldErrors)[0] ?? result.message };
  }

  /* The public pages that now show something different, refreshed at once rather than left to the
     public site's own 60-second window. `pagesAffectedBy` works out which ones from the listing
     itself, so a category correction refreshes both the old and the new page it belongs on. */
  await revalidatePublicPages(pagesAffectedBy(result.data));

  for (const path of bothModerationPaths()) revalidatePath(path);
  for (const path of bothModerationPaths("/" + listingId)) revalidatePath(path);
  return { saved: true, rev: (previous.rev ?? 0) + 1 };
}
