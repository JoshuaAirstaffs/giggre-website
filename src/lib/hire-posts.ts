import {
  GeoPoint,
  Timestamp,
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { haversineKm } from "@/lib/browse-gigs";

// Mirrors giggre_app's lib/features/hire_posts/hire_post.dart and
// firestore.rules' `match /hire_posts/{postId}` block (lines ~1255-1304) —
// same collection, doc-id scheme, and field names, so a post made here
// round-trips correctly with the mobile app.
//
//   hire_posts/{uid}_{1..HIRE_POST_SLOTS}
//     workerId, name, photoUrl, message, location (GeoPoint, ~1km precision),
//     skills[], status ('active' | 'paused'), createdAt, updatedAt,
//     expiresAt, viewCount (server-owned — never written by the client)
//   hire_posts/{postId}/views/{hostUid}
//     viewedAt — one doc per host who viewed it; onHirePostViewed (Cloud
//     Function) aggregates these into viewCount.

export const HIRE_POST_DAYS = 14;
export const HIRE_MAX_SKILLS = 3;
export const HIRE_MAX_LIVE = 3;
export const HIRE_POST_SLOTS = 10;
export const HIRE_MESSAGE_MIN_LENGTH = 20;
export const HIRE_MESSAGE_MAX_LENGTH = 500;

export type HirePostStatus = "active" | "paused";

export interface HirePost {
  id: string;
  slot: number;
  workerId: string;
  name: string;
  photoUrl: string;
  message: string;
  location: { lat: number; lng: number };
  skills: string[];
  status: HirePostStatus;
  createdAt: Date | null;
  updatedAt: Date | null;
  expiresAt: Date | null;
  viewCount: number;
}

function slotOf(id: string): number {
  const n = Number(id.slice(id.lastIndexOf("_") + 1));
  return Number.isFinite(n) ? n : 0;
}

function toHirePost(id: string, data: Record<string, unknown>): HirePost {
  const loc = data.location as GeoPoint | undefined;
  return {
    id,
    slot: slotOf(id),
    workerId: (data.workerId as string | undefined) ?? "",
    name: (data.name as string | undefined) ?? "",
    photoUrl: (data.photoUrl as string | undefined) ?? "",
    message: (data.message as string | undefined) ?? "",
    location: loc ? { lat: loc.latitude, lng: loc.longitude } : { lat: 0, lng: 0 },
    skills: (data.skills as string[] | undefined) ?? [],
    status: (data.status as HirePostStatus | undefined) ?? "active",
    createdAt: (data.createdAt as Timestamp | undefined)?.toDate() ?? null,
    updatedAt: (data.updatedAt as Timestamp | undefined)?.toDate() ?? null,
    expiresAt: (data.expiresAt as Timestamp | undefined)?.toDate() ?? null,
    viewCount: (data.viewCount as number | undefined) ?? 0,
  };
}

export function isHirePostExpired(post: HirePost): boolean {
  return !!post.expiresAt && post.expiresAt.getTime() <= Date.now();
}

/** ~1km precision, so a post never pins down exactly where a worker is. */
export function approxGeoPoint(lat: number, lng: number): GeoPoint {
  return new GeoPoint(Number(lat.toFixed(2)), Number(lng.toFixed(2)));
}

// No orderBy — same reasoning as subscribeChatRooms/subscribeMyGroups:
// avoids a composite index, sorted client-side by slot instead.
export function subscribeMyHirePosts(
  uid: string,
  onData: (posts: HirePost[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, "hire_posts"), where("workerId", "==", uid)),
    (snap) => {
      const posts = snap.docs.map((d) => toHirePost(d.id, d.data()));
      posts.sort((a, b) => a.slot - b.slot);
      onData(posts);
    },
    onError
  );
}

/** Lowest unused slot 1..HIRE_POST_SLOTS, or null once all are taken. */
export function nextHirePostSlot(posts: HirePost[]): number | null {
  const used = new Set(posts.map((p) => p.slot));
  for (let n = 1; n <= HIRE_POST_SLOTS; n++) {
    if (!used.has(n)) return n;
  }
  return null;
}

