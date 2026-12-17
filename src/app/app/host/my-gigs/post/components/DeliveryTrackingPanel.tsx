"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, BadgeCheck, Banknote, Calendar, Heart, MapPinned, Route, User, Wallet } from "lucide-react";
import WorkingTimer from "@/components/WorkingTimer";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { capitalize, formatDuration, formatGigSchedule, payLabel, salary } from "@/lib/gig-format";
import {
  HOST_GIG_COLLECTIONS,
  payableAmountForWorker,
  subscribeHostGigDetail,
  toggleFavoriteWorker,
  type HostGig,
  type HostGigDetail,
  type HostGigWorkerEntry,
} from "@/lib/host-gigs";
import { cn } from "@/lib/utils";
import { useFavoriteWorkerIds } from "@/hooks/use-favorite-worker-ids";
import { useAppSelector } from "@/store/hooks";
import CashPaymentDialog from "../../components/CashPaymentDialog";
import LocationRequestsCard from "../../components/LocationRequestsCard";
import ViewPaymentCodeDialog from "../../components/ViewPaymentCodeDialog";
import WorkerTrackingMap from "../../components/WorkerTrackingMap";
import DeliveryStopsMap from "./DeliveryStopsMap";
import { HostInvoiceReviewDialog, InvoiceDialog, ViewInvoiceButton } from "@/components/WorkInvoice";
import { INVOICE_COLLECTIONS, invoiceId } from "@/lib/invoices";

function initials(name: string) {
  return name.trim().slice(0, 2).toUpperCase() || "?";
}

function formatStatus(status: string) {
  return capitalize(status.replace(/_/g, " "));
}

function StatTile({ icon: Icon, label, value }: { icon: typeof User; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl border border-hairline bg-card px-3.5 py-2.5">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted">
        <Icon className="size-4" />
      </div>
      <div className="min-w-0">
        <p className="text-[11px] text-muted">{label}</p>
        <p className="truncate text-sm font-semibold text-ink">{value}</p>
      </div>
    </div>
  );
}

// Same six-value lifecycle every active gig moves through (working_ui.dart's
// GigStep / kStepLabelsDelivery) — used here only to order "done vs. current
// vs. not yet" for the stop list below, not to render a label.
const STEP_ORDER = ["navigating", "arrived", "working", "task_complete", "payment", "completed"];
function stepIndex(status: string): number {
  const i = STEP_ORDER.indexOf(status);
  return i === -1 ? 0 : i;
}

interface StopRowProps {
  marker: string;
  label: string;
  address: string;
  note?: string;
  done: boolean;
  current: boolean;
  // Proof photo the worker took at this stop (DeliveryPhotoService on the
  // worker app) — absent until it's actually uploaded, even if the stop
  // itself is already marked done.
  photoUrl?: string | null;
}

function StopRow({ marker, label, address, note, done, current, photoUrl }: StopRowProps) {
  return (
    <div className="flex items-start gap-2.5 px-3 py-2.5">
      <span
        className={cn(
          "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold",
          done || current ? "bg-host text-on-host" : "bg-secondary text-muted-foreground"
        )}
      >
        {done ? "✓" : marker}
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm font-medium text-ink", current && "text-host")}>{label}</p>
        <p className="text-xs text-muted">{address || "—"}</p>
        {note && (
          <p className="text-xs text-muted">
            <span className="font-medium">Note: </span>
            <span className="italic">{note}</span>
          </p>
        )}
      </div>
      {photoUrl && (
        <a href={photoUrl} target="_blank" rel="noopener noreferrer" className="shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element -- external Firebase Storage URL, not a static asset next/image can optimize */}
          <img
            src={photoUrl}
            alt={`${label} proof photo`}
            className="size-12 rounded-md border border-input object-cover transition-opacity hover:opacity-85"
          />
        </a>
      )}
    </div>
  );
}

interface DeliveryTrackingPanelProps {
  gig: HostGig;
  onBack: () => void;
}

