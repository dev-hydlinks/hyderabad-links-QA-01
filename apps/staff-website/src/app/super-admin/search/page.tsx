import type { Metadata } from "next";
import { SearchScreen } from "@/app/admin/search/SearchScreen";

export const metadata: Metadata = { title: "Search" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ done?: string; error?: string }> };

/** Search synonyms and placeholders. One screen, mounted on both surfaces. */
export default function SearchTuningPage({ searchParams }: Props) {
  return <SearchScreen surface="super-admin" searchParams={searchParams} />;
}
