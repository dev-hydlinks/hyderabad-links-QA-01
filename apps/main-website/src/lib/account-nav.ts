// No imports, deliberately — the same reason `request-timeout.ts` has none. `AccountNav.tsx` is a
// "use client" component full of JSX icons, so Node's test runner cannot load it. The decision this
// file holds is a pure function of the path, and a module with no imports can be asserted directly.
// See `account-nav.test.mts`.

/**
 * Which sidebar item is marked for a given path: the one whose href is the longest prefix of it.
 *
 * The longest prefix, not the first match, because the list nests. `/account/listings/new` and
 * `/account/listings` are both prefixes of `/account/listings/new`, and the longer one is the
 * answer — otherwise Add New Listing could never be marked at all.
 *
 * <b>What this rule got wrong, and what fixed it.</b> Pressing Start under Add New Listing opened
 * the editor at `/account/listings/123/edit`, whose only prefix in this list is
 * `/account/listings` — so the sidebar jumped to My Listings while the owner was in the middle of
 * creating something. The rule was reading the URL correctly; the URL was describing the wrong
 * workflow. My Listings is where listings are reviewed and managed, and a listing nobody has saved
 * is not being managed, it is being made.
 *
 * So the creation workflow was given an address of its own, `/account/listings/new/123`, and this
 * function needs no special case: the same longest-prefix rule now picks `/account/listings/new`.
 * Editing a listing that already exists keeps `/account/listings/[id]/edit` and still resolves to
 * My Listings, which is correct — that is managing one.
 */
export function activeNavHref(pathname: string, hrefs: readonly string[]): string | null {
  const matches = hrefs
    .filter((href) => pathname === href || pathname.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length);

  return matches[0] ?? null;
}
