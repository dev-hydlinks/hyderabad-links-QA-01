/**
 * Every date and time a person reads, formatted in India Standard Time.
 *
 * The bug this exists to prevent, found on 2026-12-13: the moderation queue showed a listing
 * submitted at 11:20 pm IST as "05:45 pm". Nothing was wrong with the data. Every timestamp column
 * is `datetimeoffset` defaulting to `SYSDATETIMEOFFSET()`, the API returns `DateTimeOffset`, and the
 * JSON carries its offset, so the instant survives the whole way. What went wrong was the last
 * step: `toLocaleString("en-IN", ...)` with no `timeZone` formats in *the runtime's* zone, and
 * these pages render on a Vercel server, which runs UTC. So the reader got UTC wearing an Indian
 * date format -- 5 hours 30 minutes behind the clock on their wall, and on a listing created
 * after 5:30 am IST near midnight, the wrong day entirely.
 *
 * Asia/Kolkata is fixed rather than taken from the browser for three reasons. This is a Hyderabad
 * directory: staff, owners and listings are all in one zone, and a reviewer comparing "submitted"
 * against their own watch needs IST whether they are reading it from Hyderabad or an airport.
 * These strings are built on the server during the render, where there is no browser zone to read.
 * And a server string that disagreed with a client string would be a hydration mismatch.
 *
 * India has no daylight saving, but `Asia/Kolkata` is still the right spelling rather than a fixed
 * "+05:30": it is what the zone *is*, so it keeps being correct if that ever stops being true.
 */

const ZONE = "Asia/Kolkata";

/** What every formatter here shows for a missing or unparseable timestamp. */
const ABSENT = "—";

/**
 * Formatters are built once. `Intl.DateTimeFormat` is expensive to construct and these run on
 * every row of a long table.
 */
const LONG_DATE = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: ZONE,
});

const SHORT_DATE = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: ZONE,
});

const DATE_AND_TIME = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: ZONE,
});

const TIME = new Intl.DateTimeFormat("en-IN", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: ZONE,
});

/**
 * Parses what the API sends. Returns null for anything that is not a usable instant, so a bad
 * value shows a dash instead of "Invalid Date" on a page someone is trying to work from.
 */
function parse(value) {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "13 December 2026" -- for a date a reader takes in at a glance, like a blog post or a renewal. */
export function formatDate(value) {
  const date = parse(value);
  return date === null ? ABSENT : LONG_DATE.format(date);
}

/** "13 Dec 2026" -- the same date where the column is narrow. */
export function formatShortDate(value) {
  const date = parse(value);
  return date === null ? ABSENT : SHORT_DATE.format(date);
}

/** "13 Dec 2026, 11:20 pm" -- for a reviewer who needs to know the hour, not just the day. */
export function formatDateTime(value) {
  const date = parse(value);
  return date === null ? ABSENT : DATE_AND_TIME.format(date);
}

/** "11:20 pm" -- the time alone, where the date is already on the line. */
export function formatTime(value) {
  const date = parse(value);
  return date === null ? ABSENT : TIME.format(date);
}

/** The zone every string above is in. Exported so a one-off `Intl` call can agree with them. */
export const INDIA_TIME_ZONE = ZONE;
