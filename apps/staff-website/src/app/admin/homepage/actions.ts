"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  addScrollingText,
  deleteScrollingText,
  setCategoryIcon,
  setCategoryPopular,
  setCategorySortOrder,
  setScrollingTextActive,
  updateScrollingText,
} from "@/lib/admin-api";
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
 * Puts an icon on a category's homepage card, or takes it off.
 *
 * The field is passed through exactly as the radio sent it, blank included: a form always sends it,
 * so "No icon" arrives as "" and has to clear the row rather than be read as "nothing to change".
 * The key itself is checked by the API against the icons that exist — not here, and not by the
 * picker, which only decides what is easy to choose.
 */
export async function setCategoryIconAction(
  surface: StaffSurface,
  formData: FormData,
): Promise<void> {
  const id = Number.parseInt(String(formData.get("id") ?? ""), 10);
  if (!Number.isSafeInteger(id)) {
    fail(surface, "/homepage/popular-categories", "That category id is not a number.");
  }

  const result = await setCategoryIcon(id, String(formData.get("iconKey") ?? ""));
  if (!result.ok) fail(surface, "/homepage/popular-categories", result.message);

  await back(surface, "/homepage/popular-categories", "Icon saved.");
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
