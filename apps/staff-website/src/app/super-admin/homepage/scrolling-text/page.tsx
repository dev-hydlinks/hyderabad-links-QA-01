import type { Metadata } from "next";
import { ScrollingTextScreen } from "@/app/admin/homepage/scrolling-text/ScrollingTextScreen";

export const metadata: Metadata = { title: "Scrolling text" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ done?: string; error?: string }> };

/** The homepage strip. One screen, mounted on both surfaces. */
export default function ScrollingTextPage({ searchParams }: Props) {
  return <ScrollingTextScreen surface="super-admin" searchParams={searchParams} />;
}
