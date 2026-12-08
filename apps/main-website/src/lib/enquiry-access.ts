// No imports, deliberately — the same reason `account-nav.ts` has none: a pure rule with no
// imports can be loaded straight into Node's test runner. See `enquiry-access.test.mts`.

/**
 * Who may be sent an enquiry, as the dashboard and the public page need to know it.
 *
 * The recorded enquiry channel belongs to a verified listing. The API is the control — it reads
 * `listing_entitlements.is_verified`, which works the paid period out against the clock, and
 * refuses a post to anything else — so these functions exist only to make the websites agree with
 * it rather than guess at it. They take the same `verified` flag the API already sends on every
 * listing, so verification arriving or lapsing moves them with nothing to run.
 *
 * `ListingVerification` is the shape both lists supply rather than either of their full types, so
 * this module stays loadable by the test runner and cannot drift when a DTO gains a field.
 */
export type ListingVerification = {
  verified: boolean;
  /** A listing started and never saved (S0034). It is nobody's business yet, so it does not count. */
  isPlaceholder?: boolean;
  /** A staged copy of a published listing (S0034). Its parent is the real one, so it is skipped. */
  stagedForListingId?: number | null;
  status?: string;
};

/** The listings that count towards the owner's enquiry access: real, live, verified ones. */
export function takesEnquiries(listing: ListingVerification): boolean {
  if (listing.isPlaceholder) return false;
  if (listing.stagedForListingId != null) return false;
  if (listing.status !== undefined && listing.status !== "active") return false;
  return listing.verified;
}

/**
 * Whether the Enquiries section of the dashboard should be locked.
 *
 * Locked when not one of the owner's listings is verified, because then nothing can ever arrive
 * there. One verified listing unlocks it: the inbox is account-wide, and an owner with a verified
 * listing and a free one has real enquiries to read.
 *
 * An owner with no listings at all is locked too, which is the honest answer — there is nothing to
 * be contacted about yet.
 */
export function enquiriesLocked(listings: readonly ListingVerification[]): boolean {
  return !listings.some(takesEnquiries);
}

/** The owner's listings that are live but cannot receive enquiries, so the page can name them. */
export function listingsMissingEnquiries<T extends ListingVerification>(
  listings: readonly T[],
): T[] {
  return listings.filter(
    (listing) =>
      !listing.isPlaceholder &&
      listing.stagedForListingId == null &&
      listing.status === "active" &&
      !listing.verified,
  );
}
