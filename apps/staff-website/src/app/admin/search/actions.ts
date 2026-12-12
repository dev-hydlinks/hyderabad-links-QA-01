"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { addPlaceholder, addSynonym, deletePlaceholder, deleteSynonym } from "@/lib/admin-api";
import { revalidatePublicPages } from "@/lib/revalidate";
import { type StaffSurface, bothSurfacePaths, sectionPath } from "@/lib/staff-surface";

/* The placeholder is rendered into the homepage search box; a synonym changes what the results
   page matches. Both pages, for both kinds of change -- they share one screen and one permission. */
const SEARCH_PAGES = ["/", "/search"];

/**
 * Adds a synonym: what people type, mapped to what the catalogue calls it.
 *
 * The public site is not revalidated, because synonyms are read at query time rather than baked
 * into a page — a search run a second after this saves already uses the new mapping.
 */
export async function addSynonymAction(
  surface: StaffSurface,
  formData: FormData,
): Promise<void> {
  const term = String(formData.get("term") ?? "").trim();
  const mapsTo = String(formData.get("mapsTo") ?? "").trim();

  const result = await addSynonym(term, mapsTo);
  if (!result.ok) {
    redirect(`${sectionPath(surface, "/search")}?error=${encodeURIComponent(Object.values(result.fieldErrors)[0] ?? result.message)}`);
  }

  for (const path of bothSurfacePaths("/search")) revalidatePath(path);
  redirect(`${sectionPath(surface, "/search")}?done=${encodeURIComponent(`“${term}” now searches for “${mapsTo}”.`)}`);
}

export async function deleteSynonymAction(
  surface: StaffSurface,
  id: number,
): Promise<void> {
  const result = await deleteSynonym(id);
  if (!result.ok) {
    redirect(`${sectionPath(surface, "/search")}?error=${encodeURIComponent(result.message)}`);
  }

  for (const path of bothSurfacePaths("/search")) revalidatePath(path);
  redirect(`${sectionPath(surface, "/search")}?done=${encodeURIComponent("Removed.")}`);
}

/**
 * Adds a placeholder for the search box.
 *
 * The public homepage *is* revalidated here: the placeholder is rendered into the page, so without
 * this the new text would not appear until the cache expired.
 */
export async function addPlaceholderAction(
  surface: StaffSurface,
  formData: FormData,
): Promise<void> {
  const text = String(formData.get("text") ?? "").trim();
  const sortOrder = Number.parseInt(String(formData.get("sortOrder") ?? "0"), 10);

  const result = await addPlaceholder(text, Number.isSafeInteger(sortOrder) ? sortOrder : 0);
  if (!result.ok) {
    redirect(`${sectionPath(surface, "/search")}?error=${encodeURIComponent(Object.values(result.fieldErrors)[0] ?? result.message)}`);
  }

  await revalidatePublicPages(SEARCH_PAGES);
  for (const path of bothSurfacePaths("/search")) revalidatePath(path);
  redirect(`${sectionPath(surface, "/search")}?done=${encodeURIComponent("Added.")}`);
}

export async function deletePlaceholderAction(
  surface: StaffSurface,
  id: number,
): Promise<void> {
  const result = await deletePlaceholder(id);
  if (!result.ok) {
    redirect(`${sectionPath(surface, "/search")}?error=${encodeURIComponent(result.message)}`);
  }

  await revalidatePublicPages(SEARCH_PAGES);
  for (const path of bothSurfacePaths("/search")) revalidatePath(path);
  redirect(`${sectionPath(surface, "/search")}?done=${encodeURIComponent("Removed.")}`);
}
