import type { Metadata } from "next";
import { SuggestionsScreen } from "@/app/admin/suggestions/SuggestionsScreen";

export const metadata: Metadata = { title: "Requests" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ status?: string; done?: string; error?: string }> };

/** Owner requests for a missing area or category. One screen, mounted on both surfaces. */
export default function SuggestionsPage({ searchParams }: Props) {
  return <SuggestionsScreen surface="super-admin" searchParams={searchParams} />;
}
