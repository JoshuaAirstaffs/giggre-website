"use client";

import { useEffect, useRef, useState } from "react";
import {
  loadGoogleMapsLibrary,
  loadGooglePlacesLibrary,
  loadGoogleMarkerLibrary,
  loadGoogleGeometryLibrary,
  fetchDrivingRoute,
  getMapTheme,
  subscribeToMapTheme,
  DARK_MAP_STYLES,
} from "@/lib/google-maps";
import { haversineKm } from "@/lib/browse-gigs";
import { reverseGeocode, type GigLocation, type GigPlace } from "@/lib/post-gig";

export const PICKUP_COLOR = "#111827";
export const DROP_COLOR = "#16a34a";

// Drop-offs get a flag glyph (the stop-order number lives in the small
// corner badge instead) — mirrors pickupPinIcon's package glyph so every pin
// on the route reads as an icon first, with the number/letter as secondary
// detail rather than the only thing on the pin.
export function pinIcon(label: string, color: string): google.maps.Icon {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="44" viewBox="0 0 34 44"><path d="M17 0C7.611 0 0 7.611 0 17c0 11.75 17 27 17 27s17-15.25 17-27C34 7.611 26.389 0 17 0z" fill="${color}" stroke="white" stroke-width="2"/><circle cx="17" cy="17" r="11" fill="white"/><g transform="translate(9,9) scale(0.6667)" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V3"/><path d="M5 3h13l-5 4 5 4H5"/></g><circle cx="25" cy="9" r="7" fill="${color}" stroke="white" stroke-width="1.5"/><text x="25" y="12" font-family="sans-serif" font-size="9" font-weight="700" text-anchor="middle" fill="white">${label}</text></svg>`;
  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new google.maps.Size(34, 44),
    anchor: new google.maps.Point(17, 44),
  };
}

// Pickup gets a package glyph (lucide's "package" icon, scaled to fit the
// pin's white circle) instead of a "P" label — drops keep their numbered
// pinIcon() so the route order still reads at a glance.
export function pickupPinIcon(color: string): google.maps.Icon {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="44" viewBox="0 0 34 44"><path d="M17 0C7.611 0 0 7.611 0 17c0 11.75 17 27 17 27s17-15.25 17-27C34 7.611 26.389 0 17 0z" fill="${color}" stroke="white" stroke-width="2"/><circle cx="17" cy="17" r="11" fill="white"/><g transform="translate(9,9) scale(0.6667)" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16.5 9.4 7.55 4.24"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></g></svg>`;
  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new google.maps.Size(34, 44),
    anchor: new google.maps.Point(17, 44),
  };
}

export interface DeliveryStop {
  location: GigLocation;
  address: string;
  place: GigPlace | null;
}

export interface DeliveryDrop extends DeliveryStop {
  id: string;
  note: string;
}

export interface DeliveryRouteState {
  pickup: DeliveryStop | null;
  drops: DeliveryDrop[];
  km: number;
  roadKnown: boolean;
}

export type DeliveryMode = { kind: "pickup" } | { kind: "add" } | { kind: "move"; id: string } | null;

let dropIdSeq = 0;
const newDropId = () => `drop-${++dropIdSeq}`;

