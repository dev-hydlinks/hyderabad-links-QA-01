import type { Metadata } from "next";
import { AdminChrome } from "@/components/AdminChrome";

export const metadata: Metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * The dashboard inside the admin shell.
 *
 * A layout of its own rather than the chrome inside the page, which is the convention every other
 * admin section follows -- and the reason is in QA_STATUS 31p: a screen that wraps itself cannot be
 * mounted on the other surface. This one is not shared, but the convention is what makes that
 * visible at a glance.
 */
export default function AdminOverviewLayout({ children }: { children: React.ReactNode }) {
  return <AdminChrome>{children}</AdminChrome>;
}
