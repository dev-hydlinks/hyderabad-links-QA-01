"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  activatePageMeta,
  createPageMeta,
  deactivatePageMeta,
  deletePageMeta,
  updatePageMeta,
  type MetaFields,
} from "@/lib/admin-api";
import { PAGE_META_TAG, revalidatePublicPages, staticPagePages } from "@/lib/revalidate";
import { type StaffSurface, bothSurfacePaths, sectionPath } from "@/lib/staff-surface";

export type MetaState = { error?: string; saved?: boolean };

/**
 * The public pages a change to this configuration affects.
 *
 * A static key is exactly one route, so the page whose title changed is the page that is refreshed.
 * A listing, category or area override knows its own page only when the screen passed the path
 * along; without one there is nothing to name, and the tag below does the real work anyway.
 */
function affectedBy(entityType: string, key: string, publicPath?: string): string[] {
  if (entityType === "static") {
    const pages = staticPagePages(key);
    if (pages.length > 0) return pages;
  }
  return publicPath ? [publicPath, "/"] : ["/"];
}

/**
 * Refreshes the public site after any change here.
 *
 * <b>Both halves matter.</b> The paths re-render the pages; the tag drops the shared override list
 * every page reads its metadata from. Without the tag a page re-renders and reads the same cached
 * list, so the old title comes back and the save looks as though it did nothing.
 */
async function refresh(entityType: string, key: string, publicPath?: string): Promise<void> {
  await revalidatePublicPages(affectedBy(entityType, key, publicPath), [PAGE_META_TAG]);
  for (const path of bothSurfacePaths("/seo")) revalidatePath(path);
}

/** The five SEO fields, as the form sends them. */
function fieldsFrom(formData: FormData): MetaFields {
  /* A blank or unparseable priority is 0, which is "no opinion" -- the same as never touching the
     field. Refusing the save over it would be the wrong trade for a field most people ignore. */
  const priority = Number.parseInt(String(formData.get("priority") ?? ""), 10);

  return {
    priority: Number.isFinite(priority) ? priority : 0,
    metaTitle: String(formData.get("metaTitle") ?? "").trim(),
    metaDescription: String(formData.get("metaDescription") ?? "").trim(),
    metaKeywords: String(formData.get("metaKeywords") ?? "").trim(),
    ogImageUrl: String(formData.get("ogImageUrl") ?? "").trim(),
    noindex: formData.get("noindex") === "on",
  };
}

/**
 * Adds a configuration to a page.
 *
 * Saving writes to the database and only reports success once the API has confirmed it. Nothing
 * here keeps state of its own, so a refresh, a redeploy or a cache expiry cannot lose what was
 * saved — the row is the record.
 */
export async function addMetaAction(
  surface: StaffSurface,
  entityType: string,
  key: string,
  _previous: MetaState,
  formData: FormData,
): Promise<MetaState> {
  const name = String(formData.get("name") ?? "").trim();
  if (name === "") {
    return { error: "Give this configuration a name, so you can tell it apart from the others." };
  }

  const result = await createPageMeta({
    entityType,
    key,
    name,
    activate: formData.get("activate") === "on",
    ...fieldsFrom(formData),
  });

  if (!result.ok) {
    return { error: Object.values(result.fieldErrors)[0] ?? result.message };
  }

  await refresh(entityType, key, String(formData.get("publicPath") ?? "").trim() || undefined);
  return { saved: true };
}

/**
 * Edits one configuration.
 *
 * Addressed by its own id, so it updates that row rather than creating a second one for the same
 * page — which is what a page-addressed save would do now that a page may hold several.
 */
export async function saveMetaAction(
  surface: StaffSurface,
  id: number,
  entityType: string,
  key: string,
  _previous: MetaState,
  formData: FormData,
): Promise<MetaState> {
  const name = String(formData.get("name") ?? "").trim();
  if (name === "") {
    return { error: "Give this configuration a name, so you can tell it apart from the others." };
  }

  const result = await updatePageMeta(id, { name, ...fieldsFrom(formData) });
  if (!result.ok) {
    return { error: Object.values(result.fieldErrors)[0] ?? result.message };
  }

  await refresh(entityType, key, String(formData.get("publicPath") ?? "").trim() || undefined);
  return { saved: true };
}

/**
 * Publishes or unpublishes one configuration.
 *
 * Publishing does not unpublish the page's others. Several may be live, and the page renders the
 * one that wins on priority — so this says "publish this", not "publish only this".
 */
export async function setActiveMetaAction(
  surface: StaffSurface,
  id: number,
  active: boolean,
  entityType: string,
  key: string,
  publicPath: string,
): Promise<void> {
  const result = active ? await activatePageMeta(id) : await deactivatePageMeta(id);
  if (!result.ok) {
    redirect(`${sectionPath(surface, "/seo")}?error=${encodeURIComponent(result.message)}`);
  }

  await refresh(entityType, key, publicPath || undefined);
  redirect(
    `${sectionPath(surface, "/seo")}?done=${encodeURIComponent(active ? "That configuration is live." : "That configuration is no longer live.")}`,
  );
}

/**
 * Deletes one configuration.
 *
 * The page keeps whatever else it has; if this was its only one, it goes back to the title it
 * works out for itself. The refresh is the same as for a save, so the public page stops showing
 * the deleted title at once rather than at the end of the cache window.
 */
export async function deleteMetaAction(
  surface: StaffSurface,
  id: number,
  entityType: string,
  key: string,
  publicPath: string,
): Promise<void> {
  const result = await deletePageMeta(id);
  if (!result.ok) {
    redirect(`${sectionPath(surface, "/seo")}?error=${encodeURIComponent(result.message)}`);
  }

  await refresh(entityType, key, publicPath || undefined);
  redirect(`${sectionPath(surface, "/seo")}?done=${encodeURIComponent("Deleted.")}`);
}
