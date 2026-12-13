"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  addScrollingText,
  deleteScrollingText,
  removeCategoryIcon,
  setCategoryIcon,
  setCategoryPopular,
  setCategorySortOrder,
  setScrollingTextActive,
  updateScrollingText,
  uploadCategoryIcon,
} from "@/lib/admin-api";
import { MAX_CATEGORY_ICON_BYTES, describeFileProblem, tooBig } from "@/lib/media-limits";
import { revalidatePublicPages } from "@/lib/revalidate";
import { type StaffSurface, bothSurfacePaths, sectionPath } from "@/lib/staff-surface";

/**
 * Every action here revalidates the public homepage. Both of these are rendered *into* that page
 * rather than read per request, so without it a change would sit invisible until the cache expired
 * — which is the thing that makes a curation screen feel broken.
 */
async function back(surface: StaffSurface, section: string, message: string): Promise<never> {
  await revalidatePublicPages(["/"]);
  /* Both mounts, not just the one that was posted to: these screens are rendered at
     /admin/homepage/... and /super-admin/homepage/..., and they are separate cache entries for the
     same rows. Revalidating only the caller's leaves the other surface showing the old order. */
  for (const path of bothSurfacePaths(section)) revalidatePath(path);
  redirect(`${sectionPath(surface, section)}?done=${encodeURIComponent(message)}`);
}

function fail(surface: StaffSurface, section: string, message: string): never {
  redirect(`${sectionPath(surface, section)}?error=${encodeURIComponent(message)}`);
}

export async function togglePopularAction(
  surface: StaffSurface,
  id: number,
  isPopular: boolean,
): Promise<void> {
  const result = await setCategoryPopular(id, isPopular);
  if (!result.ok) fail(surface, "/homepage/popular-categories", result.message);

  await back(
    surface,
    "/homepage/popular-categories",
    isPopular ? "Added to the homepage." : "Removed from the homepage.",
  );
}

export async function moveCategoryAction(
  surface: StaffSurface,
  formData: FormData,
): Promise<void> {
  const id = Number.parseInt(String(formData.get("id") ?? ""), 10);
  const sortOrder = Number.parseInt(String(formData.get("sortOrder") ?? ""), 10);
  if (!Number.isSafeInteger(id) || !Number.isSafeInteger(sortOrder)) {
    fail(surface, "/homepage/popular-categories", "That position is not a number.");
  }

  const result = await setCategorySortOrder(id, sortOrder);
  if (!result.ok) fail(surface, "/homepage/popular-categories", result.message);

  await back(surface, "/homepage/popular-categories", "Order saved.");
}

/**
 * Hands a category back to its automatic default icon.
 *
 * Sends a blank `iconKey` deliberately, not an absent one: the API reads a blank field as "take the
 * chosen name off" and a missing one as "leave it alone". What is left is the default for the
 * category's slug, which `@hl/category-icons` resolves with no stored value at all.
 *
 * This is all that remains of the forty-one-radio picker. Choosing between forty-one drawings by
 * name was the part staff could not use; falling back to the right one automatically is the part
 * that was worth keeping, and this is the button that asks for it.
 */
export async function useDefaultIconAction(
  surface: StaffSurface,
  categoryId: number,
): Promise<void> {
  const result = await setCategoryIcon(categoryId, "");
  if (!result.ok) fail(surface, "/homepage/popular-categories", result.message);

  await back(surface, "/homepage/popular-categories", "Back to the default icon.");
}

/**
 * Uploads an image to be this category's icon.
 *
 * The file is checked here as well as in the browser and again in the API, and the three are not
 * redundant: the browser's check is a courtesy that anybody can skip, this one runs on the server
 * but reads only what the `File` object reports, and the API's reads the bytes. This layer earns its
 * place by refusing an over-size or wrong-typed file without spending the round trip to the API --
 * and by being the one layer a staff member cannot get past with developer tools.
 */
