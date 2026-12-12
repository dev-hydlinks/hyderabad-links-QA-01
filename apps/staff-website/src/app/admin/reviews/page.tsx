import type { Metadata } from "next";
import { ReviewsScreen } from "./ReviewsScreen";

export const metadata: Metadata = { title: "Review moderation" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ status?: string; page?: string; decided?: string }> };

/** The review queue on the moderation surface. The screen itself is shared with /super-admin. */
export default function ReviewModerationPage({ searchParams }: Props) {
  return <ReviewsScreen surface="admin" searchParams={searchParams} />;
}
