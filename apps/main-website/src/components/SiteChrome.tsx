import Image from "next/image";
import Link from "next/link";
import { signOutAction } from "@/app/account/actions";
import { signOutCustomerAction } from "@/app/my/actions";
import { CategoryNav } from "@/components/CategoryNav";
import { ProfileMenu } from "@/components/ProfileMenu";
import { getCategories } from "@/lib/api";
import { BRAND_NAME, POWERED_BY, SOCIAL_LINKS, SUPPORT_EMAIL, WHATSAPP_CONTACT } from "@/lib/brand";
import { getCustomerIfSignedIn } from "@/lib/customer-api";
import { getMeIfSignedIn } from "@/lib/owner-api";

/**
 * The five links in the brand-coloured strip at the very top.
 *
 * The padding is the point of having this as a constant. `text-sm` on its own draws a box 20px
 * tall, and on a phone that is a target too small to hit reliably -- the first accessibility pass
 * measured these five at 20px against a 24px floor, which is the smallest size WCAG 2.2 names
 * (2.5.8, Target Size (Minimum)). `py-2` takes each one to 36px without moving anything: the strip
 * is a fixed 50px tall and centres its children, so the text sits exactly where it did and only
 * the area that answers a thumb grew. `inline-flex items-center` is what makes the padding count
 * on an inline element.
 */
/*
 * `hover:opacity-80`, not `opacity-70`, and the same step is used on every dimmed element in this
 * file. Every one of them is white text on the brand-700 teal `#05677d`, and white at 70% over that
 * teal computes to `#b4d1d8`, which reads 4.02:1 -- under the 4.5:1 WCAG 2.1 AA minimum for body
 * text (1.4.3). An automated audit found it on 72 nodes across the public pages: the four footer
 * section headings, which carry it permanently rather than on hover. 80% computes to `#cde1e5` and
 * reads 4.78:1. 75% was tried first and is 4.39:1, which still fails, so 80 is the smallest
 * Tailwind step that passes. The headings and the hover states stay visibly subdued, which is the
 * whole intent of the utility.
 */
const TOP_LINK = "inline-flex items-center py-2 text-sm font-bold hover:opacity-80";

export async function SiteHeader() {
  /* All three in one round trip. Both "am I signed in?" calls answer rather than redirect, so a
     logged-out visitor on a public page is not bounced to the login screen by the header.

     Two of them, because a browser may hold a customer session and a business session at the same
     time: they are separate accounts on separate cookies. When somebody holds both, the customer
     account is shown, since that is the one that belongs to the public pages this header sits on —
     and their business dashboard is one click away inside it. */
  const [tree, customer, owner] = await Promise.all([
    getCategories(),
    getCustomerIfSignedIn(),
    getMeIfSignedIn(),
  ]);
  const me = customer
    ? { realm: "customer" as const, name: customer.name, phone: customer.phone, signOut: signOutCustomerAction }
    : owner
      ? { realm: "business" as const, name: owner.name, phone: owner.phone, signOut: signOutAction }
      : null;

  return (
    <header className="sticky top-0 z-40 bg-white shadow-[0_3px_18px_#002a3410]">
      {/* Top navigation */}
      <div className="flex h-[50px] items-center justify-center gap-6 bg-brand-700 px-4 text-white sm:gap-10 lg:gap-14">
        <Link href="/" className={TOP_LINK}>
          Home
        </Link>

        <Link href="/about" className={TOP_LINK}>
          About
        </Link>

        {/* "Membership" rather than "Pricing": it is what the original called it, and what the
            page is really selling is being listed as a member, not a price. */}
        <Link href="/pricing" className={TOP_LINK}>
          Membership
        </Link>

        <Link href="/blog" className={TOP_LINK}>
          Blog
        </Link>

        {/* A WhatsApp link, as on the original: on a phone it opens the conversation itself. */}
        <a
          href={WHATSAPP_CONTACT}
          target="_blank"
          rel="noopener noreferrer"
          className={TOP_LINK}
        >
          Contact
        </a>
      </div>

      {/* Main header */}
      <div className="mx-auto flex min-h-[68px] max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-6 lg:min-h-[76px] lg:px-10">
        {/* Logo and company name */}
        <Link
          href="/"
          aria-label="Hyderabad Links home"
          className="flex min-w-0 shrink-0 items-center gap-2 sm:gap-3"
        >
          <Image
            src="/hyderabad-links-logo.png"
            alt="Hyderabad Links emblem"
            width={64}
            height={64}
            priority
            className="h-10 w-10 shrink-0 object-contain sm:h-14 sm:w-14"
          />

          <Image
  src="/hyderabad-links-name.png"
  alt="Hyderabad Links"
  width={400}
  height={100}
  priority
  className="h-12 w-auto max-w-[60px] object-contain sm:h-16 sm:max-w-[140px]"
/>
        </Link>

        {/* Existing category navigation */}
        <div className="hidden min-w-0 flex-1 justify-center md:flex">
          <CategoryNav tree={tree} />
        </div>

        {/* Signed in: the account menu. Signed out: the way in. Same spot either way, on every
            page including the dashboard, so there is never a Login button while you are logged in. */}
        {me ? (
          <ProfileMenu
            name={me.name}
            phone={me.phone}
            realm={me.realm}
            signOut={
              <form action={me.signOut}>
                <button
                  type="submit"
                  className="w-full cursor-pointer rounded-lg px-3 py-2.5 text-left text-sm font-bold text-red-700 hover:bg-red-50"
                >
                  Logout
                </button>
              </form>
            }
          />
        ) : (
          <Link
            href="/login"
            className="shrink-0 bg-brand-700 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-brand-800 sm:px-6 sm:py-3"
          >
            LogIn
          </Link>
        )}
      </div>
    </header>
  );
}