// All the state/refs/effects behind the multi-stop delivery map — split out
// of what used to be a single DeliveryRouteMap component so the map canvas
// (DeliveryRouteMap) and the stops list (DeliveryStopsList) can be rendered
// in different parts of the page (left field sidebar vs. right map column)
// while sharing one source of truth. Mirrors the demo's interaction model
// (index.html's setMode/placeAt/addDrop/moveDrop/removeDrop/renderStops) but
// built on the site's existing Google Maps setup (lib/google-maps.ts) instead
// of the demo's Leaflet + OSRM + Nominatim search. Reverse geocoding still
// goes through Nominatim (lib/post-gig.ts's reverseGeocode), same provider
// the rest of the site's gig-posting flow already uses for that.
export function useDeliveryRoute(fallbackCenter: GigLocation | null) {
  const mapDivRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const routePolylineRef = useRef<google.maps.Polyline | null>(null);
  const pickupMarkerRef = useRef<google.maps.Marker | null>(null);
  const dropMarkersRef = useRef<Map<string, google.maps.Marker>>(new Map());
  const geocodeSeqRef = useRef<Map<string, number>>(new Map());
  const routeSeqRef = useRef(0);
  // Tracks whether the pickup pin is still the auto-filled default (from the
  // host's own location) vs. something the host set deliberately — only the
  // former keeps following fallbackCenter as it refines from a stale saved
  // profile address to a fresh browser GPS fix.
  const isDefaultPickupRef = useRef(true);
  const appliedFallbackRef = useRef<GigLocation | null>(null);

  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [locating, setLocating] = useState(false);
  const [mode, setMode] = useState<DeliveryMode>(null);
  const [pickup, setPickupState] = useState<DeliveryStop | null>(null);
  const [drops, setDropsState] = useState<DeliveryDrop[]>([]);
  const [km, setKm] = useState(0);
  const [roadKnown, setRoadKnown] = useState(false);

  // The map-click listener and the Places Autocomplete listener below are
  // both attached once (mount-only effects) and would otherwise close over
  // whatever `mode` was at that first render — this ref is how placeAt (and
  // the autocomplete handler) always sees the current mode instead.
  const modeRef = useRef<DeliveryMode>(null);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  function geocodeAndFill(id: string, location: GigLocation, apply: (address: string, place: GigPlace | null) => void) {
    const seq = (geocodeSeqRef.current.get(id) ?? 0) + 1;
    geocodeSeqRef.current.set(id, seq);
    reverseGeocode(location.lat, location.lng).then(({ address, place }) => {
      if (geocodeSeqRef.current.get(id) !== seq) return;
      apply(address ?? "Selected location", place);
    });
  }

  function setPickup(location: GigLocation, isDefault = false) {
    isDefaultPickupRef.current = isDefault;
    setPickupState({ location, address: "Locating…", place: null });
    if (pickupMarkerRef.current) pickupMarkerRef.current.setPosition(location);
    geocodeAndFill("pickup", location, (address, place) => {
      setPickupState((p) => (p ? { ...p, address, place } : p));
    });
  }

  function addDrop(location: GigLocation) {
    const id = newDropId();
    setDropsState((d) => [...d, { id, location, address: "Locating…", place: null, note: "" }]);
    geocodeAndFill(id, location, (address, place) => {
      setDropsState((d) => d.map((x) => (x.id === id ? { ...x, address, place } : x)));
    });
  }

  function moveDrop(id: string, location: GigLocation) {
    setDropsState((d) => d.map((x) => (x.id === id ? { ...x, location, address: "Locating…" } : x)));
    dropMarkersRef.current.get(id)?.setPosition(location);
    geocodeAndFill(id, location, (address, place) => {
      setDropsState((d) => d.map((x) => (x.id === id ? { ...x, address, place } : x)));
    });
  }

  function removeDrop(id: string) {
    dropMarkersRef.current.get(id)?.setMap(null);
    dropMarkersRef.current.delete(id);
    setDropsState((d) => d.filter((x) => x.id !== id));
    setMode(null);
  }

  function updateDropNote(id: string, note: string) {
    setDropsState((d) => d.map((x) => (x.id === id ? { ...x, note } : x)));
  }

  function placeAt(location: GigLocation) {
    const m = modeRef.current;
    if (!m) return;
    if (m.kind === "pickup") setPickup(location);
    else if (m.kind === "add") addDrop(location);
    else moveDrop(m.id, location);
    setMode(null);
  }

  // Load Maps + Places + Marker + Geometry once, build the map instance.
  useEffect(() => {
    let cancelled = false;
    let unsubscribeTheme: (() => void) | null = null;
    Promise.all([loadGoogleMapsLibrary(), loadGoogleMarkerLibrary(), loadGoogleGeometryLibrary(), loadGooglePlacesLibrary()])
      .then(([{ Map }]) => {
        if (cancelled || !mapDivRef.current) return;
        const center = fallbackCenter ?? { lat: 20, lng: 0 };
        const map = new Map(mapDivRef.current, {
          center,
          zoom: fallbackCenter ? 14 : 2,
          disableDefaultUI: true,
          zoomControl: true,
          clickableIcons: false,
          styles: getMapTheme() === "dark" ? DARK_MAP_STYLES : undefined,
        });
        map.addListener("click", (e: google.maps.MapMouseEvent) => {
          if (e.latLng) placeAt({ lat: e.latLng.lat(), lng: e.latLng.lng() });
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
    // Runs once on mount — the map/markers afterward are managed imperatively.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Places Autocomplete on the search box — picking a result places a pin
  // the same way a map click would (demo: "searching with nothing selected
  // = new drop-off").
  useEffect(() => {
    let cancelled = false;
    loadGooglePlacesLibrary()
      .then(({ Autocomplete }) => {
        if (cancelled || !searchInputRef.current) return;
        const autocomplete = new Autocomplete(searchInputRef.current, {
          fields: ["geometry", "formatted_address"],
          componentRestrictions: { country: ["ph", "us"] },
        });
        autocomplete.addListener("place_changed", () => {
          const place = autocomplete.getPlace();
          const loc = place.geometry?.location;
          if (!loc) return;
          const location = { lat: loc.lat(), lng: loc.lng() };
          // Searching with nothing selected = new drop-off (same as the demo) —
          // branch directly rather than setMode()-then-placeAt(), since the
          // mode state wouldn't actually be updated yet by the time placeAt ran.
          const m = modeRef.current;
          if (!m) addDrop(location);
          else if (m.kind === "pickup") setPickup(location);
          else if (m.kind === "add") addDrop(location);
          else moveDrop(m.id, location);
          setMode(null);
          mapRef.current?.panTo(location);
          if (searchInputRef.current) searchInputRef.current.value = "";
        });
      })
      .catch((err) => console.error("Failed to load Places Autocomplete:", err));
    return () => {
      cancelled = true;
    };
    // mode is read fresh via placeAt's own closure over state at call time —
    // this only needs to attach the listener once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keeps the pickup marker in sync with `pickup` (including creating it the
  // first time a location is set).
  useEffect(() => {
    if (!mapRef.current || !pickup) return;
    if (!pickupMarkerRef.current) {
      loadGoogleMarkerLibrary().then(({ Marker }) => {
        if (!mapRef.current || pickupMarkerRef.current) return;
        const marker = new Marker({
          map: mapRef.current,
          position: pickup.location,
          icon: pickupPinIcon(PICKUP_COLOR),
          draggable: true,
          zIndex: 1000,
        });
        marker.addListener("dragend", () => {
          const pos = marker.getPosition();
          if (pos) setPickup({ lat: pos.lat(), lng: pos.lng() });
        });
        pickupMarkerRef.current = marker;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickup?.location.lat, pickup?.location.lng]);

  // Keeps drop markers in sync with `drops` — creates new ones, repositions
  // moved ones (handled directly in moveDrop above), relabels on reorder.
  useEffect(() => {
    if (!mapRef.current) return;
    drops.forEach((drop, i) => {
      const existing = dropMarkersRef.current.get(drop.id);
      if (existing) {
        existing.setIcon(pinIcon(String(i + 1), DROP_COLOR));
        return;
      }
      loadGoogleMarkerLibrary().then(({ Marker }) => {
        if (!mapRef.current || dropMarkersRef.current.has(drop.id)) return;
        const marker = new Marker({
          map: mapRef.current,
          position: drop.location,
          icon: pinIcon(String(i + 1), DROP_COLOR),
          draggable: true,
          zIndex: 999,
        });
        marker.addListener("dragend", () => {
          const pos = marker.getPosition();
          if (pos) moveDrop(drop.id, { lat: pos.lat(), lng: pos.lng() });
        });
        dropMarkersRef.current.set(drop.id, marker);
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drops]);

  // Recomputes the route whenever the stops change: an instant straight-line
  // estimate first (×1.3, matching the demo's fudge factor for the pre-road
  // guess), then the real road route from the Routes API (see google-maps.ts's
  // fetchDrivingRoute — this project doesn't have the legacy Directions API
  // enabled, only Places API (New)/Routes API, so this goes through the
  // Routes API's REST endpoint instead of google.maps.DirectionsService).
  useEffect(() => {
    const seq = ++routeSeqRef.current;
    if (!pickup || drops.length === 0) {
      routePolylineRef.current?.setMap(null);
      routePolylineRef.current = null;
      // Clearing stale route info because the stops themselves just changed
      // (pickup/drops are this effect's own deps) — not reacting to km/
      // roadKnown, so this can't cascade.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setKm(0);
      setRoadKnown(false);
      return;
    }
    const points = [pickup.location, ...drops.map((d) => d.location)];
    let straightKm = 0;
    for (let i = 1; i < points.length; i++) straightKm += haversineKm(points[i - 1], points[i]) * 1.3;
    // Instant estimate the moment the pins land, same as the demo — the real
    // road distance (below) overwrites this once the Routes API responds.
    setKm(straightKm);
    setRoadKnown(false);

    fetchDrivingRoute(pickup.location, drops.slice(0, -1).map((d) => d.location), drops[drops.length - 1].location).then(
      async (result) => {
        if (seq !== routeSeqRef.current || !result) return;
        setKm(result.distanceMeters / 1000);
        setRoadKnown(true);
        const { encoding } = await loadGoogleGeometryLibrary();
        const path = encoding.decodePath(result.encodedPolyline);
        if (routePolylineRef.current) routePolylineRef.current.setPath(path);
        else routePolylineRef.current = new google.maps.Polyline({ map: mapRef.current, path, strokeColor: DROP_COLOR, strokeWeight: 5 });
        const bounds = new google.maps.LatLngBounds();
        points.forEach((p) => bounds.extend(p));
        mapRef.current?.fitBounds(bounds, 48);
      }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickup?.location.lat, pickup?.location.lng, drops.map((d) => `${d.id}:${d.location.lat},${d.location.lng}`).join("|")]);

  // Keeps the pickup pin following the host's own location as it refines —
  // `useHostLocation` returns the saved profile spot first, then swaps in a
  // fresh browser GPS fix a moment later — but only while the pin is still
  // the untouched default. Any explicit pickup action (search, map click,
  // drag, or "use current location") flips isDefaultPickupRef off for good.
  useEffect(() => {
    if (!ready || !fallbackCenter || !isDefaultPickupRef.current) return;
    const applied = appliedFallbackRef.current;
    if (applied && applied.lat === fallbackCenter.lat && applied.lng === fallbackCenter.lng) return;
    appliedFallbackRef.current = fallbackCenter;
    setPickup(fallbackCenter, true);
    mapRef.current?.panTo(fallbackCenter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, fallbackCenter?.lat, fallbackCenter?.lng]);

  function handleUseCurrentLocation() {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPickup({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocating(false);
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 }
    );
  }

  return {
    mapDivRef,
    searchInputRef,
    ready,
    loadError,
    locating,
    mode,
    setMode,
    pickup,
    drops,
    km,
    roadKnown,
    removeDrop,
    updateDropNote,
    handleUseCurrentLocation,
  };
}

export type UseDeliveryRoute = ReturnType<typeof useDeliveryRoute>;
