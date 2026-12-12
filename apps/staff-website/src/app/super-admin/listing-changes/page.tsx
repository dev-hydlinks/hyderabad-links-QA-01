import type { Metadata } from "next";
import { ListingChangesScreen } from "@/app/admin/listing-changes/ListingChangesScreen";

export const metadata: Metadata = { title: "Listing changes" };
export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{ status?: string; listing?: string; decided?: string }>;
};

/** Owner edits awaiting a decision. One screen, mounted on both surfaces. */
export default function ListingChangesPage({ searchParams }: Props) {
  return <ListingChangesScreen surface="super-admin" searchParams={searchParams} />;
}
