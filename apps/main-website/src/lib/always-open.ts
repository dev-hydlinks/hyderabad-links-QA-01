/**
 * "Open always", in the one shape the rest of the system already understands.
 *
 * There is no `is_always_open` column and there is deliberately not going to be one. A business
 * that never closes is a business open from 00:00 to 23:59 on all seven days, which
 * `listing_opening_hours` has been able to say since S0019 -- so the switch on the owner's form
 * writes seven ordinary rows, and every reader that already existed keeps working: the API's
 * open-now calculation, the staff screens, the moderation copy, the public table.
 *
 * A flag would have meant teaching all of those about a second way for a business to be open, and
 * the first one to be missed would quietly tell a visitor that a 24-hour pharmacy is shut.
 *
 * <b>23:59, not 24:00 and not 00:00.</b> `00:00` to `00:00` is refused -- the editor and the
 * database both reject an interval that opens and closes at the same moment, and rightly, because
 * it is indistinguishable from a mistake. The lost minute is a minute before midnight, which no
 * shop is measuring.
 *
 * This module is imported by the owner's form, the server action that saves it and the public
 * panel that renders it, so the three can never disagree about what "always" looks like.
 */

export const ALWAYS_OPENS = "00:00";
export const ALWAYS_CLOSES = "23:59";

/** One interval, as both the owner's API and the public API shape it. */
type Interval = { dayOfWeek: number; opens: string; closes: string };

/**
 * Whether these intervals are exactly "open all week, all day".
 *
 * Strict on purpose: all seven days present, one interval each, and both times matching. A
 * business open 00:00-23:59 on six days and 09:00-17:00 on the seventh is not always open, and
 * saying so would be worse than saying nothing.
 */
export function isAlwaysOpen(intervals: readonly Interval[]): boolean {
  if (intervals.length !== 7) return false;

  return [0, 1, 2, 3, 4, 5, 6].every((day) => {
    const forDay = intervals.filter((interval) => interval.dayOfWeek === day);
    const only = forDay.length === 1 ? forDay[0] : undefined;
    return (
      only !== undefined &&
      only.opens.startsWith(ALWAYS_OPENS) &&
      only.closes.startsWith(ALWAYS_CLOSES)
    );
  });
}

/** The seven rows the switch saves. */
export const alwaysOpenWeek = (): Interval[] =>
  [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
    dayOfWeek,
    opens: ALWAYS_OPENS,
    closes: ALWAYS_CLOSES,
  }));
