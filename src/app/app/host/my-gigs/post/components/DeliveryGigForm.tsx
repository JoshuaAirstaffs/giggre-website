"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { FileText, ListChecks, MapPin, Receipt, UserSearch, Wallet, X } from "lucide-react";
import { useAppSelector } from "@/store/hooks";
import { useHostLocation } from "@/hooks/use-host-location";
import { useUnverifiedLimitGuard } from "@/components/UnverifiedLimit";
import { CONTENT_REJECTION_MESSAGE, containsBlockedContent } from "@/lib/content-filter";
import { fetchSkillNames } from "@/lib/browse-gigs";
import {
  currencyCodeForCountry,
  findWorkerByUserId,
  fetchFavoriteWorkers,
  postQuickGig,
  postOpenGig,
  postOfferedGig,
  EXPERIENCE_LEVEL_OPTIONS,
  type ExperienceLevel,
  type WorkerLookupResult,
} from "@/lib/post-gig";
import { startAutoSearch } from "@/lib/quick-gig-matching";
import { calcDeliveryFee, loadDeliveryRate, type DeliveryRate } from "@/lib/delivery-pricing";
import { cn, currencySymbol } from "@/lib/utils";
import { SkillSelect } from "./SkillSelect";
import DeliveryRouteMap from "./DeliveryRouteMap";
import DeliveryStopsList from "./DeliveryStopsList";
import { useDeliveryRoute } from "./use-delivery-route";
import DeliveryFeeBreakdown from "./DeliveryFeeBreakdown";

const DEFAULT_RATE: DeliveryRate = { base: 50, perKm: 12, minimum: 80, step: 5, perStop: 20 };

type DeliveryGigType = "quick" | "open" | "offered";

const GIG_TYPE_OPTIONS: { value: DeliveryGigType; label: string }[] = [
  { value: "quick", label: "Quick" },
  { value: "open", label: "Open" },
  { value: "offered", label: "Offered" },
];

