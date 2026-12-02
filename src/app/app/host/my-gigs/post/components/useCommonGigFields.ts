"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { countryCodeFromCoordinates } from "@/lib/browse-gigs";
import { CONTENT_REJECTION_MESSAGE, containsBlockedContent } from "@/lib/content-filter";
import { currencyCodeForCountry, reverseGeocode, type GigLocation, type GigPlace, type PayType } from "@/lib/post-gig";
import type { DeliveryPayer } from "@/lib/gig-route";
import { useAppSelector } from "@/store/hooks";

export interface CommonGigFieldsState {
  title: string;
  description: string;
  // The rate the host types — a flat per-worker amount when payType is
  // "flat", or an hourly rate when "hourly" (same input, just relabeled —
  // see CommonGigFields.tsx). resolvePayFields below turns this into the
  // actual `budget` stored on the doc.
  budget: string;
  payType: PayType;
  // Form-only — never persisted (matches giggre_app: post_quick_gig_screen.dart
  // computes budget = rate * estimatedHours the same way but never writes
  // estimatedHours itself). Only meaningful when payType is "hourly".
  estimatedHours: string;
  // Purely informational (see workDurationHours on CommonGigInput in
  // post-gig.ts) — optional, no validation, decimal allowed.
  workDurationHours: string;
  workerSlots: string;
  // Matches giggre_app's own schema exactly (post_*_gig_screen.dart's
  // _pickDate/_pickTime, combined into a single `scheduledDate` — the app
  // has no end-date/end-time concept at all, confirmed by grepping the
  // whole app for one). Kept as separate date/time inputs, each
  // independently clearable, combined into one DateTime at submit time.
  scheduledDate: string;
  scheduledTime: string;
  // New — not in the app, which always requires a specific date/time (see
  // validateCommon). When true, the date/time inputs are ignored entirely:
  // getScheduledDate() returns null, meaning "available whenever", not
  // "not yet scheduled".
  anytime: boolean;
  address: string;
  location: GigLocation | null;
  // Derived from `location` (see setLocation below) — drives both the
  // budget field's currency prefix and the cross-country check.
  countryCode: string | null;
  // Searchable place parts of `location`, from the same reverse-geocode.
  place: GigPlace | null;
  // Drop-off point — only asked for on route gigs (delivery/errand skills or
  // task types, see lib/gig-route.ts). `dropoffFromGps` is display-only,
  // mirroring the app's "Use My Location" vs "Select on Map" active state.
  dropoffLocation: GigLocation | null;
  dropoffAddress: string;
  dropoffPlace: GigPlace | null;
  dropoffFromGps: boolean;
  // "Who pays the worker?" — only meaningful on a route gig. Defaults to the
  // host paying, same as the app (deliveryPaymentFields' fromData default).
  deliveryPayer: DeliveryPayer;
  receiverName: string;
  receiverPhone: string;
}

const emptyCommonFields: CommonGigFieldsState = {
  title: "",
  description: "",
  budget: "",
  payType: "flat",
  estimatedHours: "",
  workDurationHours: "",
  workerSlots: "1",
  scheduledDate: "",
  scheduledTime: "",
  anytime: false,
  address: "",
  location: null,
  countryCode: null,
  place: null,
  dropoffLocation: null,
  dropoffAddress: "",
  dropoffPlace: null,
  dropoffFromGps: false,
  deliveryPayer: "host",
  receiverName: "",
  receiverPhone: "",
};

