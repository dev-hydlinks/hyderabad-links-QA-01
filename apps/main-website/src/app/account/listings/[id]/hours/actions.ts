"use server";

import { alwaysOpenWeek } from "@/lib/always-open";
import { revalidateEditor } from "@/lib/editor-paths";
import { saveOpeningHours, type OpeningInterval } from "@/lib/owner-api";

export type HoursState = { error?: string; saved?: boolean };

/**
 * Saves the whole week.
 *
 * The form posts, for each day, a switch and one pair of times. A day whose switch is off
 * contributes nothing, which is how "closed" reaches the database: no row for that day, which is
 * what every reader of `listing_opening_hours` already treats as closed.
 *
 * <b>Why the switch is read first and the times second.</b> The times of a closed day are still
 * submitted -- they are left editable, so that switching a day back on finds last week's hours
 * waiting. The switch is therefore the only thing that decides, and the times are consulted only
 * once it says the day is open. A day switched off stores nothing, whatever its boxes happen to
 * contain, which is also what makes a hand-made post unable to smuggle hours onto a closed day.
 *
 * <b>Open always short-circuits all of it.</b> The switch is read before the seven days, and when
 * it is on the whole week is replaced with 00:00-23:59 on every day -- the day switches, the times
 * and any split shift are ignored, because the owner has just said the business never closes and
 * the form hides those fields while it is on. A hand-made post that sends both gets the same
 * answer, which is the point of deciding it here rather than in the browser.
 *
 * <b>Why the extras are copied back.</b> `PUT /me/listings/{id}/opening-hours` replaces the whole
 * week, so whatever this function does not send is deleted. The editor offers one pair per day now;
 * a listing that already had a split shift has more than one row for some day, and those rows are
 * posted back as hidden fields and re-sent here. Without that, the first save after the editor
 * changed would have quietly deleted every business's afternoon. They go only when the owner ticks
 * "Remove", or when the whole day is switched off -- both of which are something they did on
 * purpose.
 */
export async function saveHoursAction(
  listingId: number,
  _previous: HoursState,
  formData: FormData,
): Promise<HoursState> {
  /* "Open always": all seven days, all day. Checked first, so nothing below runs. */
  if (formData.get("always") !== null) {
    const result = await saveOpeningHours(listingId, alwaysOpenWeek());
    if (!result.ok) {
      return { error: Object.values(result.fieldErrors)[0] ?? result.message };
    }
    revalidateEditor(listingId);
    return { saved: true };
  }

  const intervals: OpeningInterval[] = [];

  for (let day = 0; day < 7; day++) {
    // A closed day sends nothing at all, extras included: the day is shut, not partly shut.
    if (formData.get(`open-${day}`) === null) continue;

    const opens = String(formData.get(`opens-${day}`) ?? "").trim();
    const closes = String(formData.get(`closes-${day}`) ?? "").trim();

    if (opens === "" || closes === "") {
      return {
        error:
          "A day that is switched on needs both an opening and a closing time. " +
          "Switch the day off if you are closed.",
      };
    }

    /* The database refuses this too (`listing_opening_hours_not_empty`), but a constraint violation
       surfaces as a save that failed for no reason the owner can read. Note that a closing time
       *earlier* than the opening one is not an error: 18:00 to 02:00 is a business open past
       midnight, which S0019 allows on purpose. */
    if (opens === closes) {
      return { error: "Opening and closing cannot be the same time. Switch the day off if you are closed." };
    }

    intervals.push({ dayOfWeek: day, opens, closes });

    // Any further period this listing already had, unless it has just been ticked off.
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

  const result = await saveOpeningHours(listingId, intervals);
  if (!result.ok) {
    // The API's message names the day that is wrong, which is more use than a generic failure.
    return { error: Object.values(result.fieldErrors)[0] ?? result.message };
  }

  revalidateEditor(listingId);
  return { saved: true };
}
