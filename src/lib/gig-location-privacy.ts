import {
  FieldValue,
  GeoPoint,
  collection,
  collectionGroup,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { gigAreaLabel } from "@/lib/gig-format";

// Mirrors giggre_app's lib/core/services/gig_location_privacy.dart.
//
// The public gig doc (readable by every signed-in user) only holds a
// location rounded to about 1 km and the area name. The exact pin, full
// address and drop-off live in {collection}/{gigId}/private/location,
// readable by the host, admins, and workers whose request the host
// approved (firestore.rules, "Gig location privacy"). Keep the maths below
// identical to the app's so both write the same public point.

export const PRECISION_FIELD = "locationPrecision";
const AREA_PLACE_KEYS = new Set(["city", "province", "state", "region", "county", "country", "countryCode"]);
const EXACT_FIELDS = ["location", "address", "place", "dropoffLocation", "dropoffAddress", "dropoffPlace"] as const;

const roundHalfAway = (x: number) => Math.sign(x) * Math.round(Math.abs(x));

/** ~1 km grid cell, nudged inside it by an amount fixed per seed (gig id). */
export function approxPoint(lat: number, lng: number, seed: string): { lat: number; lng: number } {
  const rLat = roundHalfAway(lat * 100) / 100;
  const rLng = roundHalfAway(lng * 100) / 100;
  let h = 17;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) & 0x7fffffff;
  const dLat = ((h % 1000) / 1000 - 0.5) * 0.006;
  const dLng = ((Math.floor(h / 1000) % 1000) / 1000 - 0.5) * 0.006;
  return { lat: rLat + dLat, lng: rLng + dLng };
}

function stringMap(v: unknown): Record<string, string> {
  if (!v || typeof v !== "object") return {};
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"));
}

export const areaPlace = (place: unknown) =>
  Object.fromEntries(Object.entries(stringMap(place)).filter(([k]) => AREA_PLACE_KEYS.has(k)));

/** Splits a gig write into its public fields and the exact ones. */
export function splitGigLocation(fields: Record<string, unknown>, gigId: string) {
  const pub: Record<string, unknown> = { ...fields };
  const priv: Record<string, unknown> = {};
  for (const key of EXACT_FIELDS) {
    if (!(key in fields)) continue;
    const v = fields[key];
    priv[key] = v;
    if (v instanceof GeoPoint) {
      const p = approxPoint(v.latitude, v.longitude, key === "location" ? gigId : `${gigId}-dropoff`);
      pub[key] = new GeoPoint(p.lat, p.lng);
    } else if (key === "address" && typeof v === "string") {
      pub[key] = gigAreaLabel(v, stringMap(fields.place));
    } else if (key === "dropoffAddress" && typeof v === "string") {
      pub[key] = gigAreaLabel(v, stringMap(fields.dropoffPlace));
    } else if ((key === "place" || key === "dropoffPlace") && v && typeof v === "object" && !(v instanceof FieldValue)) {
      pub[key] = areaPlace(v);
    }
  }
  if (fields.location instanceof GeoPoint) pub[PRECISION_FIELD] = "approx";
  return { public: pub, private: priv };
}

export const privateLocationRef = (collectionName: string, gigId: string) =>
  doc(db, collectionName, gigId, "private", "location");

export const locationRequestRef = (collectionName: string, gigId: string, workerId: string) =>
  doc(db, collectionName, gigId, "location_requests", workerId);

/** Creates a gig: public doc + private exact location in one batch. */
export async function createGigWithPrivateLocation(
  collectionName: string,
  fields: Record<string, unknown>
): Promise<DocumentReference> {
  const ref = doc(collection(db, collectionName));
  const parts = splitGigLocation(fields, ref.id);
  const batch = writeBatch(db);
  batch.set(ref, parts.public);
  batch.set(privateLocationRef(collectionName, ref.id), { ...parts.private, hostId: fields.hostId });
  await batch.commit();
  return ref;
}

/** Edits a gig: public fields + private exact location in one batch. */
export async function updateGigWithPrivateLocation(
  collectionName: string,
  gigId: string,
  hostId: string,
  fields: Record<string, unknown>
): Promise<void> {
  const parts = splitGigLocation(fields, gigId);
  const batch = writeBatch(db);
  batch.update(doc(db, collectionName, gigId), parts.public);
  if (Object.keys(parts.private).length > 0) {
    batch.set(privateLocationRef(collectionName, gigId), { ...parts.private, hostId }, { merge: true });
  }
  await batch.commit();
}

