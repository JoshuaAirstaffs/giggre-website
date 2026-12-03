"use client";

import { app, useDevProject } from "@/lib/firebase";

// Google Analytics 4 through Firebase. Nothing loads (and no analytics
// cookies are set) until the visitor accepts in <CookieConsent />. Off on the
// dev project and when no measurement ID is configured.
export const CONSENT_KEY = "giggre-cookie-consent";
export type Consent = "accepted" | "declined";

let started = false;

export function readConsent(): Consent | null {
  try {
    const v = localStorage.getItem(CONSENT_KEY);
    return v === "accepted" || v === "declined" ? v : null;
  } catch {
    return null;
  }
}

export function saveConsent(value: Consent | null) {
  try {
    if (value) localStorage.setItem(CONSENT_KEY, value);
    else localStorage.removeItem(CONSENT_KEY);
  } catch {}
}

export async function startAnalytics() {
  if (started || useDevProject || !process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID) return;
  started = true;
  try {
    const { getAnalytics, isSupported } = await import("firebase/analytics");
    if (await isSupported()) getAnalytics(app);
  } catch (e) {
    started = false;
    console.warn("[analytics] not started", e);
  }
}
