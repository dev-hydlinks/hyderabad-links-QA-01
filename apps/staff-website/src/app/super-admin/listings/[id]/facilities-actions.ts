"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  addListingAttribute,
  deleteListingAttribute,
  getListing,
  replaceListingHours,
  type OpeningInterval,
} from "@/lib/super-admin-api";
import { pagesAffectedBy, revalidatePublicPages } from "@/lib/revalidate";

/**
 * Server actions behind the staff hours and offerings editors.
 *
 * Neither checks a permission. The API checks `listings.edit` against a super-admin token on every
 * one of these calls, and a server action is just another caller — a check here would be a second
 * opinion, not a control.
 *
 * All of them refresh the listing's own public page: these are the parts a visitor reads, so an
 * edit that did not appear for a minute would have staff editing it twice.
 */

async function refreshPublicPages(listingId: number): Promise<void> {
  const listing = await getListing(listingId);
  if (listing.ok) {
    await revalidatePublicPages(pagesAffectedBy(listing.data));
  }
}

async function done(listingId: number, screen: string, message: string): Promise<never> {
  await refreshPublicPages(listingId);
  const path = `/super-admin/listings/${listingId}/${screen}`;
  revalidatePath(path);
  redirect(`${path}?done=${encodeURIComponent(message)}`);
}

function fail(listingId: number, screen: string, message: string): never {
  redirect(`/super-admin/listings/${listingId}/${screen}?error=${encodeURIComponent(message)}`);
}

// ---- opening hours ------------------------------------------------------------------------------

/**
 * Saves the whole week.
 *
 * The form posts, for each day, a switch and one pair of times. A day whose switch is off
 * contributes nothing, which is how "closed" reaches the database: no row for that day, which is
 * what every reader of `listing_opening_hours` already treats as closed.
 *
 * **The switch is read first and the times second.** A closed day's boxes are still submitted —
 * they are left filled in, so switching the day back on finds last week's hours waiting — so the
 * switch is the only thing that decides. That is also what stops a hand-made post smuggling hours
 * onto a closed day.
 *
 * **The extras are copied back.** `PUT .../hours` replaces the week, so whatever this does not
 * send is deleted. A listing that already had a split shift — a lunch break — has more than one row
 * for some day, and the editor offers one pair. Those rows are posted back as hidden fields and
 * re-sent here. Without that, the first staff save on any such listing would quietly delete the
 * business's afternoon. They go only when somebody ticks "Remove", or when the whole day is
 * switched off — both of which are something a person did on purpose. The same reasoning, and the
 * same field names, as the owner's own editor.
 */
export async function saveStaffHoursAction(listingId: number, formData: FormData): Promise<void> {
  const intervals: OpeningInterval[] = [];

  for (let day = 0; day < 7; day++) {
    // A closed day sends nothing at all, extras included: the day is shut, not partly shut.
    if (formData.get(`open-${day}`) === null) continue;

    const opens = String(formData.get(`opens-${day}`) ?? "").trim();
    const closes = String(formData.get(`closes-${day}`) ?? "").trim();

    if (opens === "" || closes === "") {
      fail(
        listingId,
        "hours",
        "A day that is switched on needs both an opening and a closing time. Switch the day off if the business is closed.",
      );
    }

    /* The database refuses this too (`listing_opening_hours_not_empty`), but a constraint violation
       surfaces as a save that failed for no reason anybody can read. A closing time *earlier* than
       the opening one is not an error: 18:00 to 02:00 is a business open past midnight, which S0019
       allows on purpose. */
    if (opens === closes) {
      fail(listingId, "hours", "Opening and closing cannot be the same time. Switch the day off instead.");
    }

    intervals.push({ dayOfWeek: day, opens, closes });

    for (let index = 0; ; index++) {
      const extraOpens = formData.get(`extra-opens-${day}-${index}`);
      const extraCloses = formData.get(`extra-closes-${day}-${index}`);
      if (extraOpens === null || extraCloses === null) break;
      if (formData.get(`drop-extra-${day}-${index}`) !== null) continue;

      intervals.push({
        dayOfWeek: day,
        opens: String(extraOpens).trim(),
        closes: String(extraCloses).trim(),
      });
    }
  }

  const result = await replaceListingHours(listingId, intervals);
  if (!result.ok) {
    // The API's message names the day that is wrong, which is more use than a generic failure.
    fail(listingId, "hours", Object.values(result.fieldErrors)[0] ?? result.message);
  }

  await done(
    listingId,
    "hours",
    intervals.length === 0 ? "Hours cleared. The public page will not show opening times." : "Hours saved.",
  );
}

// ---- offerings, languages and amenities ---------------------------------------------------------

export async function addAttributeAction(listingId: number, formData: FormData): Promise<void> {
  const kind = String(formData.get("kind") ?? "").trim();
  const label = String(formData.get("label") ?? "").trim();

  const result = await addListingAttribute(listingId, kind, label);
  if (!result.ok) {
    fail(listingId, "offers", Object.values(result.fieldErrors)[0] ?? result.message);
  }

  await done(listingId, "offers", "Added.");
}

export async function deleteAttributeAction(listingId: number, attributeId: number): Promise<void> {
  const result = await deleteListingAttribute(listingId, attributeId);
  if (!result.ok) fail(listingId, "offers", result.message);

  await done(listingId, "offers", "Removed.");
}