export async function uploadCategoryIconAction(
  surface: StaffSurface,
  categoryId: number,
  formData: FormData,
): Promise<void> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    fail(surface, "/homepage/popular-categories", "Choose an image file.");
  }

  /* The ceiling, named rather than inferred, because this is the server copy of the 100 KB rule
     and it should be possible to read it off this line. `describeFileProblem` applies the same
     number; this is here so the limit is not only reachable through a helper. */
  if (file.size > MAX_CATEGORY_ICON_BYTES) {
    fail(surface, "/homepage/popular-categories", tooBig(file.size, MAX_CATEGORY_ICON_BYTES, false));
  }

  const problem = describeFileProblem(file, "category-icon");
  if (problem) fail(surface, "/homepage/popular-categories", problem);

  const body = new FormData();
  body.set("file", file, file.name);

  const result = await uploadCategoryIcon(categoryId, body);
  if (!result.ok) fail(surface, "/homepage/popular-categories", result.message);

  await back(surface, "/homepage/popular-categories", "Icon uploaded.");
}

/** Removes the uploaded image. The category then draws its automatic default again. */
export async function removeCategoryIconAction(
  surface: StaffSurface,
  categoryId: number,
): Promise<void> {
  const result = await removeCategoryIcon(categoryId);
  if (!result.ok) fail(surface, "/homepage/popular-categories", result.message);

  await back(surface, "/homepage/popular-categories", "Uploaded icon removed.");
}

export async function addLineAction(
  surface: StaffSurface,
  formData: FormData,
): Promise<void> {
  const message = String(formData.get("message") ?? "").trim();
  const rawUrl = String(formData.get("url") ?? "").trim();
  const sortOrder = Number.parseInt(String(formData.get("sortOrder") ?? "0"), 10);

  const result = await addScrollingText(
    message,
    rawUrl === "" ? null : rawUrl,
    Number.isSafeInteger(sortOrder) ? sortOrder : 0,
  );
  if (!result.ok) {
    fail(surface, "/homepage/scrolling-text", Object.values(result.fieldErrors)[0] ?? result.message);
  }

  await back(surface, "/homepage/scrolling-text", "Added.");
}

/**
 * Fixes a line's wording, link or position.
 *
 * The link is passed through exactly as typed, blank included: the API reads a blank one as
 * "take the link off" and a missing one as "leave it alone", and from a form the field is always
 * present, so a cleared box has to mean what it looks like it means.
 */
export async function editLineAction(
  surface: StaffSurface,
  id: number,
  formData: FormData,
): Promise<void> {
  const message = String(formData.get("message") ?? "").trim();
  const url = String(formData.get("url") ?? "").trim();
  const sortOrder = Number.parseInt(String(formData.get("sortOrder") ?? ""), 10);

  if (message === "") fail(surface, "/homepage/scrolling-text", "A line needs something to say.");
  if (!Number.isSafeInteger(sortOrder)) {
    fail(surface, "/homepage/scrolling-text", "That position is not a number.");
  }

  const result = await updateScrollingText(id, { message, url, sortOrder });
  if (!result.ok) {
    fail(surface, "/homepage/scrolling-text", Object.values(result.fieldErrors)[0] ?? result.message);
  }

  await back(surface, "/homepage/scrolling-text", "Line saved.");
}

export async function toggleLineAction(
  surface: StaffSurface,
  id: number,
  isActive: boolean,
): Promise<void> {
  const result = await setScrollingTextActive(id, isActive);
  if (!result.ok) fail(surface, "/homepage/scrolling-text", result.message);

  await back(surface, "/homepage/scrolling-text", isActive ? "Switched on." : "Switched off.");
}

export async function deleteLineAction(
  surface: StaffSurface,
  id: number,
): Promise<void> {
  const result = await deleteScrollingText(id);
  if (!result.ok) fail(surface, "/homepage/scrolling-text", result.message);

  await back(surface, "/homepage/scrolling-text", "Removed.");
}
