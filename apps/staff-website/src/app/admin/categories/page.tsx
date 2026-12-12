import type { Metadata } from "next";
import { CategoriesScreen } from "./CategoriesScreen";

export const metadata: Metadata = { title: "Categories" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ done?: string; error?: string }> };

/** Categories and subcategories. One screen, mounted on both surfaces. */
export default function CategoriesPage({ searchParams }: Props) {
  return <CategoriesScreen surface="admin" searchParams={searchParams} />;
}
