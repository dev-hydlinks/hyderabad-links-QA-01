"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { activeNavHref } from "@/lib/account-nav";

/**
 * The business owner's dashboard navigation, in both of its forms: a fixed sidebar on a wide screen
 * and a drawer behind a toggle on a narrow one. One list drives both, so they cannot drift apart.
 *
 * It holds one list again. It briefly held two, for the days when /account served both a customer
 * and an owner out of one identity; customers have their own account now, at /my, with their own
 * nav in components/my/CustomerNav.tsx. Nobody without a business reaches this file.
 *
 * Saved is not here. Saving a business is a customer action, on a customer account: an owner who
 * wants to save one signs in on the user tab like anybody else.
 *
 * Logout is not here either. It is a server action that has to revoke the refresh token, so it
 * lives in the layout as a plain form rather than a link.
 *
 * Enquiries is the one item that can be locked. The recorded enquiry channel is a Verified-plan
 * feature, so an owner with no verified listing has nothing behind that link and no way to get
 * anything there. It is shown greyed with a padlock rather than removed, because a feature that
 * vanishes looks like a bug and a feature that is locked reads as something to buy. The lock is
 * only a label: the page itself and the API decide.
 */

type NavItem = { href: string; label: string; icon: ReactNode; locked?: boolean };

const ICON_CLASS = "h-[18px] w-[18px] shrink-0";

const iconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  className: ICON_CLASS,
};

/**
 * `enquiriesLocked` is worked out once in the account layout, from whether any listing this owner
 * holds is verified, and threaded down so the sidebar and the drawer cannot disagree.
 */
const navItems = (enquiriesLocked: boolean): NavItem[] => [
  {
    href: "/account",
    label: "Overview",
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
        <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
        <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
        <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />
      </svg>
    ),
  },
  {
    href: "/account/listings",
    label: "My Listings",
    icon: (
      <svg {...iconProps}>
        <path d="M4 6h16M4 12h16M4 18h10" />
      </svg>
    ),
  },
  {
    href: "/account/listings/new",
    label: "Add New Listing",
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 8.5v7M8.5 12h7" />
      </svg>
    ),
  },
  {
    href: "/account/enquiries",
    label: "Enquiries",
    locked: enquiriesLocked,
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m3.5 6.5 8.5 6 8.5-6" />
      </svg>
    ),
  },
  {
    // Left out while `subscriptions` did not exist, on the rule that every item here must reach a
    // working page. The table exists now, and so does a way to buy the plan.
    href: "/account/subscription",
    label: "Plans & Payment",
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="5.5" width="18" height="13" rx="2" />
        <path d="M3 10h18M6.5 14.5h4" />
      </svg>
    ),
  },
  {
    /* Services, not a per-listing row. Advertising and Promote used to be two rows in the
       navigation of every single listing, which put them where somebody was editing a phone number
       and made each listing look as though it had its own advertising account. They are services we
       sell (S0044), so they are here with the three nobody could ask for at all: a website, a video
       shoot and video editing. */
    href: "/account/services",
    label: "Services",
    icon: (
      /* A megaphone. Account Settings below already wears the cog, and two rows with the same
         drawing is a sidebar nobody can scan. */
      <svg {...iconProps}>
        <path d="M3 10.5v3l11 4.5V6Z" />
        <path d="M14 9.5a3 3 0 0 1 0 5" />
        <path d="M6.5 14.2V18a1.6 1.6 0 0 0 3.2 0v-2.5" />
      </svg>
    ),
  },
  {
    href: "/account/profile",
    label: "Business Profile",
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="8.5" r="3.5" />
        <path d="M5 20c0-3.6 3.1-5.5 7-5.5s7 1.9 7 5.5" />
      </svg>
    ),
  },
  {
    href: "/account/settings",
    label: "Account Settings",
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" />
      </svg>
    ),
  },
];

/** The hrefs alone, for the matching rule — which lives in lib so it can be tested. The lock
    changes none of them, so this is worked out from the unlocked list once. */
const NAV_HREFS = navItems(false).map((item) => item.href);

const PadlockIcon = () => (
  <svg {...iconProps} className="ml-auto h-4 w-4 shrink-0 opacity-70">
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
  </svg>
);

function NavList({
  pathname,
  enquiriesLocked,
  onNavigate,
}: {
  pathname: string;
  enquiriesLocked: boolean;
  onNavigate?: () => void;
}) {
  const active = activeNavHref(pathname, NAV_HREFS);
  return (
    <ul className="grid gap-1">
      {navItems(enquiriesLocked).map((item) => {
        const isActive = item.href === active;

        /* A locked item is still a link, deliberately. The page it opens explains what the lock
           is and how to lift it, which is more use than a dead element an owner can only wonder
           about -- and it keeps the keyboard and screen-reader behaviour of every other item. */
        if (item.locked) {
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={isActive ? "page" : undefined}
                title="Enquiries are part of the Verified plan"
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-bold transition ${
                  isActive ? "bg-neutral-200 text-neutral-700" : "text-muted hover:bg-neutral-50"
                }`}
              >
                {item.icon}
                {item.label}
                <PadlockIcon />
                <span className="sr-only">(locked — part of the Verified plan)</span>
              </Link>
            </li>
          );
        }

        return (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={isActive ? "page" : undefined}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-bold transition ${
                isActive
                  ? "bg-brand-700 text-white"
                  : "text-brand-800 hover:bg-brand-50 hover:text-brand-700"
              }`}
            >
              {item.icon}
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** The sidebar as it appears on a wide screen. */
export function AccountSidebarNav({ enquiriesLocked = false }: { enquiriesLocked?: boolean }) {
  const pathname = usePathname();
  return <NavList pathname={pathname} enquiriesLocked={enquiriesLocked} />;
}

/** The toggle and drawer for narrow screens. */
export function AccountDrawerNav({
  enquiriesLocked = false,
  children,
}: {
  enquiriesLocked?: boolean;
  children?: ReactNode;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // Following a link inside the drawer should close it.
  useEffect(() => setOpen(false), [pathname]);

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="account-drawer"
        onClick={() => setOpen((isOpen) => !isOpen)}
        className="flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm font-bold text-brand-800 lg:hidden"
      >
        <span aria-hidden="true">&#9776;</span>
        Menu
      </button>

      {open ? (
        <div id="account-drawer" className="mt-3 rounded-xl border border-line bg-white p-3 shadow-sm lg:hidden">
          <NavList pathname={pathname} enquiriesLocked={enquiriesLocked} onNavigate={() => setOpen(false)} />
          {children ? <div className="mt-2 border-t border-line pt-2">{children}</div> : null}
        </div>
      ) : null}
    </>
  );
}
