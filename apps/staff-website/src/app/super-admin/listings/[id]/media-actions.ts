"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  deleteListingMedia,
  getListing,
  moveListingMedia,
  setListingMediaHidden,
  setListingMediaLabel,
  uploadListingMedia,
} from "@/lib/super-admin-api";
import { pagesAffectedBy, revalidatePublicPages } from "@/lib/revalidate";
import {
  describeFileProblem,
  sniff,
  wrongTypeMessage,
  type ListingMediaKind,
} from "@/lib/media-limits";

/**
 * Server actions behind the staff media screen.
 *
 * None of them checks a permission. The API checks `listings.edit` against a super-admin token on
 * every one of these calls, and a server action is just another caller — a check here would be a
 * second opinion, not a control. The same reasoning as `facilities-actions.ts`.
 *
 * All of them refresh the listing's own public page. A photo is the first thing a visitor looks at,
 * so one that stayed for a minute after being hidden would have staff pressing the button twice —
 * and if the reason for hiding it was a complaint, that minute is the whole problem.
 */

async function refreshPublicPages(listingId: number): Promise<void> {
  const listing = await getListing(listingId);
  if (listing.ok) {
    await revalidatePublicPages(pagesAffectedBy(listing.data));
  }
}

async function done(listingId: number, message: string): Promise<never> {
  await refreshPublicPages(listingId);
  const path = `/super-admin/listings/${listingId}/media`;
  revalidatePath(path);
  redirect(`${path}?done=${encodeURIComponent(message)}`);
}

function fail(listingId: number, message: string): never {
  redirect(`/super-admin/listings/${listingId}/media?error=${encodeURIComponent(message)}`);
}

/** The kinds the form may send, named here so a hand-made post cannot invent one. */
const KINDS: Record<string, string> = {
  logo: "logo",
  photo: "banner",
  video: "video",
  award: "award",
};

/**
 * Uploads one file.
 *
 * The file is passed straight through as `FormData` rather than read into memory here: the API is
 * the thing that sniffs the first bytes to decide what the file actually is, and re-encoding it on
 * the way would be work done twice to arrive at the same answer.
 *
 * An award's heading travels with it. The API requires one for an award and ignores it otherwise,
 * so this does not duplicate that rule — it only passes the field along.
 */
export async function uploadMediaAction(listingId: number, formData: FormData): Promise<void> {
  const kind = String(formData.get("kind") ?? "");
  if (!(kind in KINDS)) fail(listingId, "Choose what kind of file this is.");

  const file = formData.get("file");
  if (!(file instanceof File)) fail(listingId, "Choose a file to upload.");

  /* Size and format, checked here as well as in the API.
  
     The API is still the control -- it re-reads the bytes and walks the container, and it is the
     only side that knows the storage budget. This exists so a staff member who picks a 4 MB photo
     is told in the browser instead of after the upload, and so the file does not travel twice. */
  const checkedKind = kind as ListingMediaKind;
  const problem = describeFileProblem(file, checkedKind);
  if (problem) fail(listingId, problem);

  // The signature, from the bytes that arrived rather than from the name they arrived under.
  const sniffed = sniff(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  const wantsVideo = checkedKind === "video";
  if (sniffed === null || (wantsVideo ? sniffed !== "video/mp4" : sniffed === "video/mp4")) {
    fail(listingId, wrongTypeMessage(checkedKind));
  }

  const outgoing = new FormData();
  outgoing.set("kind", kind);
  outgoing.set("file", file, file.name);
  const label = String(formData.get("label") ?? "").trim();
  if (label.length > 0) outgoing.set("label", label);

  const result = await uploadListingMedia(listingId, outgoing);
  if (!result.ok) fail(listingId, result.message);

  await done(listingId, `${KINDS[kind]} added.`);
}

/** Moves one file one place earlier or later among its own kind. */
export async function moveMediaAction(
  listingId: number,
  mediaId: number,
  direction: "up" | "down",
): Promise<void> {
  const result = await moveListingMedia(listingId, mediaId, direction);
  if (!result.ok) fail(listingId, result.message);
  await done(listingId, "Order changed.");
}

/**
 * Takes one file off the public page, or puts it back.
 *
 * `hidden` is read from the form rather than toggled from what this screen last saw: two staff
 * members on the same listing would otherwise each flip the other's change, and the one who pressed
 * second would be told the opposite of what happened.
 */
export async function setMediaHiddenAction(
  listingId: number,
  mediaId: number,
  hidden: boolean,
): Promise<void> {
  const result = await setListingMediaHidden(listingId, mediaId, hidden);
  if (!result.ok) fail(listingId, result.message);
  await done(listingId, hidden ? "Taken off the public page." : "Back on the public page.");
}

/** Corrects an award's heading. */
export async function relabelMediaAction(
  listingId: number,
  mediaId: number,
  formData: FormData,
): Promise<void> {
  const label = String(formData.get("label") ?? "").trim();
  if (label.length === 0) fail(listingId, "Give this award or certification a heading.");

  const result = await setListingMediaLabel(listingId, mediaId, label);
  if (!result.ok) fail(listingId, result.message);
  await done(listingId, "Heading saved.");
}

/**
 * Removes one file for good.
 *
 * The bytes go with it, unless a staged copy of this listing is still serving the same file — the
 * API decides that, because it is the side that can see both rows. Hiding is the reversible option
 * and the screen offers it first.
 */
export async function deleteMediaAction(listingId: number, mediaId: number): Promise<void> {
  const result = await deleteListingMedia(listingId, mediaId);
  if (!result.ok) fail(listingId, result.message);
  await done(listingId, "Deleted.");
}
