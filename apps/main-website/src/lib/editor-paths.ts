import { revalidatePath } from "next/cache";

/**
 * The two addresses the listing editor is served at, and the one call that refreshes both.
 *
 * <b>Why this exists.</b> Nine per-listing screens became one accordion editor. The old routes --
 * `/photos`, `/hours`, `/links`, `/about` -- are now `redirect()` stubs that render nothing, but
 * the server actions behind each section kept revalidating the stub they used to live on. So after
 * uploading a photo, saving opening hours or renaming a link, the only page refreshed was one that
 * renders nothing at all, and the editor that does render those lists kept serving the version from
 * before the save. `about/actions.ts` was corrected on its own; the other three were not, and this
 * module is what stops the next section from repeating it.
 *
 * <b>Why two paths and not one.</b> A listing being created for the first time is edited at
 * `/account/listings/new/{id}`, which re-exports the very same page component so the sidebar can
 * light up Add New Listing instead of My Listings. Revalidating only `/edit` left that address
 * stale -- the same bug, one route over. Both are listed here because both render the editor, and
 * `revalidatePath` on an address nothing is cached under is a no-op rather than an error, so naming
 * both costs nothing.
 *
 * Nothing public is revalidated from any of these actions, and that is deliberate: an owner's edit
 * to a published listing goes to a staged copy and reaches the site only when a moderator approves
 * it (S0034). The staff side refreshes the public pages at that point.
 */
export function editorPaths(listingId: number): string[] {
  return [`/account/listings/${listingId}/edit`, `/account/listings/new/${listingId}`];
}

/** Refreshes the listing editor at both of its addresses. */
export function revalidateEditor(listingId: number): void {
  for (const path of editorPaths(listingId)) {
    revalidatePath(path);
  }
}
