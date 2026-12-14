"use client";

import { useEffect, useState } from "react";
import type { GeoPoint } from "firebase/firestore";
import { useAppSelector } from "@/store/hooks";

// The host's own location: profile's last known spot, refined by the
// browser — same pattern WorkersOnlineCard.tsx established.
export function useHostLocation(): { lat: number; lng: number } | null {
  const profile = useAppSelector((root) => root.user.profile) as { location?: GeoPoint } | null | undefined;
  const [freshLocation, setFreshLocation] = useState<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => setFreshLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => {},
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 300_000 }
    );
  }, []);

  return freshLocation ?? (profile?.location ? { lat: profile.location.latitude, lng: profile.location.longitude } : null);
}
