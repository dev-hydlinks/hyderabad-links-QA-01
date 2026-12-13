import "./minia-compat.css";
import "./minia-fonts.css";
import "./minia-tables.css";

/**
 * The original theme's stylesheets, loaded in the order the Razor layouts loaded them.
 *
 * The four files under /assets/admin/css are byte-for-byte the originals — Minia 2.4.0 by
 * Themesbrand on Bootstrap 5.3.3 — and they are served from `public/` rather than imported as
 * modules on purpose. The bundler resolves every `url()` at build time and would fail on the
 * .eot/.ttf/.svg font variants we deliberately did not copy; served statically, the browser reads
 * the same `@font-face` list, finds woff2 first and never asks for the rest.
 *
 * Where this is rendered matters as much as what it renders. It belongs in the surface layout
 * (app/admin/layout.tsx and app/super-admin/layout.tsx), which is synchronous. It used to be in
 * `AdminChrome`/`SuperAdminChrome`, which `await` the signed-in account from the API first -- and
 * React flushes the document head long before that resolves, so these four links were emitted
 * into the <body> instead, where the browser no longer treats them as render-blocking. Rendered
 * from the layout they are in <head>, and React then holds the shell back until they have loaded
 * rather than painting it unstyled.
 *
 * `precedence` is what makes React hoist these into <head> and keep them in this order. All four
 * share one precedence group, so insertion order is preserved: bootstrap, then icons, then the
 * theme, then the preloader — exactly as _AdminLayout.cshtml had them.
 *
 * app.min.css carries its own `@import` of IBM Plex Sans from Google Fonts. That import is the
 * original's and is left untouched, but it does not succeed: this site's Content-Security-Policy
 * allows styles and fonts from its own origin only, so the request is refused and one CSP warning
 * is logged per page load. The typeface comes from minia-fonts.css instead, which serves the same
 * family from /assets/admin/fonts. Deleting the one `@import` line would silence the warning at
 * the cost of app.min.css no longer being the original file; that is a trade worth making
 * deliberately rather than quietly.
 */
const SHEETS = [
  "/assets/admin/css/bootstrap.min.css",
  "/assets/admin/css/icons.min.css",
  "/assets/admin/css/app.min.css",
  "/assets/admin/css/preloader.min.css",
];

export function MiniaStyles() {
  return (
    <>
      {SHEETS.map((href) => (
        <link key={href} rel="stylesheet" href={href} precedence="minia" />
      ))}
    </>
  );
}
