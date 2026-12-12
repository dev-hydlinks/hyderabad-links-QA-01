import type { Metadata } from "next";
import { NewPostScreen } from "@/app/admin/blog/new/NewPostScreen";

export const metadata: Metadata = { title: "Write a post", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Writing a post. One screen, mounted on both surfaces. */
export default function NewPostPage() {
  return <NewPostScreen surface="super-admin" />;
}
