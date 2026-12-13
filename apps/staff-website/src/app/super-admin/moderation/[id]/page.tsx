import type { Metadata } from "next";
import { ListingDecisionScreen } from "@/app/admin/listings/[id]/ListingDecisionScreen";

export const metadata: Metadata = { title: "Review listing" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ added?: string; live?: string }> };

/**
 * One listing and the decision on it, on the platform surface.
 *
 * Approve, reject, suspend, reinstate, ask the owner to correct something, correct it here: the
 * same screen and the same six actions the moderation surface has, which is the whole point.
 */
export default function ReviewListingPage({ params, searchParams }: Props) {
  return <ListingDecisionScreen surface="super-admin" params={params} searchParams={searchParams} />;
}
