import type { Metadata } from "next";
import { ModerationQueueScreen } from "./ModerationQueueScreen";

export const metadata: Metadata = { title: "Moderation queue" };
export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{
    status?: string;
    plan?: string;
    page?: string;
    decided?: string;
    added?: string;
    q?: string;
    corrected?: string;
  }>;
};

/** The moderation queue on the moderation surface. The screen itself is shared with /super-admin. */
export default function ModerationQueuePage({ searchParams }: Props) {
  return <ModerationQueueScreen surface="admin" searchParams={searchParams} />;
}