/** The 3-live cap is UI-only — rules validate shape, not how many are active. */
export function liveHirePostCount(posts: HirePost[]): number {
  return posts.filter((p) => p.status === "active" && !isHirePostExpired(p)).length;
}

export interface HirePostDraft {
  name: string;
  photoUrl: string;
  message: string;
  skills: string[];
  location: { lat: number; lng: number };
}

/** Creates a brand-new slot. Never touches viewCount (server-owned). */
export async function createHirePost(workerUid: string, slot: number, draft: HirePostDraft): Promise<void> {
  const postId = `${workerUid}_${slot}`;
  await setDoc(doc(db, "hire_posts", postId), {
    workerId: workerUid,
    name: draft.name,
    photoUrl: draft.photoUrl,
    message: draft.message,
    location: approxGeoPoint(draft.location.lat, draft.location.lng),
    skills: draft.skills.slice(0, HIRE_MAX_SKILLS),
    status: "active",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    expiresAt: Timestamp.fromDate(new Date(Date.now() + HIRE_POST_DAYS * 86_400_000)),
  });
}

/** Edits an existing post in place — keeps it live for another HIRE_POST_DAYS. */
export async function updateHirePost(postId: string, draft: HirePostDraft): Promise<void> {
  await updateDoc(doc(db, "hire_posts", postId), {
    name: draft.name,
    photoUrl: draft.photoUrl,
    message: draft.message,
    location: approxGeoPoint(draft.location.lat, draft.location.lng),
    skills: draft.skills.slice(0, HIRE_MAX_SKILLS),
    status: "active",
    updatedAt: serverTimestamp(),
    expiresAt: Timestamp.fromDate(new Date(Date.now() + HIRE_POST_DAYS * 86_400_000)),
  });
}

export async function setHirePostStatus(postId: string, status: HirePostStatus): Promise<void> {
  await updateDoc(doc(db, "hire_posts", postId), { status, updatedAt: serverTimestamp() });
}

/** Firestore doesn't cascade-delete subcollections client-side — clear `views` first. */
export async function deleteHirePost(postId: string): Promise<void> {
  const viewsSnap = await getDocs(collection(db, "hire_posts", postId, "views"));
  const batch = writeBatch(db);
  for (const d of viewsSnap.docs) batch.delete(d.ref);
  batch.delete(doc(db, "hire_posts", postId));
  await batch.commit();
}

export interface NearbyHirePost {
  post: HirePost;
  km: number;
}

/**
 * One-shot, not realtime — posts change infrequently, matching the app's
 * own lazy-loaded (not live-subscribed) dashboard section. Filters out the
 * host's own posts and expired ones; distance itself is left to the caller
 * (the "Workers for hire" page's own distance filter), not capped here.
 */
export async function fetchNearbyHirePosts(
  myLocation: { lat: number; lng: number },
  excludeUid: string
): Promise<NearbyHirePost[]> {
  const snap = await getDocs(query(collection(db, "hire_posts"), where("status", "==", "active"), limit(100)));
  const out: NearbyHirePost[] = [];
  for (const d of snap.docs) {
    const post = toHirePost(d.id, d.data());
    if (post.workerId === excludeUid || isHirePostExpired(post)) continue;
    out.push({ post, km: haversineKm(myLocation, post.location) });
  }
  out.sort((a, b) => a.km - b.km);
  return out;
}

/**
 * Create-only per firestore.rules (one doc per host, can't overwrite) — a
 * repeat view on a post already seen, or the worker viewing their own post
 * (rules forbid that), just fails harmlessly, same tolerance as the app.
 */
export async function recordHirePostView(postId: string, hostUid: string): Promise<void> {
  try {
    await setDoc(doc(db, "hire_posts", postId, "views", hostUid), { viewedAt: serverTimestamp() });
  } catch {
    // Already viewed, or viewing your own post — both expected, both no-ops.
  }
}
