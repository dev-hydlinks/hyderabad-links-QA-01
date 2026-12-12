import type { Metadata } from "next";
import { ServicesScreen } from "./ServicesScreen";

export const metadata: Metadata = { title: "Service requests" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ status?: string }> };

/** Service requests from owners. One screen, mounted on both surfaces. */
export default function ServiceRequestsPage({ searchParams }: Props) {
  return <ServicesScreen surface="admin" searchParams={searchParams} />;
}
