import path from "node:path";
import type { NextConfig } from "next";

const monorepoRoot = path.join(__dirname, "../../");

/* Content-Security-Policy. The one notable header this project was missing.
 *
 * `script-src` keeps 'unsafe-inline' because Next.js's App Router inlines the scripts that hydrate
 * a page, and removing it needs a per-request nonce threaded through middleware — a change worth
 * making deliberately rather than as part of a security pass, since getting it wrong means a blank
 * page. What this policy does buy, even with that allowance, is real: no plugins (`object-src`), no
 * base-tag hijack (`base-uri`), nobody framing the site (`frame-ancestors`), no form posting to
 * another origin (`form-action`), and no connections, images, fonts or frames from anywhere this
 * list does not name.
 *
 * PayU's checkout is named in **form-action**, and that is the one that matters: paying is a
 * top-level form POST from this origin to PayU's hosted page, and `form-action 'self'` alone blocks
 * it — silently, with the payment simply never starting. Both hosts are listed because the test and
 * live environments are different origins and a deployment uses one or the other.
 *
 * Nothing else is granted to PayU, deliberately. Their page replaces this one rather than opening in
 * a frame, so there is no `frame-src` entry and no third-party script: no PayU JavaScript runs on
 * this origin, and card and UPI details are entered on their page, which is the point — they never
 * touch this site.
 *
 * 'unsafe-inline' for styles is Tailwind and Next's injected style tags.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  // Listing photos come from Blob Storage or a CDN, and both are configured at deploy time rather
  // than known here, so https: is as tight as this can honestly be. data: is for inline SVG icons.
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  // The browser talks only to this site's own server (CLAUDE.md: it never calls the API directly).
  "connect-src 'self'",
  // Paying posts a signed form to PayU. Nothing else may be posted off this origin.
  "form-action 'self' https://secure.payu.in https://test.payu.in",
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

].filter(Boolean);

const nextConfig: NextConfig = {
  output: "standalone", // small, self-contained build for Azure App Service
  outputFileTracingRoot: monorepoRoot,
  turbopack: { root: monorepoRoot },
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  /* The customer half of the account moved out of /account and into /my when customers became an
     identity of their own. These two paths were live, so they are redirected rather than left to
     404 — and permanently, because they are never coming back: /account is the business owner's
     dashboard now, and a customer has no session that would open it. */
  async redirects() {
    return [
      { source: "/account/favourites", destination: "/my/saved", permanent: true },
      { source: "/account/chat", destination: "/my/chat", permanent: true },
    ];
  },
};

export default nextConfig;
