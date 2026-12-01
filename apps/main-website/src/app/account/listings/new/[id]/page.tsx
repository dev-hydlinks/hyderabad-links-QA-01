import type { Metadata } from "next";

/**
 * The listing editor, reached while a new listing is being created.
 *
 * It is the same screen as `/account/listings/[id]/edit` and deliberately so — one editor, one set
 * of forms, one place to fix a bug in any of them. What differs is only the address, and the
 * address is the point.
 *
 * <b>Why a second route rather than a highlight.</b> The sidebar marks the item whose href is the
 * longest prefix of the current path. `/account/listings/123/edit` has exactly one prefix in that
 * list — `/account/listings` — so pressing Start under Add New Listing opened the editor and lit up
 * My Listings. The nav was not wrong about the URL; the URL was wrong about the workflow. My
 * Listings is where listings are reviewed and managed, and a listing that has never been saved is
 * not being managed, it is being made.
 *
 * Under `/account/listings/new/123` the same rule picks `/account/listings/new`, with no special
 * case and nothing for the nav to know. It survives a refresh and a shared link because it is the
 * address, not a flag on it — and `saveListingAction` returns state rather than redirecting when it
 * is editing an existing row, so a validation error or a saved draft keeps the owner exactly where
 * they are.
 *
 * Editing a listing that already exists keeps `/account/listings/[id]/edit`, which still resolves
 * to My Listings. Both workflows now say in the URL which one they are.
 */
export { default } from "../../[id]/edit/page";

export const metadata: Metadata = { title: "Add your business" };
