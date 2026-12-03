"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { loadGoogleMapsLibrary, loadGoogleMarkerLibrary } from "@/lib/google-maps";
import { Skeleton } from "@/components/ui/skeleton";

// Pick-up (amber) / drop-off (green) pin colors — matches the app's own
// route_pins.dart palette, for visual parity on the one place a real map
// still renders a route gig's two points.
const PICKUP_PIN_COLOR = "#F59E0B";
const DROPOFF_PIN_COLOR = "#16A34A";

// A simple colored teardrop pin as a data URI — cheap to build per marker,
// no extra asset to ship, and (unlike AdvancedMarkerElement/PinElement) works
// with the plain google.maps.Marker this component already uses.
function pinIcon(color: string): google.maps.Icon {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="42" viewBox="0 0 32 42"><path d="M16 0C7.163 0 0 7.163 0 16c0 11 16 26 16 26s16-15 16-26C32 7.163 24.837 0 16 0z" fill="${color}" stroke="white" stroke-width="2"/><circle cx="16" cy="16" r="6" fill="white"/></svg>`;
  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new google.maps.Size(32, 42),
    anchor: new google.maps.Point(16, 42),
  };
}

interface GigLocationMapProps {
  location: { lat: number; lng: number };
  // Drop-off point (see lib/gig-route.ts) — when set, both pins are shown
  // and the map frames both instead of centering on just the pick-up.
  dropoff?: { lat: number; lng: number } | null;
}

// Read-only — unlike the gig-posting picker (LocationMapPicker.tsx), there's
// nothing to drag or search here, so this uses a real Marker pinned to the
// exact coordinate rather than the picker's "fixed at screen-center" CSS pin,
// which would drift away from the actual location as soon as the map is
// panned for a closer look.
export default function GigLocationMap({ location, dropoff }: GigLocationMapProps) {
  const mapDivRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([loadGoogleMapsLibrary(), loadGoogleMarkerLibrary()])
      .then(([{ Map }, { Marker }]) => {
        if (cancelled || !mapDivRef.current) return;
        const map = new Map(mapDivRef.current, {
          center: location,
          zoom: 15,
          disableDefaultUI: true,
          zoomControl: true,
          clickableIcons: false,
        });
        if (dropoff) {
          new Marker({ map, position: location, icon: pinIcon(PICKUP_PIN_COLOR), title: "Pick-up" });
          new Marker({ map, position: dropoff, icon: pinIcon(DROPOFF_PIN_COLOR), title: "Drop-off" });
          const bounds = new google.maps.LatLngBounds();
          bounds.extend(location);
          bounds.extend(dropoff);
          map.fitBounds(bounds, 48);
        } else {
          new Marker({ map, position: location });
        }
        setReady(true);
      })
      .catch((err) => {
        console.error("Failed to load Google Maps:", err);
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
    // `location`/`dropoff` are fixed for the lifetime of this read-only view
    // — no need to re-init the map if they somehow changed identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="relative h-48 w-full overflow-hidden rounded-lg border border-input">
      <div ref={mapDivRef} className="h-full w-full" />

      {!ready && !loadError && (
        <Skeleton className="absolute inset-0 rounded-none" />
      )}

      {loadError && (
        <div className="absolute inset-0 flex items-center justify-center bg-secondary px-4 text-center text-sm text-destructive">
          Couldn&apos;t load the map.
        </div>
      )}
    </div>
  );
}
