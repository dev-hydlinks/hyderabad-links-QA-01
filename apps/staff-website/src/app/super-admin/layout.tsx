import type { Metadata } from "next";
import { MiniaStyles } from "@/components/minia/MiniaStyles";
import { BRAND_NAME } from "@/lib/brand";

export const metadata: Metadata = {
  title: { default: `${BRAND_NAME} Super Admin`, template: `%s | ${BRAND_NAME} Super Admin` },
  robots: { index: false, follow: false, nocache: true },
};

// Read APP_ENV at request time so the same build can run in staging and production.
export const dynamic = "force-dynamic";

/**
 * Everything under /super-admin: the platform administration surface.
 *
 * The band that used to sit here — "SUPER ADMIN" and the environment — has moved into the topbar
 * of the Minia shell (see components/minia/MiniaShell.tsx). It had to: the original theme's header
 * is `position: fixed` at the top of the viewport, so a strip above it would have been covered by
 * it. The information is unchanged, and still on every screen.
 */
/*
 * The theme's stylesheets are loaded here, not in the chrome that uses them.
 *
 * They used to be rendered by `MiniaStyles` inside `AdminChrome`/`SuperAdminChrome`, which are
 * async server components: they `await` the signed-in account from the API before they render.
 * React flushes the document head as soon as it can, so by the time those links existed the head
 * was gone and they were emitted into the body instead -- 835KB of layout-critical CSS that the
 * browser no longer treats as render-blocking.
 *
 * The page therefore painted with only the bundled stylesheets applied: the sidebar in normal
 * flow, both logos showing at once, the topbar wider than the screen. On a desktop that lasts a
 * few milliseconds. On a phone it lasts as long as 835KB takes to arrive, which is long enough to
 * read, and is what "the staff website is misplaced and messy on mobile" turned out to be.
 *
 * This layout is synchronous, so it renders in the first flush and the links land in <head>.
 * Moving them back down into the chrome would undo that silently -- the page would still work
 * everywhere, and only look broken on a slow connection.
 */
export default function SuperAdminSurfaceLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <MiniaStyles />
      {children}
    </>
  );
}
