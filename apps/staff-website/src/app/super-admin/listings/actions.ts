"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  archiveListing,
  createListing,
  deleteListing,
  featureListing,
  getListing,
  sendListingAlert,
  unfeatureListing,
  updateListing,
  type ListingFormInput,
} from "@/lib/super-admin-api";
import { pagesAffectedBy, revalidatePublicPages } from "@/lib/revalidate";
import type { AlertState, ListingFormState } from "./form-state";

/**
 * Server actions for the listing screens. None of them checks a permission: the API checks
 * listings.create / listings.edit / listings.delete on every call, against a super-admin token,
 * and a server action is just another caller.
 */
const FIELDS = [
  "name",
  "categorySlug",
  "localitySlug",
  "addressLine",
  "pincode",
  "phonePrimary",
  "phoneWhatsapp",
  "websiteUrl",
  "description",
  "managedBy",
] as const;

function readInput(formData: FormData): { input: ListingFormInput; values: Record<string, string> } {
  const values: Record<string, string> = {};
  for (const field of FIELDS) values[field] = String(formData.get(field) ?? "");
  return { input: values as unknown as ListingFormInput, values };
}

/**
 * Adds a listing (listingId null) or saves changes to one. Bind the id from the page:
 * saveListingAction.bind(null, id).
 */
export async function saveListingAction(
  listingId: number | null,
  previous: ListingFormState,
  formData: FormData,
): Promise<ListingFormState> {
  const { input, values } = readInput(formData);
  const rev = previous.rev + 1;

  const result = listingId === null ? await createListing(input) : await updateListing(listingId, input);
  if (!result.ok) {
    return { rev, values, message: result.message, fieldErrors: result.fieldErrors };
  }

  // A new listing from here is live at once, and an edit can change what a public page shows.
  if (result.data.status === "active") {
    await revalidatePublicPages(pagesAffectedBy(result.data));
  }
  revalidatePath("/super-admin/listings");

  if (listingId === null) redirect(`/super-admin/listings/${result.data.id}?added=1`);
  return { rev, values, success: true, message: "Changes saved.", fieldErrors: {} };
}

/** Takes a listing off the public site, keeping its photos, enquiries, reviews and payments. */
export async function archiveListingAction(listingId: number, formData: FormData): Promise<void> {
  /* Archive is only offered from the listing's own page, which puts the paths in the form, so the
     fallback read inside `readPublicPaths` is not expected to run here. It is awaited rather than
     assumed: the listing still exists either way, so a null simply costs the immediate refresh. */
  const listing = await readPublicPaths(formData, listingId);
  const result = await archiveListing(listingId);

  if (!result.ok) {
    redirect(`/super-admin/listings/${listingId}?error=${encodeURIComponent(result.message)}`);
  }

  // It has just left the public site, so refresh the pages that were showing it.
  if (listing) await revalidatePublicPages(pagesAffectedBy(listing));
  revalidatePath("/super-admin/listings");
  redirect(`/super-admin/listings/${listingId}?done=${encodeURIComponent("Archived. It is off the public site.")}`);
}

/**
 * Removes a listing outright, from the listing's own page or from a row of the Listings table.
 *
 * <b>Two confirmations, because there are two deletions.</b> A listing nothing financial points at
 * is confirmed once, by name. One carrying a Verified subscription or a payment is confirmed with
 * the warning that says so, and that dialog is what posts `acknowledgeFinancialHistory` -- without
 * it the API refuses the delete with a 409 and its counts, exactly as it always did. The records
 * themselves are never erased: the API copies each subscription period into
 * `dbo.retained_subscriptions` and lifts every payment row out of the cascade first (S0046).
 *
 * <b>Authorisation is not checked here, and that is deliberate.</b> The API checks
 * `listings.delete` against a *super-admin* token on every call, which an admin, staff, owner or
 * customer token cannot satisfy — an admin token fails audience validation before the handler
 * runs. A server action is just another caller of that endpoint, so a request forged against this
 * action reaches the same refusal. Hiding the button is presentation; the API is the control
 * (CLAUDE.md).
 *
 * <b>The public paths.</b> The listing is gone by the time the public site is refreshed, so its
 * addresses have to be known first. From the detail page they travel with the form, because the
 * page already has them. The table does not — `ListingRow` carries the locality's *name*, not the
 * slugs that form a URL — so there they are read back with one `getListing` call before the
 * delete. That read is not allowed to stop the deletion: if it fails, the delete still happens and
 * the public pages catch up inside their own five-minute window instead of at once.
 *
 * <b>Where it goes afterwards.</b> Back to the table, with `returnTo` preserving the search, filter
 * and page so a deletion does not lose your place in a list of hundreds — the same rule
 * `setFeaturedAction` follows, and with the same open-redirect guard. Never back to the deleted
 * listing's own page, which would now 404.
 */
