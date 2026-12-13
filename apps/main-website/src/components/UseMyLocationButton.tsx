"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { RawListingParams } from "@/lib/listing-criteria";

type Props = {
  /** Where to go: `/search` or `/listings`. */
  basePath: string;
  /** The query string this page is showing, so every other filter survives the trip. */
  params: RawListingParams;
  /** Kilometres to narrow to once a location is known. Omitted leaves the radius unset. */
  radiusKm?: number;
};

/**
 * "Use my location", for a results page that has no area picker of its own to ask through.
 *
 * It asks the browser for coordinates only when pressed, then reloads the same page with `lat`,
 * `lng` and `sort=distance` added — so distances are measured from where the visitor actually is,
 * and the result is an ordinary shareable URL.
 *
 * <b>Refusal is a normal outcome, not an error.</b> A blocked or unavailable location leaves the
 * page exactly as it was and says so in a line of text. Nothing invents a position and nothing
 * falls back to the middle of the city, because the API returns `distanceMetres: null` without a
 * point and a card then shows no distance at all — which is the only honest answer.
 */
export function UseMyLocationButton({ basePath, params, radiusKm }: Props) {
  const router = useRouter();
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  function go(lat: number, lng: number) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      // `page` is dropped: a new ordering starts again at the first page. `locality` is dropped
      // because the visitor's own position replaces the area they had picked to measure from --
      // keeping both would leave the area as a hard filter over a "nearest first" list.
      if (value === undefined || value === "" || key === "page" || key === "locality") continue;
      if (key === "lat" || key === "lng" || key === "radiusKm" || key === "sort") continue;
      query.set(key, value);
    }
    query.set("lat", lat.toFixed(5));
    query.set("lng", lng.toFixed(5));
    if (radiusKm !== undefined) query.set("radiusKm", String(radiusKm));
    query.set("sort", "distance");
    router.push(`${basePath}?${query.toString()}`);
  }

  function useMyLocation() {
    setNotice(null);
    // Truthiness rather than "geolocation" in navigator: some browsers expose the property but
    // leave it empty, and an insecure origin can too.
    if (!navigator.geolocation) {
      setNotice("Your browser cannot share its location, so distances are not available.");
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        go(position.coords.latitude, position.coords.longitude);
      },
      () => {
        setLocating(false);
        setNotice("We could not get your location (it may be blocked), so distances are not available.");
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <button
        type="button"
        onClick={useMyLocation}
        disabled={locating}
        className="inline-flex min-h-6 items-center cursor-pointer font-medium text-brand-700 underline-offset-2 hover:underline disabled:opacity-60"
      >
        {locating ? "Finding your location..." : "Use my location to sort by distance"}
      </button>
      <p aria-live="polite" className={notice ? "text-red-700" : "text-neutral-500"}>
        {notice ?? ""}
      </p>
    </div>
  );
}
