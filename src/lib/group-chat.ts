import {
  GeoPoint,
  Timestamp,
  addDoc,
  collection,
  deleteField,
  doc,
  documentId,
  getDocs,
  limit,
  limitToLast,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { db, storage } from "@/lib/firebase";
import { reverseGeocode } from "@/lib/post-gig";
import { otherParticipant, subscribeChatRooms, type ChatRoom } from "@/lib/chat";

// Mirrors giggre_app's lib/features/group_chat/ (group_chat_service.dart,
// group_info_screen.dart) and functions/src/groupChats.ts — same
// `group_chats/{id}` collection and field names, so a group created here
// shows up correctly in the mobile app and vice versa.
//
//   group_chats/{groupId}
//     name, photoUrl, createdBy, admins[], participants[],
//     lastMessage, lastMessageSenderId, lastMessageSenderName, lastMessageAt,
//     lastRead { uid: Timestamp }, mutedBy { uid: true }, createdAt
//   group_chats/{groupId}/messages/{id}
//     senderId, senderName, type (text | image | location | system),
//     text, createdAt, (+ imageUrl / location,locationAddress for those types)
//
// Membership and metadata changes (create, add/remove member, rename, photo,
// promote admin, delete) are all behind Cloud Functions callables — see
// firebase-functions.ts's "Group chat" section — firestore.rules lets a
// client only ever write its own lastRead/mutedBy entry on an existing group
// doc (markGroupRead/setGroupMuted below).

export const MAX_GROUP_MEMBERS = 50;
export const MAX_GROUP_NAME_LENGTH = 50;

export interface GroupChat {
  id: string;
  name: string;
  photoUrl: string;
  createdBy: string;
  admins: string[];
  participants: string[];
  lastMessage: string;
  lastMessageSenderId: string;
  lastMessageSenderName: string;
  lastMessageAt: Date | null;
  lastRead: Record<string, Date>;
  mutedBy: Record<string, boolean>;
  createdAt: Date | null;
}

function toDateMap(raw: unknown): Record<string, Date> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, Date> = {};
  for (const [uid, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v instanceof Timestamp) out[uid] = v.toDate();
  }
  return out;
}

function toGroupChat(id: string, data: Record<string, unknown>): GroupChat {
  return {
    id,
    name: (data.name as string | undefined) ?? "",
    photoUrl: (data.photoUrl as string | undefined) ?? "",
    createdBy: (data.createdBy as string | undefined) ?? "",
    admins: (data.admins as string[] | undefined) ?? [],
    participants: (data.participants as string[] | undefined) ?? [],
    lastMessage: (data.lastMessage as string | undefined) ?? "",
    lastMessageSenderId: (data.lastMessageSenderId as string | undefined) ?? "",
    lastMessageSenderName: (data.lastMessageSenderName as string | undefined) ?? "",
    lastMessageAt: (data.lastMessageAt as Timestamp | undefined)?.toDate() ?? null,
    lastRead: toDateMap(data.lastRead),
    mutedBy: (data.mutedBy as Record<string, boolean> | undefined) ?? {},
    createdAt: (data.createdAt as Timestamp | undefined)?.toDate() ?? null,
  };
}

// No orderBy — same reasoning as subscribeChatRooms: avoids a composite
// index on (participants, lastMessageAt), sorted client-side instead.
export function subscribeMyGroups(
  uid: string,
  onData: (groups: GroupChat[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, "group_chats"), where("participants", "array-contains", uid)),
    (snap) => {
      const groups = snap.docs.map((d) => toGroupChat(d.id, d.data()));
      groups.sort((a, b) => (b.lastMessageAt?.getTime() ?? 0) - (a.lastMessageAt?.getTime() ?? 0));
      onData(groups);
    },
    onError
  );
}

export function subscribeGroup(
  groupId: string,
  onData: (group: GroupChat | null) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, "group_chats", groupId),
    (snap) => onData(snap.exists() ? toGroupChat(snap.id, snap.data()) : null),
    onError
  );
}

// Mirrors GroupChatService.isUnread: the group has a newer message than this
// user has read, and it isn't their own (sending a message marks it "seen"
// by definition).
export function isGroupUnread(group: GroupChat, uid: string): boolean {
  if (group.lastMessageSenderId === uid) return false;
  const lastAt = group.lastMessageAt?.getTime() ?? 0;
  if (lastAt === 0) return false;
  const readAt = group.lastRead[uid]?.getTime() ?? 0;
  return lastAt > readAt;
}

// Debounced by the caller (same 600ms as the app) — writes just this user's
// own lastRead entry, the one key firestore.rules lets a member touch
// directly on an existing group doc.
export async function markGroupRead(groupId: string, uid: string): Promise<void> {
  await updateDoc(doc(db, "group_chats", groupId), { [`lastRead.${uid}`]: serverTimestamp() });
}

