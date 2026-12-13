/** A timestamp from the API, a Date, or nothing at all. */
export type Timestamp = string | Date | null | undefined;

/** "13 December 2026" in India Standard Time, or "—" if there is no usable timestamp. */
export function formatDate(value: Timestamp): string;

/** "13 Dec 2026" in India Standard Time, or "—" if there is no usable timestamp. */
export function formatShortDate(value: Timestamp): string;

/** "13 Dec 2026, 11:20 pm" in India Standard Time, or "—" if there is no usable timestamp. */
export function formatDateTime(value: Timestamp): string;

/** "11:20 pm" in India Standard Time, or "—" if there is no usable timestamp. */
export function formatTime(value: Timestamp): string;

/** The IANA name of the zone every formatter here uses. */
export const INDIA_TIME_ZONE: "Asia/Kolkata";
