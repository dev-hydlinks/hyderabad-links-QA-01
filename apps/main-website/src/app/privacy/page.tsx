import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";
import { getPageMeta, withPageMeta } from "@/lib/api";
import { absoluteUrl } from "@/lib/format";

export async function generateMetadata(): Promise<Metadata> {
  const applied = withPageMeta({ title: "Privacy policy" }, await getPageMeta("static", "privacy"));

  // As on the terms page: an override may add noindex but never take this page's own away.
  return {
    ...applied,
    /* A canonical even though the page is noindex. It is not redundant: `?utm_source=` and every
       other tracking parameter makes a separate address of this page, and without a canonical each
       of those is its own URL for a crawler to fetch and a link to point at. `check-seo-coverage`
       does not require one here -- it skips noindex pages -- which is why these were missing. */
    alternates: { canonical: absoluteUrl("/privacy") },
    robots: applied.robots ?? { index: false, follow: true },
  };
}

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy">
      What we collect when you use this site, why we collect it, how long we keep it, and how to ask
      us to delete it.
    </LegalPage>
  );
}
