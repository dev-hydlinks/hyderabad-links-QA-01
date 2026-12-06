import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";
import { getPageMeta, withPageMeta } from "@/lib/api";
import { absoluteUrl } from "@/lib/format";

export async function generateMetadata(): Promise<Metadata> {
  const applied = withPageMeta({ title: "Terms of use" }, await getPageMeta("static", "terms"));

  return {
    ...applied,
    /* A canonical even though the page is noindex. It is not redundant: `?utm_source=` and every
       other tracking parameter makes a separate address of this page, and without a canonical each
       of those is its own URL for a crawler to fetch and a link to point at. `check-seo-coverage`
       does not require one here -- it skips noindex pages -- which is why these were missing. */
    alternates: { canonical: absoluteUrl("/terms") },
    /* Not indexed while the text is a placeholder: a search result leading to "coming soon" is
       worse than no search result, and these pages are linked from the footer anyway. The page's
       own directive survives an override, which can only ever add noindex, never remove it. */
    robots: applied.robots ?? { index: false, follow: true },
  };
}

export default function TermsPage() {
  return (
    <LegalPage title="Terms of use">
      These are the rules for using this site — what we promise, what we expect of businesses that
      list here, and what happens if a listing breaks them.
    </LegalPage>
  );
}
