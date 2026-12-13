import Link from "next/link";
import { LockIcon } from "@/components/account/VerifiedFeatures";

/**
 * The links between one listing's screens.
 *
 * This markup was repeated inline on each page, which is how the set drifted: the subscription
 * page offered one combination, the links page another, and two new screens had nowhere obvious
 * to be added. One component means adding a screen is one edit.
 *
 * The current page is rendered as plain text rather than a link to itself — a link that goes
 * nowhere is a small lie, and it also tells someone where they are.
 *
 * <b>Nothing is hidden from a free listing any more.</b> "Photos and video" used to be dropped
 * from this list entirely when the plan did not include media, which meant the only way to learn
 * that photos existed was to open the payment screen. Every screen is listed for everybody now,
 * with a padlock beside the ones the plan does not include, and the screen itself explains what
 * upgrading would unlock. A feature you cannot see is a feature you cannot want.
 */
export function ListingNav({ listingId, current, editAction, editHref, verified }: Props) {
  /* What is left is business information and the plan.
     The rows that used to be here -- edit, preview, photos, hours, about, links -- are sections of
     the editor now, which is why there is one row for it rather than six.

     Promote and Ads are no longer here either, and that is the point of this list being short. They
     are services we sell, not sections of a listing, and having them beside the phone number made
     the dashboard look as though every listing had its own advertising account. They live under
     Services in the sidebar now (S0044), where the other three -- a website, a video shoot, video
     editing -- are offered as well. The two screens still exist and still explain what each one
     will be; they are reached from Services rather than from here. */
  const items: { key: ListingScreen; href: string; label: string; locked?: boolean }[] = [
    { key: "edit", href: editHref ?? `/account/listings/${listingId}/edit`, label: "Listing details" },
    /* "Upgrade listing", not "Plan and payment".

       The screen behind it has not changed: it is the listing's plan page, and it is where Proceed
       to payment lives. What changed is the name, on the owner's instruction, and the reason is
       worth keeping. "Plan and payment" is the name of the sidebar item that lists every listing's
       plan and the payments made -- a place to look things up. This row is the one place where a
       single listing is bought, and giving the two the same name made the dashboard look as though
       it had the same screen twice. The sidebar keeps its name; this one says what pressing it is
       for.

       A listing that is already on the plan says "Manage plan" instead. Telling somebody to
       upgrade something they have already paid for is the kind of small lie that makes an owner
       wonder whether their payment went through. */
    {
      key: "subscription",
      href: `/account/listings/${listingId}/subscription`,
      label: verified ? "Manage plan" : "Upgrade listing",
    },
  ];

  return (
    <nav className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm font-bold">
      {items.map((item) =>
        item.key === current ? (
          <span key={item.key} aria-current="page" className="inline-flex items-center gap-1.5 text-ink">
            {item.locked ? <LockIcon className="size-3 text-muted" /> : null}
            {item.label}
          </span>
        ) : item.key === "edit" && editAction ? (
          /* A live listing is edited on a copy of itself, and the copy is made by a POST rather
             than reached by a link. A `<Link>` is prefetched when the mouse passes over it, and
             the address that makes the copy would then have made one for any owner who happened
             to move the pointer across this row on their way to the plan screen. A form submits
             only when it is pressed. */
          <form key={item.key} action={editAction} className="inline">
            <button type="submit" className="cursor-pointer text-brand-700 hover:underline">
              {item.label}
            </button>
          </form>
        ) : (
          <Link
            key={item.key}
            href={item.href}
            /* A locked row still navigates. The screen behind it is where the feature is explained
               and where the upgrade prompt lives, so sending somebody to a dialog from here would
               take away the page they were trying to reach. */
            className={`inline-flex items-center gap-1.5 hover:underline ${
              item.locked ? "text-muted" : "text-brand-700"
            }`}
          >
            {item.locked ? <LockIcon className="size-3" /> : null}
            {item.label}
          </Link>
        ),
      )}
      <Link href="/account/listings" className="text-muted hover:underline">
        All listings
      </Link>
    </nav>
  );
}

type Props = {
  listingId: number;
  current: ListingScreen;
  /**
   * What "Listing details" submits instead of linking to, for a listing that is on the site and
   * has no staged copy yet. Pass `startChangesAction.bind(null, id)`. Left out, the row is an
   * ordinary link -- which is right for a draft, and right on the copy's own editor where a copy
   * already exists.
   */
  editAction?: () => Promise<void>;
  /** Where "Listing details" points when it is a link. Defaults to this listing's own editor. */
  editHref?: string;
  /**
   * Whether the listing's plan is in force right now.
   *
   * Read again, by the plan row: it is "Upgrade listing" on a free listing and "Manage plan" on
   * one that is already paid for. The padlock is still rendered for any row that sets `locked`.
   */
  verified: boolean;
};

/* "promote" and "ads" are gone from here with the rows themselves: both routes are redirects to
   /account/services now, so no page passes either value. */
export type ListingScreen = "edit" | "subscription";
