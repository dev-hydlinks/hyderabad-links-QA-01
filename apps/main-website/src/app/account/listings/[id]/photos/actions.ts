"use server";

import { revalidateEditor } from "@/lib/editor-paths";
import { deleteListingMedia, moveListingMedia, uploadListingMedia } from "@/lib/owner-api";
import { describeFileProblem, sniff, wrongTypeMessage } from "@/lib/media-limits";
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

  if (!(file instanceof File)) {
    return { rev, message: "Choose a file first." };
  }

  /* The limits again, on the server this time.
  
     This runs in the Next.js server, not in the browser, so it cannot be skipped by editing the
     page -- but it is still not the control either: the browser talks to this server, and anything
     can talk to this server. It is here because the alternative is sending a 3 MB file to the API
     to be refused, which costs the owner the upload and costs us the request. The API re-reads the
     bytes and re-walks the container, and that is the check that decides.

     `file.size` is trustworthy here in a way it is not in the browser: the File has already been
     received, so this is the length of what actually arrived. */
  const problem = describeFileProblem(file, kind);
  if (problem) {
    return { rev, message: problem };
  }

  // The signature, from the bytes that arrived rather than from the name they arrived under.
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const sniffed = sniff(head);
  const expected = kind === "video" ? "video/mp4" : null;
  if (sniffed === null || (expected ? sniffed !== expected : sniffed === "video/mp4")) {
    return { rev, message: wrongTypeMessage(kind) };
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
