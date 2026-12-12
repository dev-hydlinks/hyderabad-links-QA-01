import type { Metadata } from "next";
import { SeoScreen } from "@/app/admin/seo/SeoScreen";

export const metadata: Metadata = { title: "SEO" };
export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{
    done?: string;
    error?: string;
    /** What was typed into the listing search box. */
    q?: string;
    /** The id of the listing chosen from those results. */
    listing?: string;
    /** The id of the category or subcategory being worked on. */
    category?: string;
    /** The id of the area being worked on. */
    locality?: string;
  }>;
};

/** Page titles and descriptions. One screen, mounted on both surfaces. */
export default function SeoPage({ searchParams }: Props) {
  return <SeoScreen surface="super-admin" searchParams={searchParams} />;
}
