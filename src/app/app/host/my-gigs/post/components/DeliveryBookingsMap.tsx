"use client";

import { useEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { loadGoogleMapsLibrary, loadGoogleMarkerLibrary, getMapTheme, subscribeToMapTheme, DARK_MAP_STYLES } from "@/lib/google-maps";
import { isActiveGigStatus, type HostGig } from "@/lib/host-gigs";

const ACTIVE_COLOR = "#16a34a";
const HISTORY_COLOR = "#9ca3af";

function dotIcon(color: string): google.maps.Icon {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22"><circle cx="11" cy="11" r="8" fill="${color}" stroke="white" stroke-width="2.5"/></svg>`;
  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new google.maps.Size(22, 22),
    anchor: new google.maps.Point(11, 11),
  };
}

interface DeliveryBookingsMapProps {
  gigs: HostGig[];
  onSelect?: (gig: HostGig) => void;
}

// Plots every one of the host's delivery bookings as a pickup-location pin
// (green = active, gray = history) — the "My Deliveries" dashboard's map,
// separate from DeliveryRouteMap (which draws one gig's own pickup+stops
// while posting). No existing component plots many gigs at once, so this
// builds its own markers with the same loadGoogleMapsLibrary()/
// loadGoogleMarkerLibrary() loaders every other map on the site already uses.
export default function DeliveryBookingsMap({ gigs, onSelect }: DeliveryBookingsMapProps) {
  const mapDivRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markersRef = useRef<google.maps.Marker[]>([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);

  // onSelect is a fresh closure every render in the parent — read through a
  // ref so the marker-sync effect below doesn't need it as a dependency.
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    let cancelled = false;
    let unsubscribeTheme: (() => void) | null = null;
    Promise.all([loadGoogleMapsLibrary(), loadGoogleMarkerLibrary()])
      .then(([{ Map }]) => {
        if (cancelled || !mapDivRef.current) return;
        const map = new Map(mapDivRef.current, {
          center: { lat: 20, lng: 0 },
          zoom: 2,
          disableDefaultUI: true,
          zoomControl: true,
          clickableIcons: false,
          styles: getMapTheme() === "dark" ? DARK_MAP_STYLES : undefined,
        });
        mapRef.current = map;
        unsubscribeTheme = subscribeToMapTheme((theme) => {
          map.setOptions({ styles: theme === "dark" ? DARK_MAP_STYLES : [] });
        });
        setReady(true);
      })
      .catch((err) => {
        console.error("Failed to load Google Maps:", err);
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
      unsubscribeTheme?.();
    };
    // Runs once on mount — markers afterward are managed imperatively below.
  }, []);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    let cancelled = false;
    loadGoogleMarkerLibrary().then(({ Marker }) => {
      if (cancelled || !mapRef.current) return;
      markersRef.current.forEach((m) => m.setMap(null));
      markersRef.current = [];

      const located = gigs.filter((g): g is HostGig & { location: { lat: number; lng: number } } => !!g.location);
      if (located.length === 0) return;

      const bounds = new google.maps.LatLngBounds();
      located.forEach((gig) => {
        const marker = new Marker({
          map: mapRef.current!,
          position: gig.location,
          icon: dotIcon(isActiveGigStatus(gig.status) ? ACTIVE_COLOR : HISTORY_COLOR),
          title: gig.title,
        });
        marker.addListener("click", () => onSelectRef.current?.(gig));
        markersRef.current.push(marker);
        bounds.extend(gig.location);
      });

      if (located.length === 1) {
        mapRef.current.setCenter(located[0].location);
        mapRef.current.setZoom(14);
      } else {
        mapRef.current.fitBounds(bounds, 48);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [ready, gigs]);

  const locatedCount = gigs.filter((g) => g.location).length;
  const hasLocatedGig = locatedCount > 0;

  return (
    <div
      className="relative h-80 w-full overflow-hidden rounded-lg border border-input lg:h-[44rem]"
      role="region"
      aria-label="Map of your delivery bookings"
    >
      {/* A map canvas has no text content of its own — this summary is the
          text alternative screen readers need; the actual interactive list
          of bookings (with the same title/status/pay info) is the sidebar
          list next to this map, so it isn't duplicated row-by-row here. */}
      <p className="sr-only">
        {hasLocatedGig
          ? `Showing pickup locations for ${locatedCount} delivery booking${locatedCount === 1 ? "" : "s"}, color-coded by active or history status.`
          : "No delivery bookings with a pickup location yet."}
      </p>
      <div ref={mapDivRef} className="h-full w-full" />
      {!ready && !loadError && <Skeleton className="absolute inset-0 rounded-none" />}
      {loadError && (
        <div className="absolute inset-0 flex items-center justify-center bg-secondary px-4 text-center text-sm text-destructive">
          Couldn&apos;t load the map.
        </div>
      )}
      {ready && !hasLocatedGig && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/60 px-4 text-center text-sm text-muted">
          Your delivery bookings will show up here.
        </div>
      )}
      {ready && hasLocatedGig && (
        <div className="absolute bottom-2 left-2 flex items-center gap-3 rounded-md bg-background px-2.5 py-1.5 text-xs text-ink shadow">
          <span className="flex items-center gap-1.5">
            <span className="size-2 shrink-0 rounded-full bg-[#16a34a]" aria-hidden="true" />
            Active
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2 shrink-0 rounded-full bg-[#9ca3af]" aria-hidden="true" />
            History
          </span>
        </div>
      )}
    </div>
  );
}
