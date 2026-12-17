"use client";

import { useEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { loadGoogleMapsLibrary, loadGoogleMarkerLibrary, getMapTheme, subscribeToMapTheme, DARK_MAP_STYLES } from "@/lib/google-maps";
import { DROP_COLOR, PICKUP_COLOR, pickupPinIcon, pinIcon } from "./use-delivery-route";
import { cn } from "@/lib/utils";

interface LatLng {
  lat: number;
  lng: number;
}

export interface DeliveryStopPin {
  location: LatLng;
  label: string;
  done: boolean;
}

interface DeliveryStopsMapProps {
  pickup: LatLng;
  pickupDone: boolean;
  stops: DeliveryStopPin[];
  mapClassName?: string;
}

// A still picture of one delivery's whole route — pickup + every numbered
// stop, color-coded done/pending — for whenever WorkerTrackingMap has
// nothing live to show (no worker en route yet, or the route is already
// finished). Same pin art as the posting flow's DeliveryRouteMap
// (pickupPinIcon/pinIcon from use-delivery-route) so a booking looks the
// same whether you're creating it or watching it play out.
export default function DeliveryStopsMap({ pickup, pickupDone, stops, mapClassName }: DeliveryStopsMapProps) {
  const mapDivRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markersRef = useRef<google.maps.Marker[]>([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let unsubscribeTheme: (() => void) | null = null;
    Promise.all([loadGoogleMapsLibrary(), loadGoogleMarkerLibrary()])
      .then(([{ Map }]) => {
        if (cancelled || !mapDivRef.current) return;
        const map = new Map(mapDivRef.current, {
          center: pickup,
          zoom: 13,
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
    // Map is created once per mount; the pickup/stops effect below handles
    // every later update imperatively.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A cheap, stable key so this only re-runs when a point or its done state
  // actually changes, not on every parent re-render.
  const pointsKey = `${pickup.lat}:${pickup.lng}:${pickupDone}|${stops.map((s) => `${s.location.lat}:${s.location.lng}:${s.done}`).join("|")}`;

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    let cancelled = false;
    loadGoogleMarkerLibrary().then(({ Marker }) => {
      if (cancelled || !mapRef.current) return;
      markersRef.current.forEach((m) => m.setMap(null));
      markersRef.current = [];

      const bounds = new google.maps.LatLngBounds();

      const pickupMarker = new Marker({
        map: mapRef.current,
        position: pickup,
        icon: pickupPinIcon(pickupDone ? DROP_COLOR : PICKUP_COLOR),
        title: "Pick-up",
      });
      markersRef.current.push(pickupMarker);
      bounds.extend(pickup);

      stops.forEach((stop) => {
        const marker = new Marker({
          map: mapRef.current!,
          position: stop.location,
          icon: pinIcon(stop.label, stop.done ? DROP_COLOR : PICKUP_COLOR),
          title: `Stop ${stop.label}`,
        });
        markersRef.current.push(marker);
        bounds.extend(stop.location);
      });

      if (stops.length === 0) {
        mapRef.current.setCenter(pickup);
        mapRef.current.setZoom(14);
      } else {
        mapRef.current.fitBounds(bounds, 48);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, pointsKey]);

  return (
    <div className={cn("relative h-56 w-full overflow-hidden rounded-lg border border-input", mapClassName)}>
      <p className="sr-only">
        {`Showing the pick-up and ${stops.length} drop-off${stops.length === 1 ? "" : "s"} for this delivery.`}
      </p>
      <div ref={mapDivRef} className="h-full w-full" />
      {!ready && !loadError && <Skeleton className="absolute inset-0 rounded-none" />}
      {loadError && (
        <div className="absolute inset-0 flex items-center justify-center bg-secondary px-4 text-center text-sm text-destructive">
          Couldn&apos;t load the map.
        </div>
      )}
    </div>
  );
}
