import path from "node:path";
import type { NextConfig } from "next";

const monorepoRoot = path.join(__dirname, "../../");

/* Content-Security-Policy.
 *
 * `script-src` keeps 'unsafe-inline' because Next.js's App Router inlines the scripts that hydrate
 * a page, and removing it needs a per-request nonce threaded through middleware -- a change worth
 * making deliberately rather than as part of a security pass, since getting it wrong means a blank
 * page. What this policy does buy, even with that allowance, is real: no plugins (`object-src`), no
 * base-tag hijack (`base-uri`), nobody framing the site (`frame-ancestors`), and no connections,
 * images, fonts or frames from anywhere this list does not name.
 *
 * 'unsafe-inline' for styles is Tailwind and Next's injected style tags.
 *
 * **Cashfree's checkout, and why each host is where it is.** The browser never holds a Cashfree
 * credential: our own API creates the order with the client secret and hands back only a payment
 * session id. What the browser then runs is Cashfree's JS SDK, and these entries are what that SDK
 * actually does, read off the SDK itself rather than guessed:
 *
 * - `script-src https://sdk.cashfree.com` -- the npm package is a loader; the SDK is
 *   `https://sdk.cashfree.com/js/v3/cashfree.js`, which Cashfree requires be loaded from their CDN
 *   rather than bundled.
 * - `frame-src https://sdk.cashfree.com` -- initialising the SDK appends a hidden `ping_atom.html`
 *   iframe from that host, on every page that loads it.
 * - `form-action` and `frame-src` for `sandbox.cashfree.com` and `api.cashfree.com` -- with
 *   `redirectTarget: "_self"` the SDK does not set `location`: it builds a form and POSTs the
 *   payment session to `<host>/pg/view/sessions/checkout`. `form-action 'self'` alone blocks that
 *   POST, and the payment then simply never starts -- silently, which is exactly how this was
 *   found. The narrow-viewport path of the same call opens that host in a modal iframe instead,
 *   which is why both hosts are also in `frame-src`. Sandbox and production are different origins
 *   and a deployment uses one or the other; QA uses sandbox only.
 * - `payments.cashfree.com` / `payments-test.cashfree.com` -- the hosted flow finishes through
 *   their `thankyou/process` page before returning the browser to our API.
 *
 * `connect-src` stays `'self'`: the SDK makes no fetch or XHR from this origin, it works through
 * frames and form posts, and the browser still talks only to this site's own server
 * (CLAUDE.md: it never calls the API directly).
 *
 * No card or UPI detail is ever entered on this origin -- those fields live on Cashfree's own
 * pages -- and nothing here can grant a subscription: the API verifies every payment with Cashfree
 * server to server before anything is granted.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://sdk.cashfree.com",
  "style-src 'self' 'unsafe-inline'",
  // Listing photos come from Blob Storage or a CDN, and both are configured at deploy time rather
  // than known here, so https: is as tight as this can honestly be. data: is for inline SVG icons.
  "img-src 'self' data: https:",
  /* A listing's video is a <video> element, and CSP treats that as `media-src` -- which falls back
     to `default-src 'self'` when it is absent. It was absent, so every uploaded video was refused
     by the browser before a byte was fetched: the player rendered, showed its black box and stayed
     at 0:00 with `networkState: NETWORK_NO_SOURCE`, and nothing on the page could say why. The file
     and the bucket were innocent, which is what made it look like a broken upload.

     Same host and same reasoning as `img-src` above -- the public base URL is `Media:PublicBaseUrl`,
     configured per environment -- so this is as tight as that line can honestly be. */
  "media-src 'self' https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self' https://sdk.cashfree.com https://sandbox.cashfree.com https://api.cashfree.com https://payments.cashfree.com https://payments-test.cashfree.com",
  "form-action 'self' https://sandbox.cashfree.com https://api.cashfree.com https://payments.cashfree.com https://payments-test.cashfree.com",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  output: "standalone", // small, self-contained build for Azure App Service
  outputFileTracingRoot: monorepoRoot,
  turbopack: { root: monorepoRoot },
  poweredByHeader: false,

  /* Every upload on this site goes through a Server Action, and Next.js caps a Server Action body
     at 1 MB unless it is told otherwise. A photo is at most 500 KB, so photos always worked; a
     video is allowed up to 5 MiB (`MAX_VIDEO_BYTES`), so every video over 1 MB was rejected by the
     framework before the action ran. The owner saw no upload error -- the request never reached our
     code -- only the page's error boundary saying the page could not be loaded, with a digest and
     nothing to act on.

     8 MB, not 5: the body is multipart form data, so it carries boundaries, headers and the other
     fields besides the file itself, and a limit set exactly at the file limit would refuse a file
     that is exactly at it. The real control is still the API, which re-checks the size and walks
     the container's own bytes. */
  experimental: {
    serverActions: { bodySizeLimit: "8mb" },
  },

  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },

  /* The customer half of the account moved out of /account and into /my when customers became an
     identity of their own. These two paths were live, so they are redirected rather than left to
     404 -- and permanently, because they are never coming back: /account is the business owner's
     dashboard now, and a customer has no session that would open it. */
  async redirects() {
    return [
      { source: "/account/favourites", destination: "/my/saved", permanent: true },
      { source: "/account/chat", destination: "/my/chat", permanent: true },
    ];
  },
};

export default nextConfig;