// Rules require mutedBy[uid] to be exactly `true` whenever the key is
// present — unmuting has to remove the key entirely, not set it false.
export async function setGroupMuted(groupId: string, uid: string, muted: boolean): Promise<void> {
  await updateDoc(doc(db, "group_chats", groupId), {
    [`mutedBy.${uid}`]: muted ? true : deleteField(),
  });
}

// ── Messages ─────────────────────────────────────────────────────────────

export type GroupMessageType = "text" | "image" | "location" | "system";

export interface GroupMessage {
  id: string;
  senderId: string;
  senderName: string;
  type: GroupMessageType;
  text: string;
  createdAt: Date;
  imageUrl: string | null;
  location: { lat: number; lng: number; address: string | null } | null;
}

const MESSAGE_WINDOW = 50;
export const OLDER_GROUP_MESSAGES_PAGE_SIZE = 30;

function toGroupMessage(id: string, data: Record<string, unknown>): GroupMessage {
  const location = data.location as GeoPoint | undefined;
  return {
    id,
    senderId: (data.senderId as string | undefined) ?? "",
    senderName: (data.senderName as string | undefined) ?? "",
    type: (data.type as GroupMessageType | undefined) ?? "text",
    text: (data.text as string | undefined) ?? "",
    createdAt: (data.createdAt as Timestamp | undefined)?.toDate() ?? new Date(),
    imageUrl: (data.imageUrl as string | undefined) ?? null,
    location: location
      ? { lat: location.latitude, lng: location.longitude, address: (data.locationAddress as string | undefined) ?? null }
      : null,
  };
}

export function subscribeGroupMessages(
  groupId: string,
  onData: (messages: GroupMessage[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, "group_chats", groupId, "messages"), orderBy("createdAt", "asc"), limitToLast(MESSAGE_WINDOW)),
    (snap) => onData(snap.docs.map((d) => toGroupMessage(d.id, d.data()))),
    onError
  );
}

export async function fetchOlderGroupMessages(
  groupId: string,
  before: Date,
  pageSize: number = OLDER_GROUP_MESSAGES_PAGE_SIZE
): Promise<GroupMessage[]> {
  const snap = await getDocs(
    query(
      collection(db, "group_chats", groupId, "messages"),
      where("createdAt", "<", Timestamp.fromDate(before)),
      orderBy("createdAt", "desc"),
      limit(pageSize)
    )
  );
  return snap.docs.map((d) => toGroupMessage(d.id, d.data())).reverse();
}

// lastMessage/lastMessageSenderId/lastMessageSenderName/lastMessageAt on the
// group doc are NOT written here — firestore.rules only lets a client touch
// its own lastRead/mutedBy entry, so the preview fields (and the real,
// server-verified senderName) are kept in sync by the same Cloud Function
// trigger the app relies on (onGroupMessageCreated).
export async function sendGroupTextMessage(groupId: string, senderId: string, senderName: string, text: string): Promise<void> {
  await addDoc(collection(db, "group_chats", groupId, "messages"), {
    senderId,
    senderName,
    type: "text",
    text,
    createdAt: serverTimestamp(),
  });
}

export async function sendGroupImageMessage(groupId: string, senderId: string, senderName: string, file: File): Promise<void> {
  const storagePath = `group_attachments/${groupId}/${Date.now()}_${senderId}.jpg`;
  const storageRef = ref(storage, storagePath);
  await uploadBytes(storageRef, file);
  const imageUrl = await getDownloadURL(storageRef);

  await addDoc(collection(db, "group_chats", groupId, "messages"), {
    senderId,
    senderName,
    type: "image",
    text: "📷 Photo",
    imageUrl,
    createdAt: serverTimestamp(),
  });
}

export async function sendGroupLocationMessage(
  groupId: string,
  senderId: string,
  senderName: string,
  lat: number,
  lng: number
): Promise<void> {
  const { address } = await reverseGeocode(lat, lng);
  await addDoc(collection(db, "group_chats", groupId, "messages"), {
    senderId,
    senderName,
    type: "location",
    text: "📍 Shared location",
    location: new GeoPoint(lat, lng),
    locationAddress: address,
    createdAt: serverTimestamp(),
  });
}

// ── Group photo upload (the create/rename/photo callables take a URL, not a
// file — this uploads first, same convention as every other upload on the
// site, then the caller passes the resulting URL to updateGroup). ──────────
export async function uploadGroupPhoto(groupId: string, file: File): Promise<string> {
  const storagePath = `group_photos/${groupId}/${Date.now()}.jpg`;
  const storageRef = ref(storage, storagePath);
  await uploadBytes(storageRef, file);
  return getDownloadURL(storageRef);
}