export async function deleteListingAction(listingId: number, formData: FormData): Promise<void> {
  const returnTo = safeReturnTo(formData, "/super-admin/listings");
  const joiner = returnTo.includes("?") ? "&" : "?";

  const listing = await readPublicPaths(formData, listingId);

  /* The form says whether the person was shown the stronger warning and went ahead anyway. It is
     the acknowledgement the API asks for on a listing that carries a subscription or a payment, and
     it is only that: the API checks `listings.delete` against a super-admin token whatever this
     field says, so a forged post gains nothing but the same refusal. A listing with no financial
     history is deleted without it. */
  const acknowledged = formData.get("acknowledgeFinancialHistory") === "true";
  const result = await deleteListing(listingId, acknowledged);

  if (!result.ok) {
    /* 404 means somebody has already deleted it — two tabs, or a second click that got past the
       disabled button. Said plainly rather than as "Something went wrong", because nothing did:
       the listing is gone, which is what was being asked for. */
    const message =
      result.status === 404
        ? "That listing is already gone. Somebody may have deleted it already."
        : result.message;
    redirect(`${returnTo}${joiner}error=${encodeURIComponent(message)}`);
  }

  if (listing) await revalidatePublicPages(pagesAffectedBy(listing));
  revalidatePath("/super-admin/listings");
  revalidatePath(`/super-admin/listings/${listingId}`);
  redirect(`${returnTo}${joiner}done=${encodeURIComponent("Deleted.")}`);
}

/** The listing's public addresses: from the form where the page has them, else read back once. */
async function readPublicPaths(
  formData: FormData,
  listingId: number,
): Promise<{
  url: string | null;
  citySlug: string;
  localitySlug: string;
  categorySlug: string | null;
} | null> {
  const citySlug = String(formData.get("citySlug") ?? "");
  if (citySlug !== "") {
    return {
      url: (formData.get("url") as string) || null,
      citySlug,
      localitySlug: String(formData.get("localitySlug") ?? ""),
      categorySlug: (formData.get("categorySlug") as string) || null,
    };
  }

  const detail = await getListing(listingId);
  return detail.ok
    ? {
        url: detail.data.url,
        citySlug: detail.data.citySlug,
        localitySlug: detail.data.localitySlug,
        categorySlug: detail.data.categorySlug,
      }
    : null;
}

/**
 * A `returnTo` read from a form is caller-supplied, so only a path on this site is accepted.
 * Following an arbitrary one would be an open redirect.
 */
function safeReturnTo(formData: FormData, fallback: string): string {
  const raw = String(formData.get("returnTo") ?? "");
  return raw.startsWith("/") && !raw.startsWith("//") ? raw : fallback;
}

/**
 * Asks the owner to correct something, leaving the listing where it is.
 *
 * A super admin can also just edit the listing themselves, and often should. This exists for the
 * cases where they should not: a phone number or an address can only really be confirmed by the
 * business, and quietly rewriting one on their behalf is how a directory ends up confidently wrong.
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
    return { error: Object.values(result.fieldErrors)[0] ?? result.message, reason, message };
  }

  revalidatePath("/super-admin/listings/" + listingId);
  return { sent: true };
}

/**
 * Puts a listing on the homepage Featured shelf, or takes it off.
 *
 * The public homepage is revalidated either way, because that is the page the change is for: the
 * shelf would otherwise be correct in this panel and stale for every visitor until the cache
 * window ran out.
 */
export async function setFeaturedAction(listingId: number, formData: FormData): Promise<void> {
  const featuring = formData.get("intent") === "feature";

  /* Where to go back to. The same control appears on the listings list, on a listing page and on
     the Featured page, and sending someone from the list to a detail page every time they toggled
     one row would make curating a shelf of eight a tour of eight pages. Only a path within this
     site is accepted: a returnTo read from the form is caller-supplied, and following an arbitrary
     one would be an open redirect. */
  const raw = String(formData.get("returnTo") ?? "");
  const returnTo = raw.startsWith("/") && !raw.startsWith("//") ? raw : `/super-admin/listings/${listingId}`;
  const joiner = returnTo.includes("?") ? "&" : "?";

  const result = featuring ? await featureListing(listingId) : await unfeatureListing(listingId);

  if (!result.ok) {
    // A full shelf and a listing that is not live are both refused with a reason worth reading.
    redirect(`${returnTo}${joiner}error=${encodeURIComponent(result.message)}`);
  }

  await revalidatePublicPages(["/"]);
  revalidatePath("/super-admin/listings");
  revalidatePath("/super-admin/listings/" + listingId);
  revalidatePath("/super-admin/featured");
  redirect(
    `${returnTo}${joiner}done=${encodeURIComponent(
      featuring ? "On the homepage Featured shelf." : "Off the Featured shelf.",
    )}`,
  );
}