// Posts a multi-stop Delivery Services gig — the demo-modeled flow (see the
// plan at proud-honking-pnueli.md): a pickup + N drop-offs, a computed fee
// the worker keeps 100% of, and an optional "worker fronts the item cost"
// toggle (mirrors the demo's `pay.mode` paid/abono). The demo only ever
// dispatches to "any available rider" (Quick), but the host can also post it
// as Open (workers apply, host picks) or Offered (host picks the worker up
// front) — same three gig types every other category already has, just with
// the multi-stop route/fee from this form instead of a single destination.
export default function DeliveryGigForm() {
  const { authUser, profile } = useAppSelector((root) => root.user);
  const { guard: limitGuard, dialog: limitDialog } = useUnverifiedLimitGuard();
  const hostLocation = useHostLocation();

  const [gigType, setGigType] = useState<DeliveryGigType>("quick");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const route = useDeliveryRoute(hostLocation);
  const [payMode, setPayMode] = useState<"paid" | "abono">("paid");
  const [abonoAmount, setAbonoAmount] = useState("");
  const [rate, setRate] = useState<DeliveryRate>(DEFAULT_RATE);
  const [submitting, setSubmitting] = useState(false);

  // Open/Offered only — Quick stays skill-free, same as every other
  // category's Quick Gig (Delivery Services has no GSIN task types to
  // narrow it further, same reasoning as the plan's Quick-only original
  // scope, just not the only gig type anymore).
  const [skills, setSkills] = useState<string[]>([]);
  const [requiredSkill, setRequiredSkill] = useState("");
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>("entry");

  useEffect(() => {
    fetchSkillNames().then(setSkills).catch((err) => console.error("Failed to load skills:", err));
  }, []);

  // Offered only — a delivery is one rider doing one route, so this is a
  // single pick, not OfferedGigForm's multi-worker list.
  const [favorites, setFavorites] = useState<WorkerLookupResult[]>([]);
  const [pickerQuery, setPickerQuery] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [selectedWorker, setSelectedWorker] = useState<WorkerLookupResult | null>(null);

  useEffect(() => {
    if (!authUser?.uid || gigType !== "offered") return;
    fetchFavoriteWorkers(authUser.uid)
      .then(setFavorites)
      .catch((err) => console.error("Failed to load favorite workers:", err));
  }, [authUser?.uid, gigType]);

  const filteredFavorites = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return favorites;
    return favorites.filter((w) => w.name.toLowerCase().includes(q) || w.email.toLowerCase().includes(q) || w.userId.toLowerCase().includes(q));
  }, [favorites, pickerQuery]);

  async function handleLookupById() {
    const query = pickerQuery.trim();
    if (!query) return;
    setLookingUp(true);
    try {
      const found = await findWorkerByUserId(query);
      if (!found) toast.error("No worker found with that Giggre ID.");
      else {
        setSelectedWorker(found);
        setPickerQuery("");
      }
    } catch (err) {
      console.error("Failed to look up worker:", err);
      toast.error("Couldn't look up that worker. Please try again.");
    } finally {
      setLookingUp(false);
    }
  }

  const currencyCode = currencyCodeForCountry(route.pickup?.place?.countryCode ?? null);

  useEffect(() => {
    let cancelled = false;
    loadDeliveryRate(currencyCode).then((r) => {
      if (!cancelled) setRate(r);
    });
    return () => {
      cancelled = true;
    };
  }, [currencyCode]);

  const stopCount = route.drops.length;
  const fee = useMemo(() => (stopCount > 0 ? calcDeliveryFee(rate, route.km, stopCount) : 0), [rate, route.km, stopCount]);
  const abonoAmt = Math.max(0, parseFloat(abonoAmount) || 0);

  const unsubscribeSearchRef = useRef<(() => void) | null>(null);
  useEffect(() => () => unsubscribeSearchRef.current?.(), []);

  function watchSearch(gigId: string) {
    unsubscribeSearchRef.current?.();
    const toastId = `delivery-gig-search-${gigId}`;
    const label = title.trim() ? `"${title.trim()}"` : "your delivery gig";
    toast.loading(`Searching nearby workers for ${label}…`, { id: toastId, duration: Infinity, position: "bottom-right" });
    unsubscribeSearchRef.current = onSnapshot(
      doc(db, "quick_gigs", gigId),
      (snap) => {
        const status = snap.data()?.status as string | undefined;
        if (!status || ["scanning", "in_progress", "partially_filled"].includes(status)) return;
        if (["navigating", "arrived", "working", "completed", "filled"].includes(status)) {
          toast.success(`A worker was found for ${label}!`, { id: toastId, position: "bottom-right", duration: 6000 });
        } else {
          toast.error(`No worker was available for ${label}.`, { id: toastId, position: "bottom-right", duration: 6000 });
        }
        unsubscribeSearchRef.current?.();
        unsubscribeSearchRef.current = null;
      },
      (err) => console.warn("[DeliveryGigForm] search listener:", err.code ?? err)
    );
  }

  function resetForm() {
    setTitle("");
    setDescription("");
    setPayMode("paid");
    setAbonoAmount("");
    setRequiredSkill("");
    setExperienceLevel("entry");
    setSelectedWorker(null);
    setPickerQuery("");
  }

  async function handleSubmit() {
    if (!authUser?.uid || !route.pickup) return;
    if (!title.trim()) return toast.error("Add a title so workers know what the gig is.");
    if (!description.trim()) return toast.error("Add a short description of what's being delivered.");
    if (route.drops.length === 0) return toast.error("Add at least one drop-off.");
    if (payMode === "abono" && abonoAmt <= 0) return toast.error("Enter how much the worker will pay for the items.");
    if (gigType !== "quick" && requiredSkill.trim().length < 2) {
      return toast.error("Choose the skill this gig needs, or type it under Other.");
    }
    if (gigType === "offered" && !selectedWorker) return toast.error("Choose a worker to offer this gig to.");

    const dropNotes = route.drops.map((d) => d.note).filter(Boolean);
    if (await containsBlockedContent(title, description, ...dropNotes)) return toast.error(CONTENT_REJECTION_MESSAGE);

    if (!(await limitGuard({ amount: fee, currencyCode, action: "post" }))) return;

    const pickup = route.pickup;
    const common = {
      hostId: authUser.uid,
      hostName: profile?.name ?? "",
      title: title.trim(),
      description: description.trim(),
      budget: fee,
      payType: "flat" as const,
      hourlyRate: null,
      currencyCode,
      location: pickup.location,
      address: pickup.address,
      place: pickup.place,
      scheduledDate: null,
      drops: route.drops.map((d) => ({ location: d.location, address: d.address, place: d.place, note: d.note })),
      routeDistanceKm: route.km,
      deliveryPayment: payMode === "abono" ? ({ mode: "abono" as const, abonoAmount: abonoAmt }) : ({ mode: "paid" as const }),
    };

    setSubmitting(true);
    try {
      let gigId: string;
      if (gigType === "quick") {
        gigId = await postQuickGig({ ...common, workerSlots: 1 });
      } else if (gigType === "open") {
        gigId = await postOpenGig({ ...common, workerSlots: 1, requiredSkill: requiredSkill.trim(), experienceLevel });
      } else {
        gigId = await postOfferedGig({
          ...common,
          skillRequired: requiredSkill.trim(),
          experienceLevel,
          workers: [selectedWorker!],
        });
      }
      toast.success("Gig Successfully Posted");
      if (gigType === "quick") {
        startAutoSearch(gigId, pickup.location).catch((err) => console.error("Quick gig auto-search failed:", err));
        watchSearch(gigId);
      }
      resetForm();
    } catch (err) {
      console.error("Failed to post delivery gig:", err);
      toast.error("Couldn't post your gig. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit =
    !!route.pickup &&
    route.drops.length > 0 &&
    (payMode !== "abono" || abonoAmt > 0) &&
    (gigType === "quick" || requiredSkill.trim().length >= 2) &&
    (gigType !== "offered" || !!selectedWorker) &&
    !submitting;

  // Shown under the submit button while it's disabled, so the host knows
  // what's left rather than just finding a dead button.
  const missingReason = !route.pickup
    ? "Set the pick-up point to continue."
    : route.drops.length === 0
      ? "Add at least one drop-off to continue."
      : payMode === "abono" && abonoAmt <= 0
        ? "Enter how much the worker will pay for the items."
        : gigType !== "quick" && requiredSkill.trim().length < 2
          ? "Choose the skill this gig needs."
          : gigType === "offered" && !selectedWorker
            ? "Choose a worker to offer this gig to."
            : null;

  return (
    <div className="lg:flex lg:items-start lg:gap-4">
      {limitDialog}

      {/* Narrow field column — mirrors the demo's left sidebar (gig type,
          details, payment, targeting, fee, submit all live here), while the
          map gets the whole rest of the width in the column beside it. */}
      <div className="space-y-3 lg:w-[23rem] lg:shrink-0">
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <ListChecks className="size-4 text-muted-foreground" aria-hidden="true" />
              Gig type
            </CardTitle>
            <CardDescription>Choose how this delivery gets matched to a worker.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex gap-2" role="group" aria-label="Gig type">
              {GIG_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={gigType === opt.value}
                  onClick={() => setGigType(opt.value)}
                  className={cn(
                    "min-h-10 flex-1 rounded-md border px-3 py-2 text-sm font-medium transition-colors",
                    gigType === opt.value ? "border-host bg-host-tint text-(--host-text)" : "border-input text-ink hover:bg-accent"
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <FileText className="size-4 text-muted-foreground" aria-hidden="true" />
              Gig details
            </CardTitle>
            <CardDescription>What&apos;s being delivered, so workers know what to expect.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="delivery-title">Title</Label>
              <Input
                id="delivery-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Deliver groceries to Makati"
                maxLength={120}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="delivery-description">Description</Label>
              <Textarea
                id="delivery-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What's being delivered, and any special instructions."
                rows={3}
              />
            </div>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <Wallet className="size-4 text-muted-foreground" aria-hidden="true" />
              Payment for the items
            </CardTitle>
            <CardDescription>Let the worker know whether you&apos;ve already paid, or they&apos;ll need to.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2" role="group" aria-label="Payment for the items">
              <button
                type="button"
                aria-pressed={payMode === "paid"}
                onClick={() => setPayMode("paid")}
                className={cn(
                  "min-h-10 flex-1 rounded-md border px-3 py-2 text-sm font-medium transition-colors",
                  payMode === "paid" ? "border-host bg-host-tint text-(--host-text)" : "border-input text-ink hover:bg-accent"
                )}
              >
                Already paid
              </button>
              <button
                type="button"
                aria-pressed={payMode === "abono"}
                onClick={() => setPayMode("abono")}
                className={cn(
                  "min-h-10 flex-1 rounded-md border px-3 py-2 text-sm font-medium transition-colors",
                  payMode === "abono" ? "border-host bg-host-tint text-(--host-text)" : "border-input text-ink hover:bg-accent"
                )}
              >
                Worker pays for the items
              </button>
            </div>
            <AnimatePresence initial={false}>
              {payMode === "abono" && (
                <motion.div
                  key="abono-amount"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <div className="space-y-1">
                    <Label htmlFor="delivery-abono-amount">Item amount</Label>
                    <div className="relative">
                      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">{currencySymbol(currencyCode)}</span>
                      <Input
                        id="delivery-abono-amount"
                        type="number"
                        min="0"
                        step="0.01"
                        value={abonoAmount}
                        onChange={(e) => setAbonoAmount(e.target.value)}
                        placeholder="0.00"
                        className="pl-7"
                      />
                    </div>
                    <p className="text-xs text-muted">
                      The worker pays the store this amount, then you repay the worker{fee > 0 ? ` ${currencySymbol(currencyCode)}${fee.toFixed(2)} fee + the item amount` : ""}.
                    </p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <MapPin className="size-4 text-muted-foreground" aria-hidden="true" />
              Pick-up &amp; drop-offs
            </CardTitle>
            <CardDescription>Where the worker picks up, and every stop along the route.</CardDescription>
          </CardHeader>
          <CardContent>
            <DeliveryStopsList route={route} />
          </CardContent>
        </Card>

        <AnimatePresence initial={false}>
          {gigType !== "quick" && (
            <motion.div
              key="who-gets-this-gig"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <Card size="sm">
                <CardHeader>
                  <CardTitle className="flex items-center gap-1.5">
                    <UserSearch className="size-4 text-muted-foreground" aria-hidden="true" />
                    Who gets this gig
                  </CardTitle>
                  <CardDescription>The skill and experience level a worker needs, or a specific worker to offer it to.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <SkillSelect value={requiredSkill} onChange={setRequiredSkill} skills={skills} />

                  <div className="space-y-1.5">
                    <Label>Experience level</Label>
                    <div className="flex gap-2" role="group" aria-label="Experience level">
                      {EXPERIENCE_LEVEL_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={opt.value === experienceLevel}
                          onClick={() => setExperienceLevel(opt.value)}
                          className={cn(
                            "min-h-10 flex-1 rounded-lg border py-2 text-center text-xs font-medium transition-colors",
                            opt.value === experienceLevel ? "border-host bg-host-tint text-(--host-text)" : "border-input text-muted"
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {gigType === "offered" && (
                    <div className="space-y-1.5">
                      <Label>Worker to offer this gig to</Label>
                      <AnimatePresence mode="wait" initial={false}>
                        {selectedWorker ? (
                          <motion.div
                            key="selected"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.15 }}
                            className="flex items-center gap-2 rounded-md border border-input p-2"
                          >
                            <Avatar className="size-8">
                              <AvatarImage src={selectedWorker.photoUrl} alt="" />
                              <AvatarFallback>{selectedWorker.name.slice(0, 1)}</AvatarFallback>
                            </Avatar>
                            <span className="min-w-0 flex-1 truncate text-sm">{selectedWorker.name}</span>
                            <button
                              type="button"
                              onClick={() => setSelectedWorker(null)}
                              aria-label="Remove worker"
                              className="shrink-0 rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-destructive"
                            >
                              <X className="size-4" aria-hidden="true" />
                            </button>
                          </motion.div>
                        ) : (
                          <motion.div
                            key="search"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.15 }}
                            className="space-y-2"
                          >
                            <div className="flex gap-2">
                              <Input
                                value={pickerQuery}
                                onChange={(e) => setPickerQuery(e.target.value)}
                                placeholder="Search favorites, or type a Giggre ID"
                                aria-label="Search favorite workers, or type a Giggre ID"
                              />
                              <Button type="button" variant="outline" onClick={handleLookupById} disabled={lookingUp || !pickerQuery.trim()}>
                                {lookingUp ? "Looking up…" : "Find"}
                              </Button>
                            </div>
                            {filteredFavorites.length > 0 && (
                              <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-input p-1">
                                {filteredFavorites.map((w) => (
                                  <button
                                    key={w.uid}
                                    type="button"
                                    onClick={() => {
                                      setSelectedWorker(w);
                                      setPickerQuery("");
                                    }}
                                    className="flex w-full items-center gap-2 rounded p-1.5 text-left hover:bg-accent"
                                  >
                                    <Avatar className="size-7">
                                      <AvatarImage src={w.photoUrl} alt="" />
                                      <AvatarFallback>{w.name.slice(0, 1)}</AvatarFallback>
                                    </Avatar>
                                    <span className="min-w-0 flex-1 truncate text-sm">{w.name}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}
                </CardContent>
              </Card>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {stopCount > 0 && (
            <motion.div
              key="delivery-fee"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <Card size="sm">
                <CardHeader>
                  <CardTitle className="flex items-center gap-1.5">
                    <Receipt className="size-4 text-muted-foreground" aria-hidden="true" />
                    Delivery fee
                  </CardTitle>
                  <CardDescription>What the worker earns for the whole route — they keep 100% of it.</CardDescription>
                </CardHeader>
                <CardContent>
                  <DeliveryFeeBreakdown rate={rate} km={route.km} stopCount={stopCount} fee={fee} currencyCode={currencyCode} roadKnown={route.roadKnown} />
                </CardContent>
              </Card>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="space-y-1.5">
          <Button type="button" onClick={handleSubmit} disabled={!canSubmit} className="w-full">
            {submitting ? "Posting…" : "Post delivery gig"}
          </Button>
          <AnimatePresence initial={false}>
            {missingReason && !submitting && (
              <motion.p
                key="missing-reason"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.15 }}
                className="overflow-hidden text-center text-xs text-muted"
              >
                {missingReason}
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Wide map column — takes all the remaining width, and stays in view
          while the (usually shorter) field column scrolls beside it. The
          pick-up/drop-off list itself lives in the sidebar card above,
          driven by the same `route` (useDeliveryRoute) instance. */}
      <div className="mt-3 lg:sticky lg:top-6 lg:mt-0 lg:min-w-0 lg:flex-1">
        <Card size="sm">
          <CardContent>
            <DeliveryRouteMap route={route} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