/** Public data with the exact fields laid over it, when known. */
export function overlayExact<T extends Record<string, unknown>>(data: T, exact: Record<string, unknown> | null): T {
  if (!exact) return data;
  const out: Record<string, unknown> = { ...data };
  for (const key of EXACT_FIELDS) if (key in exact) out[key] = exact[key];
  return out as T;
}

/** Exact location, or null when this user can't read it / none exists. */
export async function fetchExactLocation(collectionName: string, gigId: string): Promise<Record<string, unknown> | null> {
  try {
    const snap = await getDoc(privateLocationRef(collectionName, gigId));
    return snap.exists() ? snap.data() : null;
  } catch {
    return null;
  }
}

export function subscribeExactLocation(
  collectionName: string,
  gigId: string,
  onData: (exact: Record<string, unknown> | null) => void
): Unsubscribe {
  return onSnapshot(
    privateLocationRef(collectionName, gigId),
    (snap) => onData(snap.exists() ? snap.data() : null),
    () => onData(null)
  );
}

// ── Requests ────────────────────────────────────────────────────────────

export interface LocationRequest {
  workerId: string;
  workerName: string;
  status: "pending" | "approved" | "denied";
}

export function subscribePendingLocationRequests(
  collectionName: string,
  gigId: string,
  onData: (requests: LocationRequest[]) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, collectionName, gigId, "location_requests"), where("status", "==", "pending")),
    (snap) =>
      onData(
        snap.docs.map((d) => ({
          workerId: (d.data().workerId as string) ?? d.id,
          workerName: (d.data().workerName as string) ?? "",
          status: "pending",
        }))
      ),
    () => onData([])
  );
}

export interface HostLocationRequest extends LocationRequest {
  gigId: string;
  gigCollection: string;
  gigTitle: string;
}

// Host-wide version of subscribePendingLocationRequests — every pending
// request across all of a host's gigs (quick_gigs/open_gigs/offered_gigs),
// not just one gig's own subcollection. A request can arrive while the host
// is anywhere in the app, not just on that one gig's detail page, so
// LocationRequestToaster (a global, layout-mounted alert) uses this instead.
// Needs a `location_requests` collectionGroup composite index on
// (hostId, status) — see firestore.indexes.json in giggre_app. Every
// `location_requests` doc already carries `hostId` (requestExactLocation
// above), and firestore.rules' per-collection location_requests match
// blocks (isGigHost) already cover a collectionGroup read of these, so no
// rules change was needed.
export function subscribeHostPendingLocationRequests(
  hostId: string,
  onData: (requests: HostLocationRequest[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collectionGroup(db, "location_requests"), where("hostId", "==", hostId), where("status", "==", "pending")),
    (snap) =>
      onData(
        snap.docs.map((d) => ({
          workerId: (d.data().workerId as string) ?? d.id,
          workerName: (d.data().workerName as string) ?? "",
          status: "pending",
          gigId: d.data().gigId as string,
          gigCollection: d.data().gigCollection as string,
          gigTitle: (d.data().gigTitle as string) ?? "",
        }))
      ),
    onError
  );
}

export async function decideLocationRequest(
  collectionName: string,
  gigId: string,
  workerId: string,
  approve: boolean
): Promise<void> {
  await updateDoc(locationRequestRef(collectionName, gigId, workerId), {
    status: approve ? "approved" : "denied",
    decidedAt: serverTimestamp(),
  });
}

export async function requestExactLocation(
  collectionName: string,
  gigId: string,
  worker: { uid: string; name: string },
  gig: { hostId: string; title: string }
): Promise<void> {
  const ref = locationRequestRef(collectionName, gigId, worker.uid);
  const snap = await getDoc(ref);
  if (snap.exists()) {
    if (snap.data().status === "denied") {
      await updateDoc(ref, { status: "pending", requestedAt: serverTimestamp() });
    }
    return;
  }
  await setDoc(ref, {
    workerId: worker.uid,
    workerName: worker.name,
    hostId: gig.hostId,
    gigId,
    gigCollection: collectionName,
    gigTitle: gig.title,
    status: "pending",
    requestedAt: serverTimestamp(),
  });
}