export function useCommonGigFields() {
  const profile = useAppSelector((root) => root.user.profile);
  const [fields, setFields] = useState<CommonGigFieldsState>(emptyCommonFields);
  const [locating, setLocating] = useState(false);
  const [dropoffLocating, setDropoffLocating] = useState(false);
  // The host's own current location — separate from `fields.location` (the
  // picked gig location) — used only for the cross-country check below.
  // Mirrors the worker browse page's `myLocation`: seed from the saved
  // profile location, then refresh with a live GPS fix if granted.
  const [hostLocation, setHostLocation] = useState<GigLocation | null>(
    profile?.location ? { lat: profile.location.latitude, lng: profile.location.longitude } : null
  );
  const [hostCountryCode, setHostCountryCode] = useState<string | null>(null);
  // Guards against an earlier drag's reverse-geocode resolving after a later
  // one and clobbering the address with a stale result.
  const geocodeRequestId = useRef(0);

  useEffect(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => setHostLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => {},
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  }, []);

  // Resolves the host's own country once (from whichever hostLocation is
  // known — profile-seeded, then refined by the GPS fix above), so the
  // cross-country check in validateCommon doesn't need its own network
  // round trip at submit time.
  useEffect(() => {
    if (!hostLocation) return;
    let cancelled = false;
    countryCodeFromCoordinates(hostLocation.lat, hostLocation.lng).then((code) => {
      if (!cancelled) setHostCountryCode(code);
    });
    return () => {
      cancelled = true;
    };
  }, [hostLocation]);

  function setField<K extends keyof CommonGigFieldsState>(key: K, value: CommonGigFieldsState[K]) {
    setFields((f) => ({ ...f, [key]: value }));
  }

  // Used both by the "use current location" button and the map picker
  // (drag-to-pan and search) — sets the pin immediately, then fills in the
  // address text and currency-driving country code once reverse-geocoded.
  function setLocation(location: GigLocation) {
    setFields((f) => ({ ...f, location, place: null }));
    const requestId = ++geocodeRequestId.current;
    reverseGeocode(location.lat, location.lng).then(({ address, countryCode, place }) => {
      if (requestId !== geocodeRequestId.current) return;
      setFields((f) => ({ ...f, countryCode, place, address: address ?? f.address }));
    });
  }

  // Drop-off counterpart to setLocation above — own geocode request-id guard
  // so a stale pickup drag can't clobber a newer drop-off pick or vice versa.
  const dropoffGeocodeRequestId = useRef(0);

  function setDropoffLocation(location: GigLocation, fromGps = false) {
    setFields((f) => ({ ...f, dropoffLocation: location, dropoffPlace: null, dropoffFromGps: fromGps }));
    const requestId = ++dropoffGeocodeRequestId.current;
    reverseGeocode(location.lat, location.lng).then(({ address, place }) => {
      if (requestId !== dropoffGeocodeRequestId.current) return;
      setFields((f) => ({ ...f, dropoffPlace: place, dropoffAddress: address ?? f.dropoffAddress }));
    });
  }

  function captureDropoffLocation() {
    if (!navigator.geolocation) {
      toast.error("Your browser doesn't support location access.");
      return;
    }
    setDropoffLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setDropoffLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude }, true);
        setDropoffLocating(false);
      },
      () => {
        toast.error("Couldn't get your location. Please try again, or select it on the map.");
        setDropoffLocating(false);
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 }
    );
  }

  function captureLocation() {
    if (!navigator.geolocation) {
      toast.error("Your browser doesn't support location access.");
      return;
    }
    setLocating(true);

    function attempt(isRetry: boolean) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
          setLocating(false);
        },
        (err) => {
          console.error("Geolocation error:", err);
          // POSITION_UNAVAILABLE (macOS CoreLocation's kCLErrorLocationUnknown
          // is a common cause) is well-documented as usually transient —
          // worth one immediate retry before bothering the worker with it.
          if (!isRetry && err.code === err.POSITION_UNAVAILABLE) {
            attempt(true);
            return;
          }
          // A permission grant that already happened still surfaced as this
          // same generic message, since every error code (including a plain
          // TIMEOUT — common on laptops without GPS under enableHighAccuracy)
          // showed the same "allow location access" copy regardless of cause.
          const message =
            err.code === err.PERMISSION_DENIED
              ? "Location permission denied. Please allow location access in your browser settings and try again."
              : err.code === err.TIMEOUT
                ? "Couldn't get your location in time. Please try again."
                : "Couldn't get your location. Please try again.";
          toast.error(message);
          setLocating(false);
        },
        // Mirrors post_quick_gig_screen.dart's 15-second timeLimit (longer
        // than the previous 10s) and accepts a position cached up to a
        // minute ago (maximumAge), similar to the app trying
        // getLastKnownPosition before falling back to a fresh GPS fix.
        { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 }
      );
    }
    attempt(false);
  }

  function reset() {
    setFields(emptyCommonFields);
  }

  // Seeds every common field from an existing gig (see EditGigData in
  // post-gig.ts) — the edit counterpart to reset(). Reverses resolvePayFields:
  // hourly's on-screen rate is the stored hourlyRate, with estimatedHours
  // back-derived from budget/hourlyRate (the only place that ratio is still
  // recoverable, since workDurationHours is a separate, purely informational
  // field — see its comment on CommonGigInput).
  function seedFields(seed: {
    title: string;
    description: string;
    payType: PayType;
    budget: number;
    hourlyRate: number | null;
    workDurationHours?: number;
    workerSlots: number;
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
  }) {
    const rate = seed.payType === "hourly" ? (seed.hourlyRate ?? 0) : seed.budget;
    const estimatedHours = seed.payType === "hourly" && seed.hourlyRate ? seed.budget / seed.hourlyRate : null;
    const d = seed.scheduledDate;
    const scheduledDate = d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : "";
    const scheduledTime = d ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "";
    setFields({
      title: seed.title,
      description: seed.description,
      budget: String(rate),
      payType: seed.payType,
      estimatedHours: estimatedHours !== null ? String(estimatedHours) : "",
      workDurationHours: seed.workDurationHours != null ? String(seed.workDurationHours) : "",
      workerSlots: String(seed.workerSlots),
      scheduledDate,
      scheduledTime,
      anytime: d === null,
      address: seed.address,
      location: seed.location,
      countryCode: seed.place?.countryCode ?? null,
      place: seed.place ?? null,
      dropoffLocation: seed.dropoffLocation ?? null,
      dropoffAddress: seed.dropoffAddress ?? "",
      dropoffPlace: seed.dropoffPlace ?? null,
      dropoffFromGps: false,
      deliveryPayer: seed.deliveryPayer ?? "host",
      receiverName: seed.receiverName ?? "",
      receiverPhone: seed.receiverPhone ?? "",
    });
  }

  // Combines the separate date/time inputs into one Date, same as the app's
  // submit-time logic — a date with no time defaults to 8:00 AM
  // (post_open_gig_screen.dart line ~303: `TimeOfDay(hour: 8, minute: 0)`).
  function getScheduledDate(): Date | null {
    if (fields.anytime || !fields.scheduledDate) return null;
    const [year, month, day] = fields.scheduledDate.split("-").map(Number);
    let hour = 8;
    let minute = 0;
    if (fields.scheduledTime) {
      [hour, minute] = fields.scheduledTime.split(":").map(Number);
    }
    return new Date(year, month - 1, day, hour, minute);
  }

  // Shared across Quick/Open/Offered — each caller still checks its own
  // extra fields (skill, worker, etc.) before submitting.
  function validateCommon(): string | null {
    if (!fields.title.trim()) return "Add a title so workers know what the gig is.";
    if (!fields.description.trim()) return "Add a short description of the task and what you expect.";
    const rate = Number(fields.budget);
    if (!fields.budget.trim() || Number.isNaN(rate) || rate <= 0) {
      return fields.payType === "hourly" ? "Enter an hourly rate greater than 0." : "Enter how much you'll pay (more than 0).";
    }
    if (fields.payType === "hourly") {
      const estimatedHours = Number(fields.estimatedHours);
      if (!fields.estimatedHours.trim() || Number.isNaN(estimatedHours) || estimatedHours <= 0) {
        return "Enter about how many hours the gig will take.";
      }
    }
    const workerSlots = Number(fields.workerSlots);
    if (!fields.workerSlots.trim() || Number.isNaN(workerSlots) || workerSlots < 1) {
      return "You need at least 1 worker.";
    }
    if (!fields.location) return "Add the gig location: use your current location or pick a spot on the map.";
    if (!fields.address.trim()) return "Add the gig address so workers know where to go.";
    // Mirrors the app's own validation exactly (post_*_gig_screen.dart): only
    // the date is required — time defaults to 8:00 AM if left unset. Not
    // in the app: "Anytime" skips this entirely — see getScheduledDate.
    if (!fields.anytime) {
      if (!fields.scheduledDate) return "Pick a date and time for the gig, or turn on Anytime.";
      const scheduled = getScheduledDate();
      if (!scheduled) return "Pick a date and time for the gig, or turn on Anytime.";
      if (scheduled.getTime() < Date.now()) {
        return "That time has already passed. Pick a later time or another day.";
      }
    }

    // Mirrors the app's "Outside Your Country" check (post_*_gig_screen.dart,
    // via lib/core/utils/country_check.dart) — a host can only post a gig in
    // their own country. Same fail-open behavior as there and as the
    // worker-side equivalent in browse/page.tsx's passPreflightChecks: if
    // either country is unknown, the check is skipped rather than blocking
    // the post. Both sides are already cached (hostCountryCode above,
    // fields.countryCode from setLocation) — no fetch needed here.
    if (hostCountryCode && fields.countryCode && hostCountryCode !== fields.countryCode) {
      return "This gig's location is in a different country than yours. Choose a location closer to you.";
    }
    return null;
  }

  // Mirrors post_*_gig_screen.dart's own submit-time check (title +
  // description against ContentFilterService) — called separately from
  // validateCommon since it's async (reads the admin-managed blocked-term
  // list) while every other check here is synchronous.
  async function checkContent(...extra: (string | undefined)[]): Promise<string | null> {
    const blocked = await containsBlockedContent(fields.title, fields.description, ...extra);
    return blocked ? CONTENT_REJECTION_MESSAGE : null;
  }

  const currencyCode = currencyCodeForCountry(fields.countryCode);

  // Turns the composer's rate/payType/estimatedHours into what actually gets
  // persisted — one place so QuickGigForm/OpenGigForm/OfferedGigForm don't
  // each re-derive the hourly-estimate math themselves. Matches
  // post_quick_gig_screen.dart's isHourly branch: budget is always the
  // estimate (rate * estimatedHours for hourly), hourlyRate is the only
  // field that carries the real rate forward.
  function resolvePayFields(): { budget: number; payType: PayType; hourlyRate: number | null } {
    const rate = Number(fields.budget);
    if (fields.payType === "hourly") {
      const estimatedHours = Number(fields.estimatedHours);
      return { budget: rate * estimatedHours, payType: "hourly", hourlyRate: rate };
    }
    return { budget: rate, payType: "flat", hourlyRate: null };
  }

  // Blank stays omitted entirely (undefined), not written as 0/null — see
  // the field comment on CommonGigInput in post-gig.ts.
  function resolveWorkDuration(): number | undefined {
    if (!fields.workDurationHours.trim()) return undefined;
    const hours = Number(fields.workDurationHours);
    return Number.isNaN(hours) ? undefined : hours;
  }

  return {
    fields,
    setField,
    setLocation,
    locating,
    captureLocation,
    setDropoffLocation,
    dropoffLocating,
    captureDropoffLocation,
    reset,
    seedFields,
    validateCommon,
    checkContent,
    getScheduledDate,
    resolvePayFields,
    resolveWorkDuration,
    currencyCode,
  };
}
