"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { activeRowHref, navHrefs, openGroupLabel } from "@/lib/staff-nav";
import type { MiniaNavItem } from "./nav";
import "./minia-sidebar.css";

/**
 * The sidebar list, in place of metisMenu.
 *
 * metisMenu is a jQuery plugin: it rewrites the DOM React owns, which is how hydration breaks. It
 * does only two things worth keeping, and both are state, so React does them better — a group is
 * open or closed, and the row you are on is marked. The class names below are metisMenu's own
 * (`mm-active`, `mm-collapse`, `mm-show`), because app.min.css styles those exact names: the
 * chevron rotation, the sub-menu reveal and the active colour are the theme's, not ours.
 *
 * The group holding the current page starts open, the way metisMenu did on load, and opening
 * another closes it — the original's accordion behaviour.
 *
 * <b>A group header can be a link.</b> Listings opens All Listings and still holds Free, Verified
 * and Listing Changes under it, so that header is two controls side by side: the label navigates and
 * a chevron button opens the group. Not one control doing both — a link cannot carry
 * `aria-expanded`, and a tap that navigates *and* expands leaves a phone showing a submenu over the
 * page it just left. Which row is marked and which group is open are decided by `lib/staff-nav.ts`,
 * which is a pure function of the address and is tested as one.
 */

/** A stable id per group, so the chevron can say which list it controls. */
function submenuId(label: string): string {
  return `minia-submenu-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
}

export function SidebarMenu({ items }: { items: MiniaNavItem[] }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();

  /* The one row to mark, and the group that holds it. Both from the same answer, so a marked row
     can never sit inside a group the menu has decided to leave shut. */
  const active = activeRowHref(pathname, search, navHrefs(items));
  const holdingGroup = openGroupLabel(items, active);

  const [open, setOpen] = useState<string | null>(holdingGroup);

  // Following a link into another group opens that group, as metisMenu did on each page load.
  useEffect(() => {
    if (holdingGroup) setOpen(holdingGroup);
  }, [holdingGroup]);

  return (
    <div id="sidebar-menu">
      <ul className="metismenu list-unstyled" id="side-menu">
        {items.map((item) =>
          item.children ? (
            <Group
              key={item.label}
              item={item}
              active={active}
              open={open === item.label}
              onToggle={() => setOpen((current) => (current === item.label ? null : item.label))}
            />
          ) : (
            <Row key={item.label} item={item} active={active} />
          ),
        )}
      </ul>
    </div>
  );
}

function Group({
  item,
  active,
  open,
  onToggle,
}: {
  item: MiniaNavItem;
  active: string | null;
  open: boolean;
  onToggle: () => void;
}) {
  const holdsCurrent =
    (item.href != null && item.href === active) ||
    (item.children?.some((child) => child.href === active) ?? false);
  const current = item.href != null && item.href === active;
  const subId = submenuId(item.label);

  /* A header that goes somewhere is a link plus a chevron; one that does not is the chevron alone,
     with the label on it. A header `visibleNav` has marked as pointing at the other surface keeps
     the chevron -- the rows under it may well be on this one -- and wears the badge, so the group
     still opens and nothing claims the header is one click away. */
  const header =
    item.href && !item.otherSurface ? (
      <div className="minia-nav-split">
        <Link
          href={item.href}
          className={current ? "active" : undefined}
          aria-current={current ? "page" : undefined}
        >
          {item.icon ? <i className={item.icon} /> : null}
          <span>{item.label}</span>
        </Link>
        <button
          type="button"
          className="minia-nav-btn minia-nav-toggle has-arrow"
          aria-expanded={open}
          aria-controls={subId}
          aria-label={`${open ? "Hide" : "Show"} ${item.label} submenu`}
          onClick={onToggle}
        />
      </div>
    ) : (
      <button
        type="button"
        className="minia-nav-btn has-arrow"
        aria-expanded={open}
        aria-controls={subId}
        onClick={onToggle}
      >
        {item.icon ? <i className={item.icon} /> : null}
        <span>{item.label}</span>
        {item.otherSurface ? (
          <span className="badge bg-light text-muted ms-2">
            {item.otherSurface === "super" ? "Super Admin" : "Admin"}
          </span>
        ) : null}
      </button>
    );

  return (
    <li className={open || holdsCurrent ? "mm-active" : undefined}>
      {header}
      <ul id={subId} className={`sub-menu mm-collapse${open ? " mm-show" : ""}`}>
        {item.children?.map((child) => (
          <Row key={child.label} item={child} active={active} nested />
        ))}
      </ul>
    </li>
  );
}

function Row({
  item,
  active,
  nested = false,
}: {
  item: MiniaNavItem;
  active: string | null;
  nested?: boolean;
}) {
  /* A leaf with nowhere to go. No menu row is written this way any more -- the "Coming Soon" rows
     this used to render are gone, because a menu listing what does not exist costs more to read
     than it gains in shape, and check-staff-redirects asserts none comes back. It is kept as the
     answer to a row added without an href: an inert label, with no badge promising that the page
     is on its way. */
  if (!item.href) {
    return (
      <li>
        <span className="minia-nav-btn minia-nav-inert" aria-disabled="true">
          {!nested && item.icon ? <i className={item.icon} /> : null}
          <span>{item.label}</span>
        </span>
      </li>
    );
  }

  /* The page exists, but on the other sign-in. Following it would bounce you to that surface's
     login, which reads as being logged out at random — so the row says where the screen lives
     instead of pretending it is one click away. */
  if (item.otherSurface) {
    return (
      <li>
        <span
          className="minia-nav-btn minia-nav-inert"
          aria-disabled="true"
          title={`This screen is on the ${item.otherSurface === "super" ? "Super Admin" : "Admin"} panel. Sign in there to open it.`}
        >
          {!nested && item.icon ? <i className={item.icon} /> : null}
          <span>{item.label}</span>
          <span className="badge bg-light text-muted ms-2">
            {item.otherSurface === "super" ? "Super Admin" : "Admin"}
          </span>
        </span>
      </li>
    );
  }

  const current = item.href === active;
  return (
    <li className={current ? "mm-active" : undefined}>
      <Link
        href={item.href}
        className={current ? "active" : undefined}
        aria-current={current ? "page" : undefined}
      >
        {!nested && item.icon ? <i className={item.icon} /> : null}
        <span>{item.label}</span>
      </Link>
    </li>
  );
}
