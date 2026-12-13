import type { Metadata } from "next";
import { ModerationQueueScreen } from "@/app/admin/listings/ModerationQueueScreen";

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

/**
 * The moderation queue on the platform surface.
 *
 * The same screen the moderation surface renders, inside `SuperAdminChrome` instead: one
 * implementation, two mounts, and the surface decides where its links go.
 *
 * It is called `moderation` rather than `listings` because `/super-admin/listings` is already the
 * platform owner's listing *management* screen — create, edit, delete, feature, drill down by
 * category. Triaging what owners have submitted is a different job, and this is the screen that
 * was missing: a super admin could manage listings and could not approve one.
 */
export default function ModerationQueuePage({ searchParams }: Props) {
  return <ModerationQueueScreen surface="super-admin" searchParams={searchParams} />;
}
