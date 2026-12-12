import type { Metadata } from "next";
import { ReportsScreen } from "./ReportsScreen";

export const metadata: Metadata = { title: "Reports" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ status?: string; page?: string; decided?: string }> };


/** Abuse reports. One screen, mounted on both surfaces; the surface decides its links. */
export default function ReportsPage({ searchParams }: Props) {
  return <ReportsScreen surface="admin" searchParams={searchParams} />;
}