// ── Member resolution (publicProfiles — never the private users doc) ───────

export interface GroupPerson {
  uid: string;
  name: string;
  photoUrl: string;
  isVerified: boolean;
  workerRating: number | null;
  workerRatingCount: number;
  hostRating: number | null;
  hostRatingCount: number;
}

function parseRating(v: unknown): { average: number | null; count: number } {
  if (!v || typeof v !== "object") return { average: null, count: 0 };
  const r = v as Record<string, unknown>;
  const count = typeof r.count === "number" ? r.count : 0;
  return count > 0 ? { average: typeof r.average === "number" ? r.average : 0, count } : { average: null, count: 0 };
}

const FALLBACK_NAME = "Giggre user";
const WHERE_IN_BATCH = 30;

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

// Session-lived cache — a member's displayed profile essentially never
// changes mid-session, same tradeoff host-gigs.ts's profileCache makes.
const peopleCache = new Map<string, GroupPerson>();

export async function resolveGroupPeople(uids: string[]): Promise<Map<string, GroupPerson>> {
  const result = new Map<string, GroupPerson>();
  const missing = uids.filter((uid) => !peopleCache.has(uid));
  if (missing.length > 0) {
    const batches = chunk(missing, WHERE_IN_BATCH);
    const snaps = await Promise.all(
      batches.map((batch) => getDocs(query(collection(db, "publicProfiles"), where(documentId(), "in", batch))))
    );
    const found = new Set<string>();
    for (const snap of snaps) {
      for (const d of snap.docs) {
        const data = d.data();
        const worker = parseRating(data.ratingWorker);
        const host = parseRating(data.ratingHost);
        peopleCache.set(d.id, {
          uid: d.id,
          name: (data.name as string | undefined) || FALLBACK_NAME,
          photoUrl: (data.photoUrl as string | undefined) ?? "",
          isVerified: data.isVerified === true,
          workerRating: worker.average,
          workerRatingCount: worker.count,
          hostRating: host.average,
          hostRatingCount: host.count,
        });
        found.add(d.id);
      }
    }
    for (const uid of missing) {
      if (!found.has(uid)) {
        peopleCache.set(uid, {
          uid,
          name: FALLBACK_NAME,
          photoUrl: "",
          isVerified: false,
          workerRating: null,
          workerRatingCount: 0,
          hostRating: null,
          hostRatingCount: 0,
        });
      }
    }
  }
  for (const uid of uids) {
    const person = peopleCache.get(uid);
    if (person) result.set(uid, person);
  }
  return result;
}

// ── Contacts (who a group can be made with) ─────────────────────────────
// Everyone `uid` has an ACCEPTED one-to-one chat with — mirrors
// GroupChatService.contacts() / the server's own connectedPeers() gate. This
// is advisory UX only; createGroup/addGroupMembers re-check it server-side
// (and the only one that actually matters: a client-side miss here just
// means a real contact doesn't show up in the picker, not a security hole).
export async function groupContacts(
  myUid: string,
  excludeUids: Set<string> = new Set()
): Promise<GroupPerson[]> {
  const rooms = await new Promise<ChatRoom[]>((resolve, reject) => {
    const unsub = subscribeChatRooms(
      myUid,
      (rooms) => {
        unsub();
        resolve(rooms);
      },
      (err) => {
        unsub();
        reject(err);
      }
    );
  });

  const contactUids = new Set<string>();
  for (const room of rooms) {
    if (room.requestStatus != null && room.requestStatus !== "accepted") continue;
    const otherUid = otherParticipant(room, myUid);
    if (otherUid && !excludeUids.has(otherUid)) contactUids.add(otherUid);
  }
  if (contactUids.size === 0) return [];

  const people = await resolveGroupPeople([...contactUids]);
  return [...contactUids]
    .map((uid) => people.get(uid))
    .filter((p): p is GroupPerson => !!p)
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ── Group avatar fallback ────────────────────────────────────────────────
// Mirrors GroupAvatar in group_widgets.dart — a deterministic color from the
// group id, explicitly excluding blue so a group never looks like the
// generic blue person placeholder.
const GROUP_COLORS = ["#F59E0B", "#EF4444", "#10B981", "#8B5CF6", "#EC4899", "#14B8A6", "#F97316"];

export function groupAvatarColor(groupId: string): string {
  let hash = 0;
  for (let i = 0; i < groupId.length; i++) hash = (hash * 31 + groupId.charCodeAt(i)) >>> 0;
  return GROUP_COLORS[hash % GROUP_COLORS.length];
}

export function groupInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}
