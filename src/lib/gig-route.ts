import { collection, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { haversineKm } from "@/lib/browse-gigs";
import type { GigLocation } from "@/lib/post-gig";

// ── Pick-up → drop-off gigs ─────────────────────────────────────────────────
//
// Mirrors giggre_app/lib/core/utils/gig_route.dart. Delivery and errand gigs
// have two points: the gig's existing `location`/`address` is the PICK-UP
// point (unchanged — map pin, nearby search, dispatch all keep working), and
// these are the extra DROP-OFF fields, bolted onto the same gig doc rather
// than part of any gig type's own schema (same as the app):
//
//   dropoffLocation  GeoPoint
//   dropoffAddress   string
//   dropoffPlace     Record<string,string> (optional)
//   routeDistanceKm  number   straight-line pick-up → drop-off, 1 decimal
//
// Which gigs ASK for a drop-off is decided by the skill (Open/Offered) or
// task type (Quick) — see isRouteSkill/isRouteTaskType below.

export type DeliveryPayer = "host" | "receiver";

const ROUTE_SKILL_NAMES = new Set([
  "errand running",
  "personal shopper",
  "courier service",
  "grocery delivery",
  "furniture delivery",
  "moving assistance",
]);
const ROUTE_SKILL_CATEGORY = "moving & delivery";

// Words that make any skill name a route skill, so it works whatever the
// admin catalog calls it ("Delivery Services") and for a typed "Other" skill
// like "Food delivery".
const ROUTE_SKILL_KEYWORDS = ["deliver", "courier", "errand", "shopper", "moving", "hauling", "pasabuy"];

// GSIN sub-category codes whose task types ask for a drop-off (Grocery &
// Errands, Moving & Delivery) — task type ids start with their sub-category
// prefix, so this also works as a fallback with no Firestore read at all.
const ROUTE_TASK_SUBCATEGORIES = new Set(["GE", "MD"]);

function hasRouteKeyword(lowerName: string): boolean {
  return ROUTE_SKILL_KEYWORDS.some((k) => lowerName.includes(k));
}

function key(v: unknown): string {
  return (v ?? "").toString().trim().toLowerCase();
}

// Loaded once per page session (skills + task types) — built-in names/codes
// above already apply before this resolves, same as the app's own
// "until it finishes the built-in names still apply" behavior.
const skillNames = new Set(ROUTE_SKILL_NAMES);
const taskTypeIds = new Set<string>();
let loadingPromise: Promise<void> | null = null;

async function load(): Promise<void> {
  try {
    const [skillsSnap, taskTypesSnap] = await Promise.all([
      getDocs(collection(db, "skills")),
      getDocs(collection(db, "gsin_task_types")),
    ]);
    const routeSkillIds = new Set<string>();
    for (const d of skillsSnap.docs) {
      const data = d.data();
      const name = key(data.name);
      if (!name) continue;
      const category = key(data.category);
      if (category === ROUTE_SKILL_CATEGORY || hasRouteKeyword(name)) skillNames.add(name);
      if (skillNames.has(name)) routeSkillIds.add(d.id);
    }
    for (const d of taskTypesSnap.docs) {
      const data = d.data();
      const sub = String(data.subcategoryId ?? "").toUpperCase();
      const ids: unknown[] = Array.isArray(data.skillIds) ? data.skillIds : [];
      const linksRouteSkill = ids.some((id) => routeSkillIds.has(String(id)));
      if (ROUTE_TASK_SUBCATEGORIES.has(sub) || linksRouteSkill) taskTypeIds.add(d.id);
    }
  } catch (err) {
    console.warn("[gig-route] couldn't load route rules, built-in list still applies:", err);
    loadingPromise = null; // retried on the next ensureRouteRulesLoaded() call
  }
}

/** Loads once per page session; a failed load is retried on the next call. */
export function ensureRouteRulesLoaded(): Promise<void> {
  if (!loadingPromise) loadingPromise = load();
  return loadingPromise;
}

export function isRouteSkill(skill: string | null | undefined): boolean {
  const k = key(skill);
  return !!k && (skillNames.has(k) || hasRouteKeyword(k));
}

export function isRouteTaskType(taskTypeId: string | null | undefined): boolean {
  if (!taskTypeId) return false;
  if (taskTypeIds.has(taskTypeId)) return true;
  return taskTypeId.length >= 2 && ROUTE_TASK_SUBCATEGORIES.has(taskTypeId.slice(0, 2).toUpperCase());
}

/** Straight-line distance in km between two points, 1 decimal — matches gig_route.dart's routeDistanceKm exactly. */
export function routeDistanceKm(pickup: GigLocation, dropoff: GigLocation): number {
  return Math.round(haversineKm(pickup, dropoff) * 10) / 10;
}