// Live tracking for one delivery booking — this is what an active booking
// row opens into now, instead of sending the host to the old single-
// destination gig-detail page ([gigType]/[id]/page.tsx). That page's
// WorkerTrackingMap only ever knows one destination (gig.location or
// gig.dropoffLocation) — it has no idea what `drops`/`currentDropIndex`
// (DeliveryJobScreen's multi-stop fields) are, so it showed the wrong — or
// no — destination for a multi-stop route. This panel reads those fields
// directly via the same live subscribeHostGigDetail every gig-detail page
// already uses.
export default function DeliveryTrackingPanel({ gig, onBack }: DeliveryTrackingPanelProps) {
  const [detail, setDetail] = useState<HostGigDetail | null>(null);
  const [loadError, setLoadError] = useState(false);
  // Same "review invoice -> cash payment" chain as the regular gig-detail
  // page (page.tsx) — "Gig Complete" opens the host's review of the
  // worker's invoice first; approving it sets the payment dialog's default
  // amount.
  const [reviewTarget, setReviewTarget] = useState<HostGigWorkerEntry | null>(null);
  const [invoiceAmount, setInvoiceAmount] = useState<number | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<HostGigWorkerEntry | null>(null);
  const [viewCodeTarget, setViewCodeTarget] = useState<HostGigWorkerEntry | null>(null);
  const [viewInvoiceId, setViewInvoiceId] = useState<string | null>(null);
  const [favoritingId, setFavoritingId] = useState<string | null>(null);

  const hostId = useAppSelector((root) => root.user.authUser?.uid);
  const favoriteIds = useFavoriteWorkerIds(hostId);

  async function handleToggleFavorite(w: HostGigWorkerEntry) {
    if (!hostId) return;
    const isFavorite = favoriteIds.has(w.workerId);
    setFavoritingId(w.workerId);
    try {
      const result = await toggleFavoriteWorker(hostId, w.workerId, isFavorite);
      if (!result.ok) toast.error(result.reason);
    } catch (err) {
      console.error("Failed to update favorites:", err);
      toast.error("Couldn't update favorites. Please try again.");
    } finally {
      setFavoritingId(null);
    }
  }

  useEffect(() => {
    // Resetting for a newly-tracked gig, not reacting to local state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDetail(null);
    setLoadError(false);
    const unsubscribe = subscribeHostGigDetail(
      gig.gigType,
      gig.id,
      (d) => setDetail(d),
      (err) => {
        console.error("Failed to track delivery gig:", err);
        setLoadError(true);
      }
    );
    return unsubscribe;
  }, [gig.gigType, gig.id]);

  // A delivery route is one worker's job end to end — unlike a multi-slot
  // open gig, there's no sense in which a second worker is also "on" this
  // same route, so the first assigned worker drives the whole stop list.
  const worker = detail?.workers[0] ?? null;
  const step = worker ? stepIndex(worker.status) : -1;
  const currentDropIndex = worker?.currentDropIndex ?? 0;

  const trackableWorkers =
    detail?.workers.filter((w) => w.workerLocation && (w.status === "navigating" || w.status === "working")) ?? [];

  function dropState(i: number): "done" | "current" | "pending" {
    if (step > 2) return "done";
    if (step === 2) {
      if (i < currentDropIndex) return "done";
      if (i === currentDropIndex) return "current";
    }
    return "pending";
  }

  return (
    <div className="space-y-3">
      <div className="lg:flex lg:items-start lg:gap-4">
        <div className="space-y-3 lg:w-[23rem] lg:shrink-0">
          <Button variant="ghost" size="sm" className="-ml-2 gap-1.5" onClick={onBack}>
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back to all bookings
          </Button>

          <LocationRequestsCard collectionName={HOST_GIG_COLLECTIONS[gig.gigType]} gigId={gig.id} />

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-1">
            <StatTile
              icon={Wallet}
              label="Rate"
              value={payLabel(gig.currencyCode, { payType: gig.payType, budget: gig.budget, hourlyRate: gig.hourlyRate })}
            />
            <StatTile icon={Route} label="Stops" value={`${gig.dropsCount} stop${gig.dropsCount === 1 ? "" : "s"}`} />
            <StatTile
              icon={MapPinned}
              label="Route distance"
              value={gig.routeDistanceKm != null ? `${gig.routeDistanceKm.toFixed(1)} km` : "—"}
            />
          </div>

          <Card size="sm">
            <CardHeader className="p-0">
              <CardTitle className="px-4 pt-3 text-sm">Delivery Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 px-4 pb-4">
              {detail?.description && <p className="text-sm text-ink">{detail.description}</p>}
              <div className="flex items-start gap-2.5">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted">
                  <Calendar className="size-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-muted">Scheduled</p>
                  <p className="text-sm text-ink">{formatGigSchedule(gig.scheduledDate)}</p>
                </div>
              </div>
              {detail?.deliveryPayer && (
                <>
                  <Separator />
                  <div className="flex items-start gap-2.5">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted">
                      <User className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-muted">Who pays</p>
                      <p className="text-sm text-ink">
                        {detail.deliveryPayer === "receiver"
                          ? `${detail.receiverName?.trim() || "The receiver"} pays cash on delivery`
                          : "Host pays"}
                      </p>
                      {detail.deliveryPayer === "receiver" && detail.receiverPhone && (
                        <p className="text-xs text-muted">{detail.receiverPhone}</p>
                      )}
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">{gig.title}</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {worker?.status === "working" && worker.workStartedAt && (
                    <WorkingTimer startedAt={worker.workStartedAt} />
                  )}
                  {worker?.status === "completed" && (
                    <Badge className="bg-(--success-tint) text-(--success-text)">
                      <Banknote />
                      Paid
                    </Badge>
                  )}
                  <Badge variant="secondary">{formatStatus(worker?.status ?? gig.status)}</Badge>
                </div>
              </CardTitle>
              <CardDescription>
                {worker ? (
                  <span className="flex items-center gap-2">
                    <Avatar size="sm">
                      <AvatarImage src={worker.photoUrl || undefined} alt={worker.workerName} />
                      <AvatarFallback className="text-xs">{initials(worker.workerName)}</AvatarFallback>
                    </Avatar>
                    <span className="flex items-center gap-1">
                      Assigned to {worker.workerName}
                      {worker.isVerified && (
                        <BadgeCheck className="size-3.5 shrink-0 fill-(--worker-end) text-white" aria-label="Verified">
                          <title>Verified</title>
                        </BadgeCheck>
                      )}
                    </span>
                  </span>
                ) : (
                  "Waiting for a worker to accept this delivery."
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {loadError ? (
                <p className="text-sm text-destructive">Couldn&apos;t load live tracking. Please try again.</p>
              ) : !detail ? (
                <Skeleton className="h-40 w-full rounded-lg" />
              ) : (
                <>
                  <div className="divide-y divide-input rounded-md border border-input">
                    <StopRow
                      marker="P"
                      label="Pick-up"
                      address={gig.address}
                      done={step > 0}
                      current={step === 0}
                      photoUrl={worker?.pickupPhotoUrl}
                    />
                    {detail.drops.map((drop, i) => (
                      <StopRow
                        key={i}
                        marker={`${i + 1}`}
                        label={`Stop ${i + 1}`}
                        address={drop.address}
                        note={drop.note}
                        done={dropState(i) === "done"}
                        current={dropState(i) === "current"}
                        photoUrl={worker?.dropPhotoUrls[i]}
                      />
                    ))}
                  </div>

                  {worker && worker.durationSeconds != null && (
                    <div className="grid grid-cols-2 gap-3 border-t border-hairline pt-3">
                      <div>
                        <p className="text-xs text-muted">Worked Hours</p>
                        <p className="text-sm font-medium text-ink">{formatDuration(worker.durationSeconds)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted">Final Payment</p>
                        <p className="text-sm font-medium text-ink">
                          {salary(detail.currencyCode, payableAmountForWorker(detail, worker))}
                        </p>
                      </div>
                    </div>
                  )}

                  {worker?.status === "task_complete" && (
                    <div className="border-t border-hairline pt-3">
                      {detail.deliveryPayer === "receiver" && (
                        <p className="mb-2 text-xs text-muted">
                          Item delivered. Check the drop-off photo, then confirm the delivery.{" "}
                          {detail.receiverName?.trim() || "The receiver"} pays {worker.workerName}{" "}
                          {salary(detail.currencyCode, payableAmountForWorker(detail, worker))} cash.
                        </p>
                      )}
                      <Button
                        size="sm"
                        onClick={() => setReviewTarget(worker)}
                        className="bg-(--success-start) text-white hover:bg-(--success-end)"
                      >
                        Gig Complete
                      </Button>
                    </div>
                  )}
                  {worker?.status === "payment" && worker.paymentCode && (
                    <div className="border-t border-hairline pt-3">
                      <Button size="sm" variant="outline" onClick={() => setViewCodeTarget(worker)}>
                        Show Payment Code
                      </Button>
                    </div>
                  )}
                  {worker?.status === "payment" && !worker.paymentCode && detail.deliveryPayer === "receiver" && (
                    <div className="border-t border-hairline pt-3">
                      <p className="text-xs text-muted">
                        Waiting for the cash — {worker.workerName} is collecting{" "}
                        {salary(detail.currencyCode, payableAmountForWorker(detail, worker))} from{" "}
                        {detail.receiverName?.trim() || "the receiver"} and will confirm when paid.
                      </p>
                    </div>
                  )}
                  {worker &&
                    (worker.status === "task_complete" || worker.status === "payment" || worker.status === "completed") && (
                      <div>
                        <ViewInvoiceButton
                          onClick={() =>
                            setViewInvoiceId(invoiceId(INVOICE_COLLECTIONS[gig.gigType], gig.id, worker.workerId))
                          }
                        />
                      </div>
                    )}
                  {worker?.status === "completed" && (
                    <div className="flex items-center justify-end gap-2 border-t border-hairline pt-3">
                      <button
                        type="button"
                        disabled={favoritingId !== null}
                        onClick={() => handleToggleFavorite(worker)}
                        className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-60 ${
                          favoriteIds.has(worker.workerId)
                            ? "border-destructive/40 bg-destructive/10 text-destructive"
                            : "border-hairline text-muted hover:bg-accent"
                        }`}
                      >
                        <Heart
                          className={`size-3.5 shrink-0 ${favoriteIds.has(worker.workerId) ? "fill-destructive" : ""}`}
                        />
                        {favoriteIds.has(worker.workerId) ? "In Favorites" : "Add to Favorites"}
                      </button>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="mt-3 lg:sticky lg:top-6 lg:mt-0 lg:min-w-0 lg:flex-1">
          <Card size="sm">
            <CardContent>
              {loadError ? (
                <p className="text-sm text-destructive">Couldn&apos;t load live tracking. Please try again.</p>
              ) : !detail ? (
                <Skeleton className="h-80 w-full rounded-lg lg:h-[44rem]" />
              ) : trackableWorkers.length > 0 && detail.location ? (
                <WorkerTrackingMap
                  mapClassName="h-80 w-full lg:h-[44rem]"
                  workers={trackableWorkers.map((w) => ({
                    workerId: w.workerId,
                    workerName: w.workerName,
                    location: w.workerLocation!,
                    photoUrl: w.photoUrl,
                    destination:
                      w.status === "working"
                        ? (detail.drops[w.currentDropIndex]?.location ?? detail.location!)
                        : detail.location!,
                  }))}
                  pickup={detail.location}
                  pickupDone={step > 0}
                  stops={detail.drops.map((drop, i) => ({
                    location: drop.location,
                    label: `${i + 1}`,
                    done: dropState(i) === "done",
                  }))}
                />
              ) : detail.location ? (
                <DeliveryStopsMap
                  mapClassName="h-80 w-full lg:h-[44rem]"
                  pickup={detail.location}
                  pickupDone={step > 0}
                  stops={detail.drops.map((drop, i) => ({
                    location: drop.location,
                    label: `${i + 1}`,
                    done: dropState(i) === "done",
                  }))}
                />
              ) : (
                <div className="flex h-80 items-center justify-center rounded-lg border border-dashed border-input text-center text-sm text-muted lg:h-[44rem]">
                  {worker ? "Not currently en route — check back once the worker starts moving." : "No worker assigned yet."}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <HostInvoiceReviewDialog
        invoiceId={reviewTarget ? invoiceId(INVOICE_COLLECTIONS[gig.gigType], gig.id, reviewTarget.workerId) : null}
        onDecision={(decision) => {
          setInvoiceAmount(decision.kind === "approved" ? decision.amount : null);
          setPaymentTarget(reviewTarget);
          setReviewTarget(null);
        }}
        onOpenChange={(open) => {
          if (!open) setReviewTarget(null);
        }}
      />

      <CashPaymentDialog
        gig={detail}
        worker={paymentTarget}
        defaultAmount={invoiceAmount}
        onOpenChange={(open) => {
          if (!open) {
            setPaymentTarget(null);
            setInvoiceAmount(null);
          }
        }}
      />

      <InvoiceDialog
        invoiceId={viewInvoiceId}
        viewerIsWorker={false}
        onOpenChange={(open) => {
          if (!open) setViewInvoiceId(null);
        }}
      />

      <ViewPaymentCodeDialog
        workerName={viewCodeTarget?.workerName ?? null}
        paymentCode={viewCodeTarget?.paymentCode ?? null}
        onOpenChange={(open) => {
          if (!open) setViewCodeTarget(null);
        }}
      />
    </div>
  );
}
