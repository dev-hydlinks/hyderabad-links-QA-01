import type { Metadata } from "next";
import { BlogListScreen } from "./BlogListScreen";

export const metadata: Metadata = { title: "Blog" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ page?: string; done?: string; error?: string }> };

/** The blog index. One screen, mounted on both surfaces. */
export default function BlogListPage({ searchParams }: Props) {
  return <BlogListScreen surface="admin" searchParams={searchParams} />;
}
