import type { Metadata } from "next";
import { ListingDecisionScreen } from "./ListingDecisionScreen";

export const metadata: Metadata = { title: "Review listing" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ added?: string; live?: string }> };

/** One listing and the decision on it, on the moderation surface. Shared with /super-admin. */
export default function ReviewListingPage({ params, searchParams }: Props) {
  return <ListingDecisionScreen surface="admin" params={params} searchParams={searchParams} />;
}
