import type { Metadata } from "next";
import { ReviewsScreen } from "@/app/admin/reviews/ReviewsScreen";

export const metadata: Metadata = { title: "Review moderation" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ status?: string; page?: string; decided?: string }> };

/**
 * The review queue on the platform surface.
 *
 * The same screen the moderation surface renders, inside `SuperAdminChrome` instead: one
 * implementation, two mounts, and the surface decides where its links go.
 */
export default function ReviewModerationPage({ searchParams }: Props) {
  return <ReviewsScreen surface="super-admin" searchParams={searchParams} />;
}
