import type { Metadata } from "next";
import { LocationsScreen } from "@/app/admin/locations/LocationsScreen";

export const metadata: Metadata = { title: "Locations" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ done?: string; error?: string }> };

/** Areas and localities. One screen, mounted on both surfaces. */
export default function LocationsPage({ searchParams }: Props) {
  return <LocationsScreen surface="super-admin" searchParams={searchParams} />;
}