export function SiteFooter() {
  return (
    <footer className="bg-[#333] text-neutral-300">
      {/* Four bands across, as on the original: the two documents people actually look for, the
          social accounts, and the same five links as the top bar. The header's navigation is
          repeated here on purpose — at the bottom of a long listing page it is the nearest way
          out, and that is the one place repeating it earns its space. */}
      <div className="bg-brand-700 px-5 py-9 text-white">
        <div className="mx-auto grid max-w-[1200px] gap-8 text-center sm:grid-cols-2 lg:grid-cols-4 lg:text-left">
          <div>
            <h2 className="text-xs font-black tracking-[0.18em] opacity-80">DOCUMENTS</h2>
            <ul className="mt-3 space-y-2 text-sm font-bold">
              <li>
                <Link href="/terms" className="inline-flex min-h-6 items-center hover:opacity-80">
                  Terms of use
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="inline-flex min-h-6 items-center hover:opacity-80">
                  Privacy policy
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="text-xs font-black tracking-[0.18em] opacity-80">BROWSE</h2>
            <ul className="mt-3 space-y-2 text-sm font-bold">
              <li>
                <Link href="/categories" className="inline-flex min-h-6 items-center hover:opacity-80">
                  All categories
                </Link>
              </li>
              <li>
                <Link href="/areas" className="inline-flex min-h-6 items-center hover:opacity-80">
                  All areas
                </Link>
              </li>
              <li>
                <Link href="/trending" className="inline-flex min-h-6 items-center hover:opacity-80">
                  Trending
                </Link>
              </li>
              <li>
                <Link href="/verified" className="inline-flex min-h-6 items-center hover:opacity-80">
                  Verified businesses
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="text-xs font-black tracking-[0.18em] opacity-80">HYDERABAD LINKS</h2>
            <ul className="mt-3 space-y-2 text-sm font-bold">
              <li>
                <Link href="/" className="inline-flex min-h-6 items-center hover:opacity-80">
                  Home
                </Link>
              </li>
              <li>
                <Link href="/about" className="inline-flex min-h-6 items-center hover:opacity-80">
                  About
                </Link>
              </li>
              <li>
                <Link href="/pricing" className="inline-flex min-h-6 items-center hover:opacity-80">
                  Membership
                </Link>
              </li>
              <li>
                <Link href="/blog" className="inline-flex min-h-6 items-center hover:opacity-80">
                  Blog
                </Link>
              </li>
              <li>
                <a
                  href={WHATSAPP_CONTACT}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-6 items-center hover:opacity-80"
                >
                  Contact
                </a>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="text-xs font-black tracking-[0.18em] opacity-80">FOLLOW US</h2>
            {SOCIAL_LINKS.length > 0 ? (
              <nav
                aria-label="Follow us"
                className="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm font-bold lg:justify-start"
              >
                {SOCIAL_LINKS.map((link) => (
                  <a
                    key={link.label}
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    /* min-w as well as min-h: these labels are one or two characters ("X"), so
                       height alone left a 9px-wide tap target. */
                    className="inline-flex min-h-6 min-w-6 items-center justify-center hover:opacity-80"
                  >
                    {link.label}
                  </a>
                ))}
              </nav>
            ) : null}

            <p className="mt-4 text-sm">
              <a href={`mailto:${SUPPORT_EMAIL}`} className="inline-flex min-h-6 items-center font-bold hover:opacity-80">
                {SUPPORT_EMAIL}
              </a>
            </p>
            <p className="mt-1 text-sm">
              <Link href="/help" className="inline-flex min-h-6 items-center font-bold hover:opacity-80">
                Help &amp; feedback
              </Link>
            </p>
          </div>
        </div>
      </div>

      <div className="px-5 pt-8 pb-6 text-center">
        <Link href="/" className="inline-flex items-center gap-2" aria-label="Hyderabad Links home">
          <Image
            src="/hyderabad-links-logo.png"
            alt=""
            width={32}
            height={32}
            className="h-8 w-8 object-contain"
          />
          <span className="font-bold text-white">{BRAND_NAME}</span>
        </Link>

        <p className="mt-2.5 text-sm text-neutral-400">
          &copy; {new Date().getFullYear()} {BRAND_NAME}. All rights reserved.
        </p>

        {/* `text-neutral-400`, not `text-neutral-500`. This strip is `bg-[#333]`, and
            `#737373` on `#333333` reads 2.66:1 -- the worst contrast on the site and well under
            half the 4.5:1 AA minimum (1.4.3), on 18 nodes, one per public page. `#a3a3a3` reads
            5.01:1, and it is the colour the copyright line directly above already uses, so the
            two lines now match instead of one being quietly darker than the other. */}
        <small className="text-neutral-400">{POWERED_BY}</small>
      </div>
    </footer>
  );
}
