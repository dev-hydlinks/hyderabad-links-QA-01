import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/format";

/**
 * Everything behind a sign-in is disallowed, and the sitemap is named here so a crawler finds it
 * without being submitted one.
 *
 * `/my` is on the list. It was missing, which meant the customer area — saved businesses, chat,
 * profile — was crawlable as far as robots.txt was concerned. Its pages set
 * `robots: { index: false, follow: false }` in the layout, so nothing was indexed; but a disallow
 * is the cheaper and earlier control, and the asymmetry with `/account` was an oversight rather
 * than a decision.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/dashboard",
          "/account",
          "/my",
          "/login",
          "/onboarding",
          "/api/",
          "/health",
        ],
      },
    ],
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
