"use server";

import { revalidateEditor } from "@/lib/editor-paths";
import {
  addListingAttribute,
  addListingContent,
  addListingFaq,
  deleteListingAttribute,
  deleteListingContent,
  deleteListingFaq,
} from "@/lib/owner-api";
import type { RemoveState } from "./remove-state";

export type AboutState = { error?: string; added?: string };

/* The page these three lists are edited on is `/edit`, not `/about`: about, questions and
   amenities became a section of the listing editor, and `/about` is now a stub that redirects
   there. That correction now lives in `@/lib/editor-paths` along with the second editor address,
   `/account/listings/new/{id}`, so the three screens that had the same bug share one answer. */

/**
 * Adds a FAQ.
 *
 * The allowance is not checked here. The API counts inside the same transaction that inserts the
 * row, with the listing locked first, so two tabs open at once cannot both use the last slot — a
 * check in this action would be a guess that the server then has to make properly anyway.
 */
export async function addFaqAction(
  listingId: number,
  _previous: AboutState,
  formData: FormData,
): Promise<AboutState> {
  const result = await addListingFaq(
    listingId,
    String(formData.get("question") ?? ""),
    String(formData.get("answer") ?? ""),
  );

  if (!result.ok) {
    return { error: Object.values(result.fieldErrors)[0] ?? result.message };
  }

  revalidateEditor(listingId);
  return { added: "question" };
}

/**
 * Removes one question and answer.
 *
 * The result is returned rather than discarded. These three actions existed and were exported but
 * nothing called them, so the editor listed FAQs, content sections and amenities with no way to
 * take any of them back off — an amenity list that told the owner "Remove one to add another" and
 * gave them nothing to press.
 */
export async function removeFaqAction(listingId: number, faqId: number): Promise<RemoveState> {
  const result = await deleteListingFaq(listingId, faqId);
  if (!result.ok) return { message: result.message };

  revalidateEditor(listingId);
  return {};
}

export async function addContentAction(
  listingId: number,
  _previous: AboutState,
  formData: FormData,
): Promise<AboutState> {
  const result = await addListingContent(
    listingId,
    String(formData.get("heading") ?? ""),
    String(formData.get("body") ?? ""),
  );

  if (!result.ok) {
    return { error: Object.values(result.fieldErrors)[0] ?? result.message };
  }

  revalidateEditor(listingId);
  return { added: "section" };
}

export async function removeContentAction(
  listingId: number,
  sectionId: number,
): Promise<RemoveState> {
  const result = await deleteListingContent(listingId, sectionId);
  if (!result.ok) return { message: result.message };

  revalidateEditor(listingId);
  return {};
}

/**
 * Adds one label to a list.
 *
 * The limit and the duplicate check are not repeated here. The API counts inside the transaction
 * that inserts, with the listing locked, so a check in this action would be a guess the server has
 * to make properly anyway — and a guess that two open tabs would get wrong.
 *
 * **Two fields, and `suggestion` wins.** The form has a text box named `label` and a row of
 * one-click buttons named `suggestion`. Both used to be called `label`, which meant a click on
 * "+ Parking" posted two entries — the empty box, then the word — and `FormData.get` returns the
 * first one it finds. So the common path through this form sent an empty label and the owner was
 * told to enter something they had just chosen. A click is a more specific statement of intent
 * than whatever is sitting in the box, so the button's value is read first.
 */
export async function addAttributeAction(
  listingId: number,
  kind: string,
  _previous: AboutState,
  formData: FormData,
): Promise<AboutState> {
  const clicked = String(formData.get("suggestion") ?? "").trim();
  const typed = String(formData.get("label") ?? "");
  const result = await addListingAttribute(listingId, kind, clicked.length > 0 ? clicked : typed);

  if (!result.ok) {
    return { error: Object.values(result.fieldErrors)[0] ?? result.message };
  }

  revalidateEditor(listingId);
  return { added: kind };
}

export async function removeAttributeAction(
  listingId: number,
  attributeId: number,
): Promise<RemoveState> {
  const result = await deleteListingAttribute(listingId, attributeId);
  if (!result.ok) return { message: result.message };

  revalidateEditor(listingId);
  return {};
}
