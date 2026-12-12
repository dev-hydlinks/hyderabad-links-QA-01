import type { Metadata } from "next";
import { PopularCategoriesScreen } from "@/app/admin/homepage/popular-categories/PopularCategoriesScreen";

export const metadata: Metadata = { title: "Popular categories" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ done?: string; error?: string }> };

/** Which categories the homepage shows. One screen, mounted on both surfaces. */
export default function PopularCategoriesPage({ searchParams }: Props) {
  return <PopularCategoriesScreen surface="super-admin" searchParams={searchParams} />;
}
