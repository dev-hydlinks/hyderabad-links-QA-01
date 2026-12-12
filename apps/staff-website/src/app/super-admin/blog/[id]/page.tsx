import type { Metadata } from "next";
import { EditPostScreen } from "@/app/admin/blog/[id]/EditPostScreen";

export const metadata: Metadata = { title: "Edit post", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ done?: string }>;
};

/** Editing a post. One screen, mounted on both surfaces. */
export default function EditPostPage({ searchParams, params }: Props) {
  return <EditPostScreen surface="super-admin" searchParams={searchParams} params={params} />;
}
