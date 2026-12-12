import type { Metadata } from "next";
import { AdminChrome } from "@/components/AdminChrome";

/* The chrome lives here rather than inside ServicesScreen, because that screen is now mounted on
   both surfaces: /admin/services wraps it in AdminChrome and /super-admin/services in
   SuperAdminChrome. A screen that wraps itself can only ever belong to one of them. */
export const metadata: Metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function ServicesLayout({ children }: { children: React.ReactNode }) {
  return <AdminChrome>{children}</AdminChrome>;
}
