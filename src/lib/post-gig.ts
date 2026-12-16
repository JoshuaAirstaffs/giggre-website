import {
  GeoPoint,
  Timestamp,
  arrayRemove,
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { docsInOrder } from "@/lib/batch-reads";
import {
  createGigWithPrivateLocation,
  fetchExactLocation,
  overlayExact,
  updateGigWithPrivateLocation,
} from "@/lib/gig-location-privacy";
import { ratingAverage, type RatingAggregate } from "@/lib/ratings";
import { routeDistanceKm, type DeliveryPayer } from "@/lib/gig-route";

// Mirrors the host app's gig-posting flow — see
// giggre_app/lib/features/gig_host/models/{quick,open,offered}_gig_model.dart
// and the matching post_*_gig_screen.dart files. Quick/Open/Offered are
// separate screens there; on web they're one page with a type picker instead.

export type PostGigType = "quick" | "open" | "offered";

export type ExperienceLevel = "entry" | "intermediate" | "expert";

export const EXPERIENCE_LEVEL_OPTIONS: { value: ExperienceLevel; label: string }[] = [
  { value: "entry", label: "Entry Level" },
  { value: "intermediate", label: "Intermediate" },
  { value: "expert", label: "Expert" },
];

export interface GigLocation {
  lat: number;
  lng: number;
}

export type PayType = "flat" | "hourly";

export interface CommonGigInput {
  taskTypeId?: string; // GSIN task type (admin catalog)
  customTaskType?: string; // task type typed under "Other" (not in the catalog) — admin assigns one
  customSkill?: boolean; // skill typed under "Other" (not in the skills library)
  images?: string[]; // gig photos (download URLs, up to 5 — lib/gig-images.ts)
  hostId: string;
  hostName: string;
  title: string;
  description: string;
  budget: number;
  currencyCode: string;
  location: GigLocation;
  address: string;
  // Country, region, state/province, city, ZIP of the pin (see
  // placeFromNominatim). Workers search by these; omitted when unknown.
  place?: GigPlace | null;
  scheduledDate: Date | null;
  workerSlots: number;
  // `budget` (and ratePerSlot/rate below) is always the per-worker amount —
  // for hourly gigs it's the ESTIMATE (hourlyRate * estimated hours, see
  // resolvePayFields in useCommonGigFields.ts), never persisted separately.
  // `hourlyRate` is the only new source of truth for what a worker is
  // actually owed; see payableAmountForWorker in host-gigs.ts. Matches
  // giggre_app's *_gig_model.dart field names exactly.
  payType: PayType;
  hourlyRate: number | null;
  // Purely informational — a rough heads-up for workers, never read by any
  // pay/payout calculation (that stays either the flat budget or
  // hourlyRate * actually-tracked duration, unaffected by this field).
  // Optional: omitted entirely from the write when the host leaves it
  // blank, rather than writing 0/null.
  workDurationHours?: number;
  // Pick-up → drop-off (see lib/gig-route.ts) — bolted on as extra optional
  // fields rather than part of any gig type's own schema, same as the app.
  // `location`/`address` above are always the PICK-UP point; these are the
  // drop-off. Present only on a route gig (delivery/errand skill or task
  // type) that actually has a drop-off set.
  dropoffLocation?: GigLocation | null;
  dropoffAddress?: string;
  dropoffPlace?: GigPlace | null;
  deliveryPayer?: DeliveryPayer;
  receiverName?: string;
  receiverPhone?: string;
  // Multi-stop delivery (Delivery Services category only) — `location`/
  // `address` above stay the PICK-UP point, same convention as the
  // single-dropoff fields above; these are the delivery-specific additions,
  // parallel to (not replacing) dropoffLocation/deliveryPayer, which stay
  // as-is for errand-style single-dropoff gigs elsewhere.
  drops?: { location: GigLocation; address: string; place?: GigPlace | null; note?: string }[];
  routeDistanceKm?: number; // total road distance, pickup → stop 1 → stop 2 → …
  deliveryPayment?: { mode: "paid" | "abono"; abonoAmount?: number };
}

// Fields to write for a gig's drop-off + "who pays" — mirrors gig_route.dart's
// routeFields/deliveryPaymentFields exactly. With a drop-off: the route
// fields plus the payer (and receiver details when they pay). Without one:
// nothing on create, or FieldValue.delete() on every one of those fields on
// edit — so switching a gig away from a route skill doesn't leave a stale
// drop-off/payer behind.
function routeFields(
  input: Pick<CommonGigInput, "location" | "dropoffLocation" | "dropoffAddress" | "dropoffPlace" | "deliveryPayer" | "receiverName" | "receiverPhone">,
  isEdit: boolean
) {
  if (!input.dropoffLocation) {
    return isEdit
      ? {
          dropoffLocation: deleteField(),
          dropoffAddress: deleteField(),
          dropoffPlace: deleteField(),
          routeDistanceKm: deleteField(),
          deliveryPayer: deleteField(),
          receiverName: deleteField(),
          receiverPhone: deleteField(),
        }
      : {};
  }
  const payer = input.deliveryPayer ?? "host";
  const receiverPhone = (input.receiverPhone ?? "").trim();
  return {
    dropoffLocation: new GeoPoint(input.dropoffLocation.lat, input.dropoffLocation.lng),
    dropoffAddress: input.dropoffAddress ?? "",
    ...(input.dropoffPlace && Object.keys(input.dropoffPlace).length > 0
      ? { dropoffPlace: input.dropoffPlace }
      : isEdit
        ? { dropoffPlace: deleteField() }
        : {}),
    routeDistanceKm: routeDistanceKm(input.location, input.dropoffLocation),
    deliveryPayer: payer,
    ...(payer === "receiver"
      ? {
          receiverName: (input.receiverName ?? "").trim(),
          ...(receiverPhone ? { receiverPhone } : isEdit ? { receiverPhone: deleteField() } : {}),
        }
      : isEdit
        ? { receiverName: deleteField(), receiverPhone: deleteField() }
        : {}),
  };
}

function commonGigFields(input: CommonGigInput) {
  return {
    hostId: input.hostId,
    hostName: input.hostName,
    title: input.title,
    description: input.description,
    budget: input.budget,
    currencyCode: input.currencyCode,
    location: new GeoPoint(input.location.lat, input.location.lng),
    address: input.address,
    ...(input.place && Object.keys(input.place).length > 0 ? { place: input.place } : {}),
    createdAt: serverTimestamp(),
    ...(input.scheduledDate ? { scheduledDate: Timestamp.fromDate(input.scheduledDate) } : {}),
    workerSlots: input.workerSlots,
    ratePerSlot: input.budget,
    payType: input.payType,
    hourlyRate: input.hourlyRate,
    ...(input.workDurationHours !== undefined ? { workDurationHours: input.workDurationHours } : {}),
    filledSlotCount: 0,
    slotsCompleted: 0,
    // GSIN task type → a Cloud Function adds the gig's GSINS/GSKU codes.
    ...(input.taskTypeId ? { taskTypeId: input.taskTypeId } : {}),
    ...(!input.taskTypeId && input.customTaskType ? { customTaskType: input.customTaskType } : {}),
    ...(input.customSkill ? { customSkill: true } : {}),
    ...(input.images?.length ? { images: input.images } : {}),
    ...routeFields(input, false),
    ...(input.drops?.length
      ? {
          drops: input.drops.map((d) => ({
            location: new GeoPoint(d.location.lat, d.location.lng),
            address: d.address,
            ...(d.place && Object.keys(d.place).length > 0 ? { place: d.place } : {}),
            ...(d.note?.trim() ? { note: d.note.trim() } : {}),
          })),
          routeDistanceKm: input.routeDistanceKm,
        }
      : {}),
    ...(input.deliveryPayment ? { deliveryPayment: input.deliveryPayment } : {}),
  };
}

// Quick gigs are dispatched automatically to nearby workers by the mobile
// app's client-side matching service — category/duration are fixed values
// the mobile screen hardcodes too (see quick_gig_matching_service.dart).
export async function postQuickGig(input: CommonGigInput): Promise<string> {
  // Public doc gets a ~1 km location; the exact one goes to its private
  // record (lib/gig-location-privacy.ts).
  const ref = await createGigWithPrivateLocation("quick_gigs", {
    ...commonGigFields(input),
    gigType: "quick",
    category: "Quick",
    duration: "Flexible",
    status: "scanning",
    exclusionList: [],
  });
  return ref.id;
}

export interface OpenGigInput extends CommonGigInput {
  requiredSkill: string;
  experienceLevel: ExperienceLevel;
}

// Open gigs are visible to every nearby worker until one applies and the
// host accepts — `requiredSkills` stays an array for schema compatibility
// with the mobile app, though the host only ever picks one skill here.
export async function postOpenGig(input: OpenGigInput): Promise<string> {
  const ref = await createGigWithPrivateLocation("open_gigs", {
    ...commonGigFields(input),
    gigType: "open",
    requiredSkills: [input.requiredSkill],
    experienceLevel: input.experienceLevel,
    status: "open",
  });
  return ref.id;
}

export interface OfferedGigInput extends Omit<CommonGigInput, "workerSlots"> {
  skillRequired: string;
  experienceLevel: ExperienceLevel;
  // One or more recipients the host picked — workerSlots is derived as
  // workers.length, same as post_offered_gig_screen.dart's isSingle branch
  // (there's no separate host-set target count for offered gigs; whichever
  // workers get picked *is* the slot count).
  workers: WorkerLookupResult[];
}

// Offered gigs go to one or more specific workers the host picks (favorites
// or an exact Giggre-ID lookup). A single recipient's identity lives right on
// the gig doc; two or more each get their own doc in a `workers`
// subcollection instead — mirrors OfferedGigModel/WorkerSlotModel.
export async function postOfferedGig(input: OfferedGigInput): Promise<string> {
  const workerSlots = input.workers.length;
  const isSingle = workerSlots === 1;

  const ref = await createGigWithPrivateLocation("offered_gigs", {
    ...commonGigFields({ ...input, workerSlots }),
    gigType: "offered",
    skillRequired: input.skillRequired,
    experienceLevel: input.experienceLevel,
    status: "offered",
    ...(isSingle ? { workerId: input.workers[0].uid, workerName: input.workers[0].name } : {}),
  });

  if (!isSingle) {
    const batch = writeBatch(db);
    for (const worker of input.workers) {
      batch.set(doc(db, "offered_gigs", ref.id, "workers", worker.uid), {
        workerId: worker.uid,
        workerName: worker.name,
        gigId: ref.id,
        gigCollection: "offered_gigs",
        hostId: input.hostId,
        hostName: input.hostName,
        rate: input.budget,
        payType: input.payType,
        hourlyRate: input.hourlyRate,
        currencyCode: input.currencyCode,
        status: "offered",
        offeredAt: serverTimestamp(),
      });
    }
    await batch.commit();
  }

  return ref.id;
}

// Same fields commonGigFields writes, minus createdAt/filledSlotCount/
// slotsCompleted/workerSlots (editing never resets progress or the original
// post time; workerSlots is set separately per gig type, see below) and
// minus taskTypeId — firestore.rules' changesGigCodes() hard-blocks the
// ENTIRE update (not just that field) if taskTypeId is among the changed
// keys, since a Cloud Function derives GSIN codes from it once at creation
// and never expects it to move afterward. The edit form locks that field's
// control for the same reason (see TaskTypeSelect's `disabled` prop).
function commonGigUpdateFields(input: Omit<CommonGigInput, "workerSlots">) {
  return {
    title: input.title,
    description: input.description,
    budget: input.budget,
    currencyCode: input.currencyCode,
    location: new GeoPoint(input.location.lat, input.location.lng),
    address: input.address,
    ...(input.place && Object.keys(input.place).length > 0 ? { place: input.place } : {}),
    // Explicitly cleared (not just omitted) when switching to "Anytime" —
    // an edit updateDoc merges, so omitting it here would leave a
    // previously-set date stranded instead of actually clearing it.
    scheduledDate: input.scheduledDate ? Timestamp.fromDate(input.scheduledDate) : deleteField(),
    ratePerSlot: input.budget,
    payType: input.payType,
    hourlyRate: input.hourlyRate,
    ...(input.workDurationHours !== undefined ? { workDurationHours: input.workDurationHours } : {}),
    ...routeFields(input, true),
  };
}

// Only while no one has applied yet (see canEditGig in host-gigs.ts) — same
// fields the create form writes, so an edited gig looks exactly like one
// posted fresh with the new values. workerSlots is separately editable here
// (open gigs only; an offered gig's slot count is fixed by its recipients).
export async function updateOpenGig(gigId: string, input: OpenGigInput): Promise<void> {
  await updateGigWithPrivateLocation("open_gigs", gigId, input.hostId, {
    ...commonGigUpdateFields(input),
    workerSlots: input.workerSlots,
    requiredSkills: [input.requiredSkill],
    experienceLevel: input.experienceLevel,
  });
}

// Only while still pending (status "offered", before any recipient has
// accepted/declined — see canEditGig). Recipients themselves aren't
// editable here, so workerSlots (= recipient count) is untouched; the
// per-recipient `workers` subcollection (multi-recipient gigs only) carries
// its own denormalized copy of the pay fields (see postOfferedGig), kept in
// sync here the same way.
export async function updateOfferedGig(
  gigId: string,
  input: Omit<OfferedGigInput, "workers">
): Promise<void> {
  await updateGigWithPrivateLocation("offered_gigs", gigId, input.hostId, {
    ...commonGigUpdateFields(input),
    skillRequired: input.skillRequired,
    experienceLevel: input.experienceLevel,
  });

  const workersSnap = await getDocs(collection(db, "offered_gigs", gigId, "workers"));
  if (workersSnap.empty) return;
  const batch = writeBatch(db);
  for (const workerDoc of workersSnap.docs) {
    batch.update(workerDoc.ref, {
      rate: input.budget,
      payType: input.payType,
      hourlyRate: input.hourlyRate,
      currencyCode: input.currencyCode,
    });
  }
  await batch.commit();
}

export interface EditGigData {
  gigId: string;
  gigType: "open" | "offered";
  title: string;
  description: string;
  payType: PayType;
  budget: number;
  hourlyRate: number | null;
  workDurationHours?: number;
  workerSlots: number;
  requiredSkill?: string; // open gigs
  skillRequired?: string; // offered gigs
  experienceLevel: ExperienceLevel;
  taskTypeId?: string;
  customTaskType?: string;
  location: GigLocation;
  address: string;
  place?: GigPlace | null;
  scheduledDate: Date | null;
  dropoffLocation?: GigLocation | null;
  dropoffAddress?: string;
  dropoffPlace?: GigPlace | null;
  deliveryPayer?: DeliveryPayer;
  receiverName?: string;
  receiverPhone?: string;
  // Display-only summary of who an offered gig is going to — editing never
  // changes recipients, so there's nothing richer (photo/rating/etc.) to
  // reconstruct here, just enough to show the host who it's for.
  recipientNames?: string[];
}

const EDIT_GIG_COLLECTIONS: Record<"open" | "offered", string> = {
  open: "open_gigs",
  offered: "offered_gigs",
};

// Reads a gig fresh (not from the display-oriented HostGigDetail) so the
// edit form gets exactly the raw fields it needs to seed itself, including
// ones HostGigDetail never surfaces (place, taskTypeId).
export async function fetchGigForEdit(gigType: "open" | "offered", gigId: string): Promise<EditGigData | null> {
  const snap = await getDoc(doc(db, EDIT_GIG_COLLECTIONS[gigType], gigId));
  if (!snap.exists()) return null;
  // The host edits the exact location, not the public ~1 km one.
  const data = overlayExact(snap.data(), await fetchExactLocation(EDIT_GIG_COLLECTIONS[gigType], gigId));
  const geo = data.location as GeoPoint | undefined;
  const dropoffGeo = data.dropoffLocation as GeoPoint | undefined;

  let recipientNames: string[] | undefined;
  if (gigType === "offered") {
    const singleName = data.workerName as string | undefined;
    if (singleName) {
      recipientNames = [singleName];
    } else {
      const workersSnap = await getDocs(collection(db, "offered_gigs", gigId, "workers"));
      recipientNames = workersSnap.docs.map((d) => (d.data().workerName as string | undefined) || "Unknown");
    }
  }

  return {
    gigId,
    gigType,
    title: (data.title as string) ?? "",
    description: (data.description as string) ?? "",
    payType: (data.payType as PayType | undefined) ?? "flat",
    budget: (data.ratePerSlot as number | undefined) ?? (data.budget as number | undefined) ?? 0,
    hourlyRate: (data.hourlyRate as number | undefined) ?? null,
    workDurationHours: data.workDurationHours as number | undefined,
    workerSlots: (data.workerSlots as number | undefined) ?? 1,
    requiredSkill: (data.requiredSkills as string[] | undefined)?.[0],
    skillRequired: data.skillRequired as string | undefined,
    experienceLevel: (data.experienceLevel as ExperienceLevel | undefined) ?? "entry",
    taskTypeId: data.taskTypeId as string | undefined,
    customTaskType: data.customTaskType as string | undefined,
    location: geo ? { lat: geo.latitude, lng: geo.longitude } : { lat: 0, lng: 0 },
    address: (data.address as string) ?? "",
    place: (data.place as GigPlace | undefined) ?? null,
    scheduledDate: (data.scheduledDate as Timestamp | undefined)?.toDate() ?? null,
    dropoffLocation: dropoffGeo ? { lat: dropoffGeo.latitude, lng: dropoffGeo.longitude } : null,
    dropoffAddress: (data.dropoffAddress as string) ?? "",
    dropoffPlace: (data.dropoffPlace as GigPlace | undefined) ?? null,
    deliveryPayer: (data.deliveryPayer as DeliveryPayer | undefined) ?? "host",
    receiverName: (data.receiverName as string) ?? "",
    receiverPhone: (data.receiverPhone as string) ?? "",
    recipientNames,
  };
}

export interface WorkerLookupResult {
  uid: string;
  userId: string;
  name: string;
  email: string;
  photoUrl: string;
  ratingAsWorker: number;
  ratingCount: number;
  skills: string[];
  isOnline: boolean;
  isVerified: boolean;
  completedGigs: number;
}

function toWorkerLookupResult(uid: string, data: Record<string, unknown>): WorkerLookupResult {
  const earnings = data.earnings as Record<string, unknown> | undefined;
  const ratingWorker = data.ratingWorker as RatingAggregate | undefined;
  return {
    uid,
    userId: (data.userId as string) ?? "",
    name: (data.name as string) || "Unknown",
    email: (data.email as string) ?? "",
    photoUrl: (data.photoUrl as string) ?? "",
    ratingAsWorker: ratingAverage(ratingWorker) ?? 0,
    ratingCount: ratingWorker?.count ?? 0,
    skills: (data.skills as string[] | undefined) ?? [],
    isOnline: (data.isOnline as boolean | undefined) ?? false,
    isVerified: (data.isVerified as string | undefined) === "verified",
    completedGigs: (earnings?.completedGigs as number | undefined) ?? 0,
  };
}

const USER_ID_FORMAT = /^[A-Z]{3}\d{6}$/;

// Same fallback the mobile worker-picker (_WorkerPickerSheet in
// post_offered_gig_screen.dart) uses when no favorite matches the search —
// an exact match on the human-readable Giggre ID, e.g. "YSJ135610".
export async function findWorkerByUserId(userId: string): Promise<WorkerLookupResult | null> {
  const normalized = userId.trim().toUpperCase();
  if (!USER_ID_FORMAT.test(normalized)) return null;

  const snap = await getDocs(query(collection(db, "users"), where("userId", "==", normalized)));
  if (snap.empty) return null;

  const found = snap.docs[0];
  return toWorkerLookupResult(found.id, found.data());
}

const NAME_SEARCH_PAGE_SIZE = 200;

// Firestore has no case-insensitive/substring search, and names aren't
// stored with a normalized lowercase field to range-query against — so this
// pages through users ordered by name and filters client-side, same
// read-cost tradeoff fetchFavoriteWorkers below already makes (N reads) for
// a marketplace this size. Callers should debounce rather than call this per
// keystroke.
export async function searchUsersByName(name: string, limitCount = 8): Promise<WorkerLookupResult[]> {
  const needle = name.trim().toLowerCase();
  if (!needle) return [];

  const snap = await getDocs(query(collection(db, "users"), orderBy("name"), limit(NAME_SEARCH_PAGE_SIZE)));
  const matches: WorkerLookupResult[] = [];
  for (const d of snap.docs) {
    const worker = toWorkerLookupResult(d.id, d.data());
    if (worker.name.toLowerCase().includes(needle)) matches.push(worker);
    if (matches.length >= limitCount) break;
  }
  return matches;
}

// Mirrors _WorkerPickerSheet._loadFavorites in post_offered_gig_screen.dart —
// reads the host's own `favoriteWorkerIds` and fetches each of those worker
// profiles. Skips ids that no longer resolve to a user doc.
export async function fetchFavoriteWorkers(hostId: string): Promise<WorkerLookupResult[]> {
  const hostSnap = await getDoc(doc(db, "users", hostId));
  const ids = ((hostSnap.data()?.favoriteWorkerIds as string[] | undefined) ?? []).filter((id) => id !== hostId);
  if (ids.length === 0) return [];

  // One query per 30 workers instead of one per worker.
  const docs = await docsInOrder("users", ids);
  return docs.map((d) => toWorkerLookupResult(d.id, d.data()));
}

// Mirrors _unfavorite in favorite_workers_sheet.dart — hosts can only add a
// worker to favorites from the mobile app today (see gig_detail_sheet.dart's
// "Favorite worker" toggle on a completed gig), so removal is the only
// favorites write the website needs.
export async function removeFavoriteWorker(hostId: string, workerId: string): Promise<void> {
  await updateDoc(doc(db, "users", hostId), { favoriteWorkerIds: arrayRemove(workerId) });
}

// Used to re-fetch a single worker fresh (e.g. after picking one from the
// Favorites page's "Quick Offer" button and landing on the Offered-gig form
// with just their uid in the URL) rather than threading the whole
// WorkerLookupResult through query params.
export async function fetchWorkerByUid(uid: string): Promise<WorkerLookupResult | null> {
  const snap = await getDoc(doc(db, "users", uid));
  if (!snap.exists()) return null;
  return toWorkerLookupResult(snap.id, snap.data()!);
}

export interface ReverseGeocodeResult {
  address: string | null;
  countryCode: string | null;
  place: GigPlace | null;
}

// Where a gig is, in parts a worker can search by. Same keys giggre_app
// saves (GigPlace in lib/core/utils/country_check.dart):
// { country, countryCode, region, state, province, county, city, postcode }
export type GigPlace = Record<string, string>;

const PLACE_KEYS: Record<string, string[]> = {
  country: ["country"],
  region: ["region"],
  state: ["state"],
  province: ["province"],
  county: ["county", "state_district"],
  city: ["city", "town", "municipality", "village"],
  postcode: ["postcode"],
};

export function placeFromNominatim(addr: Record<string, unknown> | undefined | null): GigPlace | null {
  if (!addr) return null;
  const place: GigPlace = {};
  for (const [key, sources] of Object.entries(PLACE_KEYS)) {
    for (const s of sources) {
      const v = typeof addr[s] === "string" ? (addr[s] as string).trim() : "";
      if (v) {
        place[key] = v;
        break;
      }
    }
  }
  const code = typeof addr.country_code === "string" ? addr.country_code.toUpperCase() : "";
  if (code) place.countryCode = code;
  return Object.keys(place).length > 0 ? place : null;
}

// Reverse-geocodes via Nominatim to prefill an editable address field and
// determine the gig's currency (see currencyCodeForCountry below) after the
// host sets a location — one request for both, same provider/usage-policy
// constraints as countryCodeFromCoordinates in browse-gigs.ts.
export async function reverseGeocode(lat: number, lng: number): Promise<ReverseGeocodeResult> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?${new URLSearchParams({
      lat: String(lat),
      lon: String(lng),
      format: "json",
      addressdetails: "1",
      "accept-language": "en",
    })}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);
    // Mirrors post_quick_gig_screen.dart's _geocodePosition: every outcome
    // (success, bad status, thrown error) sets a fresh address rather than
    // leaving the previous pin's address on screen — returning `null` here
    // let setLocation's `address ? { address } : {}` silently keep whatever
    // text was already there when a request failed, so dragging the pin
    // somewhere new could leave the old location's address showing.
    if (!res.ok) return { address: "Selected location", countryCode: null, place: null };
    const data = await res.json();
    const countryCode = data?.address?.country_code as string | undefined;
    return {
      address: (data?.display_name as string | undefined) || "Selected location",
      countryCode: countryCode ? countryCode.toUpperCase() : null,
      place: placeFromNominatim(data?.address),
    };
  } catch {
    return { address: "Could not get address", countryCode: null, place: null };
  }
}

// This app only supports PH/US currencies (same as the mobile app — see
// currencySymbol in lib/utils.ts) — a gig located in the Philippines is
// priced in PHP, everything else defaults to USD.
export function currencyCodeForCountry(countryCode: string | null): string {
  return countryCode === "PH" ? "PHP" : "USD";
}
