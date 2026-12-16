import { importLibrary, setOptions } from "@googlemaps/js-api-loader";

// Shared across every Google Maps consumer on the site (the gig-posting
// picker, the read-only gig-detail map, etc.) — each library is loaded and
// cached once regardless of how many map instances end up on a page.
let optionsSet = false;
function ensureOptionsSet() {
  if (!optionsSet) {
    setOptions({ key: process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "", v: "weekly" });
    optionsSet = true;
  }
}

let mapsLibraryPromise: Promise<google.maps.MapsLibrary> | null = null;
export function loadGoogleMapsLibrary(): Promise<google.maps.MapsLibrary> {
  ensureOptionsSet();
  if (!mapsLibraryPromise) mapsLibraryPromise = importLibrary("maps");
  return mapsLibraryPromise;
}

let placesLibraryPromise: Promise<google.maps.PlacesLibrary> | null = null;
export function loadGooglePlacesLibrary(): Promise<google.maps.PlacesLibrary> {
  ensureOptionsSet();
  if (!placesLibraryPromise) placesLibraryPromise = importLibrary("places");
  return placesLibraryPromise;
}

let markerLibraryPromise: Promise<google.maps.MarkerLibrary> | null = null;
export function loadGoogleMarkerLibrary(): Promise<google.maps.MarkerLibrary> {
  ensureOptionsSet();
  if (!markerLibraryPromise) markerLibraryPromise = importLibrary("marker");
  return markerLibraryPromise;
}

let geometryLibraryPromise: Promise<google.maps.GeometryLibrary> | null = null;
export function loadGoogleGeometryLibrary(): Promise<google.maps.GeometryLibrary> {
  ensureOptionsSet();
  if (!geometryLibraryPromise) geometryLibraryPromise = importLibrary("geometry");
  return geometryLibraryPromise;
}

export type MapTheme = "light" | "dark";

// The site's theme toggle (ThemeToggle.tsx) sets `data-theme="light"|"dark"`
// on <html> and persists it to localStorage; with nothing stored it falls
// back to the OS-level `prefers-color-scheme` media query (globals.css).
// There's no React theme context to subscribe to, so every map reads this
// directly and watches for changes itself.
export function getMapTheme(): MapTheme {
  if (typeof document === "undefined") return "light";
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "light" || attr === "dark") return attr;
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

// Calls `onChange` whenever the resolved map theme changes — either the
// `data-theme` attribute flips (the toggle), or the OS preference changes
// while no explicit attribute is set. Returns an unsubscribe function.
export function subscribeToMapTheme(onChange: (theme: MapTheme) => void): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") return () => {};
  const notify = () => onChange(getMapTheme());
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", notify);
  return () => {
    observer.disconnect();
    media.removeEventListener("change", notify);
  };
}

// Google's commonly-published "night mode" map style — used wherever a map
// on this site needs to match the dark theme instead of rendering Google's
// default light basemap underneath dark UI chrome.
export const DARK_MAP_STYLES: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#242f3e" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#242f3e" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#746855" }] },
  // Building footprints render as "landscape.man_made" — without their own
  // color they'd inherit the same base geometry fill as everything else and
  // effectively disappear into the background at building-level zoom.
  { featureType: "landscape.man_made", elementType: "geometry.fill", stylers: [{ color: "#2f3b4c" }] },
  { featureType: "landscape.man_made", elementType: "geometry.stroke", stylers: [{ color: "#3d4a5c" }, { weight: 0.5 }] },
  { featureType: "administrative.locality", elementType: "labels.text.fill", stylers: [{ color: "#d59563" }] },
  { featureType: "poi", elementType: "labels.text.fill", stylers: [{ color: "#d59563" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#263c3f" }] },
  { featureType: "poi.park", elementType: "labels.text.fill", stylers: [{ color: "#6b9a76" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#38414e" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#212a37" }] },
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#9ca5b3" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#746855" }] },
  { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#1f2835" }] },
  { featureType: "road.highway", elementType: "labels.text.fill", stylers: [{ color: "#f3d19c" }] },
  { featureType: "transit", elementType: "geometry", stylers: [{ color: "#2f3948" }] },
  { featureType: "transit.station", elementType: "labels.text.fill", stylers: [{ color: "#d59563" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#17263c" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#515c6d" }] },
  { featureType: "water", elementType: "labels.text.stroke", stylers: [{ color: "#17263c" }] },
];

export interface DrivingRouteResult {
  distanceMeters: number;
  encodedPolyline: string;
}

// This project only has Places API (New) and Routes API enabled — the
// client-side google.maps.DirectionsService class still calls the older,
// separately-gated Directions API under the hood regardless of which
// `importLibrary` module it's loaded from, so driving routes go straight to
// the Routes API's REST endpoint instead (Google's own suggestion on the
// "legacy API not enabled" error DirectionsService throws on this project).
export async function fetchDrivingRoute(
  origin: { lat: number; lng: number },
  waypoints: { lat: number; lng: number }[],
  destination: { lat: number; lng: number }
): Promise<DrivingRouteResult | null> {
  try {
    const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "",
        "X-Goog-FieldMask": "routes.distanceMeters,routes.polyline.encodedPolyline",
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
        destination: { location: { latLng: { latitude: destination.lat, longitude: destination.lng } } },
        intermediates: waypoints.map((w) => ({ location: { latLng: { latitude: w.lat, longitude: w.lng } } })),
        travelMode: "DRIVE",
      }),
    });
    if (!res.ok) {
      console.error("Routes API request failed:", res.status, await res.text().catch(() => ""));
      return null;
    }
    const data = await res.json();
    const route = data?.routes?.[0];
    if (!route?.distanceMeters || !route?.polyline?.encodedPolyline) return null;
    return { distanceMeters: route.distanceMeters, encodedPolyline: route.polyline.encodedPolyline };
  } catch (err) {
    console.error("Routes API request failed:", err);
    return null;
  }
}
