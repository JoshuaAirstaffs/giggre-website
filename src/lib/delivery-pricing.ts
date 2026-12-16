import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";

// Fee for a multi-stop Delivery Services gig — mirrors the rate shape
// giggre_app's DeliveryPricing already reads from general_config/
// delivery_pricing (lib/features/gig_shared/delivery_price_suggestion.dart),
// extended with one new optional field, `perStop`, for the extra-stop charge
// on a multi-drop delivery (the mobile suggestion feature only ever prices a
// single drop-off, so it has no notion of stops). Missing fields fall back
// to DEFAULT_RATES below, same tolerance as the Dart version.

export interface DeliveryRate {
  base: number;
  perKm: number;
  minimum: number;
  step: number;
  perStop: number;
}

const DEFAULT_RATES: Record<"PHP" | "USD", DeliveryRate> = {
  PHP: { base: 50, perKm: 12, minimum: 80, step: 5, perStop: 20 },
  USD: { base: 4, perKm: 1.2, minimum: 6, step: 0.5, perStop: 1 },
};

function mergeRate(fallback: DeliveryRate, raw: unknown): DeliveryRate {
  if (!raw || typeof raw !== "object") return fallback;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown, d: number) => (typeof v === "number" && v >= 0 ? v : d);
  return {
    base: num(r.base, fallback.base),
    perKm: num(r.perKm, fallback.perKm),
    minimum: num(r.minimum, fallback.minimum),
    step: num(r.step, fallback.step) > 0 ? num(r.step, fallback.step) : fallback.step,
    perStop: num(r.perStop, fallback.perStop),
  };
}

let cached: Record<string, DeliveryRate> | null = null;
let cachedAt = 0;
const CACHE_MS = 10 * 60 * 1000; // matches the Dart version's 10-minute re-read

export async function loadDeliveryRate(currencyCode: string): Promise<DeliveryRate> {
  if (!cached || Date.now() - cachedAt > CACHE_MS) {
    try {
      const snap = await getDoc(doc(db, "general_config", "delivery_pricing"));
      const data = snap.data();
      const rawRates = (data?.rates as Record<string, unknown> | undefined) ?? {};
      cached = {
        PHP: mergeRate(DEFAULT_RATES.PHP, rawRates.PHP),
        USD: mergeRate(DEFAULT_RATES.USD, rawRates.USD),
      };
      cachedAt = Date.now();
    } catch (err) {
      console.warn("[delivery-pricing] could not load general_config/delivery_pricing, using defaults:", err);
      cached ??= DEFAULT_RATES;
    }
  }
  return cached[currencyCode] ?? cached.USD ?? DEFAULT_RATES.USD;
}

/**
 * Total fee for a multi-stop delivery: `base + perKm * km`, floored at
 * `minimum`, rounded to the nearest `step`, plus `perStop` for every stop
 * after the first (so a single drop-off costs no extra-stop charge at all).
 * The worker keeps 100% of this fee — there's no separate pay field.
 */
export function calcDeliveryFee(rate: DeliveryRate, km: number, stopCount: number): number {
  const base = Math.max(rate.minimum, rate.base + rate.perKm * km);
  const rounded = Math.round(base / rate.step) * rate.step;
  const extraStops = Math.max(0, stopCount - 1);
  return Math.round((rounded + extraStops * rate.perStop) * 100) / 100;
}
