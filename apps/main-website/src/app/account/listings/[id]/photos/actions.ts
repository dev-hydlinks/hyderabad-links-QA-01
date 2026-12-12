"use server";

import { revalidateEditor } from "@/lib/editor-paths";
import { deleteListingMedia, moveListingMedia, uploadListingMedia } from "@/lib/owner-api";
import type { MediaFormState } from "./form-state";

const KINDS = ["logo", "photo", "video", "award"] as const;
type Kind = (typeof KINDS)[number];

/** Uploads one file. Bind the listing id and the kind from the page. */
export async function uploadMediaAction(
  listingId: number,
  kind: Kind,
  previous: MediaFormState,
  formData: FormData,
): Promise<MediaFormState> {
  const rev = previous.rev + 1;
  const file = formData.get("file");

  if (!(file instanceof File) || file.size === 0) {
    return { rev, message: "Choose a file first." };
  }

  /* An award carries its own heading and the API requires one. Checked here as well so the owner
     is told before the file goes over the wire, and sent for awards only -- the API ignores it for
     the other kinds, so passing it always would be sending a field nothing reads. */
  const label = kind === "award" ? String(formData.get("label") ?? "").trim() : undefined;
  if (kind === "award" && label === "") {
    return { rev, message: "Give this award or certification a heading." };
  }

  const result = await uploadListingMedia(listingId, kind, file, label);
  if (!result.ok) {
    // The API's own wording is shown: it is the side that knows the plan's allowance and what the
    // file actually turned out to be.
    return { rev, message: result.message };
  }

  revalidateEditor(listingId);
  return { rev, success: true, message: kind === "video" ? "Video added." : "Added." };
}

export async function deleteMediaAction(listingId: number, mediaId: number): Promise<MediaFormState> {
  const result = await deleteListingMedia(listingId, mediaId);
  if (!result.ok) {
    return { rev: 0, message: result.message };
  }

  revalidateEditor(listingId);
  return { rev: 0, success: true };
}

/** Moves one photo within its own kind. */
export async function moveMediaAction(
  listingId: number,
  mediaId: number,
  direction: "up" | "down",
): Promise<MediaFormState> {
  const result = await moveListingMedia(listingId, mediaId, direction);
  if (!result.ok) {
    return { rev: 0, message: result.message };
  }

  revalidateEditor(listingId);
  return { rev: 0, success: true };
}
