"use client";

import { GigPhotos } from "@/app/app/host/my-gigs/post/components/GigPhotosInput";
import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft,
  BadgeCheck,
  Banknote,
  Briefcase,
  Calendar,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  Flag,
  Heart,
  Hourglass,
  MapPin,
  AlertCircle,
  Bookmark,
  Navigation,
  Pencil,
  Phone,
  RefreshCw,
  Trash2,
  User,
  Users,
  Wallet,
  XCircle,
} from "lucide-react";
import JoshDiv from "@/components/DivAnimation";
import SkillIcon from "@/components/SkillIcon";
import WorkingTimer from "@/components/WorkingTimer";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { capitalize, formatDuration, formatGigSchedule, formatSchedule, formatWorkDuration, payLabel, salary } from "@/lib/gig-format";
import { GIG_TYPE_BADGE_CLASSES, type GigTypeKey } from "@/lib/earnings";
import {
  HOST_GIG_COLLECTIONS,
  canCancelGig,
  canDeleteGig,
  canEditGig,
  canPostAgain,
  closeRemainingSpots,
  deleteGig,
  isAcceptingApplicants,
  keepLookingForReplacement,
  markGigComplete,
  needsCompletionDecision,
  payableAmountForWorker,
  selectApplicantForOpenGig,
  subscribeHostGigDetail,
  toggleFavoriteWorker,
  type HostGigApplicantEntry,
  type HostGigDetail,
  type HostGigWorkerEntry,
} from "@/lib/host-gigs";
import { setPostAgainPrefill } from "@/lib/post-again";
import type { ExperienceLevel } from "@/lib/post-gig";
import { useFavoriteWorkerIds } from "@/hooks/use-favorite-worker-ids";
import { useRateAfterCompletion } from "@/hooks/use-rate-after-completion";
import { useAppSelector } from "@/store/hooks";
import CancelGigDialog from "../../components/CancelGigDialog";
import CashPaymentDialog from "../../components/CashPaymentDialog";
import SaveTemplateDialog from "../../components/SaveTemplateDialog";
import ViewPaymentCodeDialog from "../../components/ViewPaymentCodeDialog";
import { HostInvoiceReviewDialog, InvoiceDialog, ViewInvoiceButton } from "@/components/WorkInvoice";
import { INVOICE_COLLECTIONS, invoiceId } from "@/lib/invoices";
import GigLocationMap from "../../components/GigLocationMap";
import LocationRequestsCard from "../../components/LocationRequestsCard";
import WorkerTrackingMap from "../../components/WorkerTrackingMap";

function formatStatus(status: string) {
  return capitalize(status.replace(/_/g, " "));
}

// Same 6-state progress machine as any other gig (navigating -> arrived ->
// working -> task_complete -> payment -> completed) — a route gig just
// relabels it, mirroring active_gig_step.dart's kStepLabelsDelivery exactly,
// since "working" means "picked up, now heading to the drop-off" there.
const ROUTE_STATUS_LABELS: Record<string, string> = {
  navigating: "To Pick-up",
  arrived: "At Pick-up",
  working: "Delivering",
  task_complete: "Delivered",
  payment: "Getting Paid",
  completed: "Completed",
};

function formatWorkerStatus(status: string, isRouteGig: boolean): string {
  if (isRouteGig && status in ROUTE_STATUS_LABELS) return ROUTE_STATUS_LABELS[status];
  return formatStatus(status);
}

function isGigType(value: string): value is GigTypeKey {
  return value === "quick" || value === "open" || value === "offered";
}

function initials(name: string) {
  return name.trim().slice(0, 2).toUpperCase() || "?";
}

// Worker/applicant skill lists can run long — caps the row at 5, with the
// gig's own required skill(s) (requiredSkills for Open, skillRequired for
// Offered) sorted first so the relevant match is never the one hidden
// behind "+N".
const MAX_VISIBLE_SKILLS = 5;

function SkillBadges({ skills, gig }: { skills: string[]; gig: HostGigDetail }) {
  if (skills.length === 0) return null;
  const required = new Set(
    [...(gig.requiredSkills ?? []), gig.skillRequired].filter((s): s is string => !!s).map((s) => s.toLowerCase())
  );
  const ordered =
    required.size === 0
      ? skills
      : [...skills].sort((a, b) => Number(required.has(b.toLowerCase())) - Number(required.has(a.toLowerCase())));
  const shown = ordered.slice(0, MAX_VISIBLE_SKILLS);
  const extra = ordered.length - shown.length;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {shown.map((skill) => (
        <Badge key={skill} variant="secondary" className="text-xs">
          {skill}
        </Badge>
      ))}
      {extra > 0 && (
        <Badge variant="secondary" className="text-xs text-muted">
          +{extra}
        </Badge>
      )}
    </div>
  );
}

function SectionLabel({ icon: Icon, children }: { icon: typeof User; children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
      <Icon className="size-3.5 shrink-0" />
      {children}
    </p>
  );
}

// Purely presentational — color-codes each worker's status pill by what
// phase of the journey it's in, instead of one uniform gray badge, so the
// Workers list reads at a glance.
const WORKER_STATUS_CLASSES: Record<string, string> = {
  navigating: "bg-(--worker-tint) text-(--worker-text)",
  arrived: "bg-(--worker-tint) text-(--worker-text)",
  working: "bg-(--host-tint) text-(--host-text)",
  task_complete: "bg-(--host-tint) text-(--host-text)",
  payment: "bg-(--offered-tint) text-(--offered-text)",
  completed: "bg-(--success-tint) text-(--success-text)",
  declined: "bg-(--danger-tint) text-(--danger-text)",
  cancelled: "bg-(--danger-tint) text-(--danger-text)",
  no_worker: "bg-(--danger-tint) text-(--danger-text)",
};

// Same per-status icons the host app's own progress tracker uses
// (_GigProgressCard._stepIcons in gig_progress_tracker.dart) — declined /
// cancelled / no_worker have no icon there either, just the red color above.
const WORKER_STATUS_ICONS: Partial<Record<string, typeof User>> = {
  navigating: Navigation,
  arrived: MapPin,
  working: Briefcase,
  task_complete: CheckCircle2,
  payment: CreditCard,
  completed: BadgeCheck,
};

// Same idea for the Timeline card's dots — a color per milestone instead of
// one uniform worker-blue marker.
const TIMELINE_DOT_CLASSES: Record<string, string> = {
  "Gig posted": "bg-worker",
  "Search started": "bg-worker",
  "Dispatched to a worker": "bg-(--host-start)",
  "Worker selected": "bg-(--host-start)",
  "Work completed": "bg-(--success-text)",
  Completed: "bg-(--success-text)",
  "Cancellation requested": "bg-destructive",
  Cancelled: "bg-destructive",
};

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

export default function HostGigDetailPage({ params }: { params: Promise<{ gigType: string; id: string }> }) {
  const { gigType: rawGigType, id } = use(params);
  const router = useRouter();
  const [gig, setGig] = useState<HostGigDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [confirmApplicant, setConfirmApplicant] = useState<HostGigApplicantEntry | null>(null);
  const [confirmCloseSpots, setConfirmCloseSpots] = useState(false);
  const [closingSpots, setClosingSpots] = useState(false);
  const [confirmMarkComplete, setConfirmMarkComplete] = useState(false);
  const [markingComplete, setMarkingComplete] = useState(false);
  const [confirmDeleteGig, setConfirmDeleteGig] = useState(false);
  const [deletingGig, setDeletingGig] = useState(false);
  const [keepLookingOpen, setKeepLookingOpen] = useState(false);
  const [keepLookingDate, setKeepLookingDate] = useState("");
  const [keepLookingTime, setKeepLookingTime] = useState("");
  const [settingKeepLooking, setSettingKeepLooking] = useState(false);
  const [paymentTarget, setPaymentTarget] = useState<HostGigWorkerEntry | null>(null);
  // True when paymentTarget was set only to rate (gig already completed).
  const [rateOnly, setRateOnly] = useState(false);
  const [savingTemplateFor, setSavingTemplateFor] = useState<HostGigDetail | null>(null);
  const [cancellingGig, setCancellingGig] = useState<HostGigDetail | null>(null);
  const [viewCodeTarget, setViewCodeTarget] = useState<HostGigWorkerEntry | null>(null);
  // Work invoice: "Gig Complete" first opens the host's review of the
  // worker's invoice; approving it sets the payment dialog's default amount.
  const [reviewTarget, setReviewTarget] = useState<HostGigWorkerEntry | null>(null);
  const [invoiceAmount, setInvoiceAmount] = useState<number | null>(null);
  const [viewInvoiceId, setViewInvoiceId] = useState<string | null>(null);
  const [favoritingId, setFavoritingId] = useState<string | null>(null);
  // Workers default to expanded — this just tracks who's been collapsed,
  // rather than who's been expanded, so a newly-appearing worker starts open.
  const [collapsedWorkerIds, setCollapsedWorkerIds] = useState<Set<string>>(new Set());
  // workerId -> a nonce that changes every time that worker's status
  // changes, so the row remounts (see the `key` below) and its glow
  // animation plays again — a plain re-render wouldn't restart a finished
  // CSS animation since the class name itself doesn't change.
  const [statusGlowNonces, setStatusGlowNonces] = useState<Map<string, number>>(new Map());
  const prevWorkerStatusesRef = useRef<Map<string, string> | null>(null);

  const hostId = useAppSelector((root) => root.user.authUser?.uid);
  // Completed without the payment dialog (auto-completed delivery): ask the
  // host to rate the worker once.
  useRateAfterCompletion(gig, hostId, (w) => {
    setRateOnly(true);
    setPaymentTarget(w);
  }, paymentTarget === null);
  const favoriteIds = useFavoriteWorkerIds(hostId);

  const gigType = isGigType(rawGigType) ? rawGigType : null;

  function toggleWorkerCollapsed(workerId: string) {
    setCollapsedWorkerIds((prev) => {
      const next = new Set(prev);
      if (next.has(workerId)) next.delete(workerId);
      else next.add(workerId);
      return next;
    });
  }

  async function handleToggleFavorite(worker: HostGigWorkerEntry) {
    if (!hostId) return;
    const isFavorite = favoriteIds.has(worker.workerId);
    setFavoritingId(worker.workerId);
    try {
      const result = await toggleFavoriteWorker(hostId, worker.workerId, isFavorite);
      if (!result.ok) toast.error(result.reason);
    } catch (err) {
      console.error("Failed to update favorites:", err);
      toast.error("Couldn't update favorites. Please try again.");
    } finally {
      setFavoritingId(null);
    }
  }

  // Selecting an applicant no longer needs a manual re-fetch afterward — the
  // live subscription below picks up the resulting gig-doc/workers-
  // subcollection writes on its own.
  async function confirmSelectApplicant() {
    if (!gig || !confirmApplicant) return;
    const applicant = confirmApplicant;
    setSelectingId(applicant.workerId);
    try {
      const result = await selectApplicantForOpenGig(gig, applicant);
      if (result.ok) {
        toast.success(`${applicant.workerName} has been selected.`);
      } else {
        toast.error(result.reason);
      }
    } catch (err) {
      console.error("Failed to select applicant:", err);
      toast.error("Couldn't select this worker. Please try again.");
    } finally {
      setSelectingId(null);
      setConfirmApplicant(null);
    }
  }

  // Same live-subscription pattern as confirmSelectApplicant above — no
  // manual re-fetch needed, the detail subscription picks up slotsClosed
  // and the cleared applicants array on its own.
  async function handleCloseRemainingSpots() {
    if (!gig) return;
    setClosingSpots(true);
    try {
      const result = await closeRemainingSpots(gig);
      if (result.ok) {
        toast.success("Remaining spots closed — no longer accepting new applicants.");
      } else {
        toast.error(result.reason);
      }
    } catch (err) {
      console.error("Failed to close remaining spots:", err);
      toast.error("Couldn't close the remaining spots. Please try again.");
    } finally {
      setClosingSpots(false);
      setConfirmCloseSpots(false);
    }
  }

  async function handleMarkComplete() {
    if (!gig) return;
    setMarkingComplete(true);
    try {
      const result = await markGigComplete(gig);
      if (result.ok) {
        toast.success("Gig marked complete.");
      } else {
        toast.error(result.reason);
      }
    } catch (err) {
      console.error("Failed to mark gig complete:", err);
      toast.error("Couldn't mark this gig complete. Please try again.");
    } finally {
      setMarkingComplete(false);
      setConfirmMarkComplete(false);
    }
  }

  async function handleDeleteGig() {
    if (!gig) return;
    setDeletingGig(true);
    try {
      const result = await deleteGig(gig);
      if (result.ok) {
        toast.success("Gig deleted.");
        router.push("/app/host/my-gigs");
      } else {
        toast.error(result.reason);
      }
    } catch (err) {
      console.error("Failed to delete gig:", err);
      toast.error("Couldn't delete this gig. Please try again.");
    } finally {
      setDeletingGig(false);
      setConfirmDeleteGig(false);
    }
  }

  function openKeepLookingDialog() {
    setKeepLookingDate("");
    setKeepLookingTime("");
    setKeepLookingOpen(true);
  }

  async function handleKeepLooking() {
    if (!gig || !keepLookingDate) return;
    const [year, month, day] = keepLookingDate.split("-").map(Number);
    let hour = 8;
    let minute = 0;
    if (keepLookingTime) {
      [hour, minute] = keepLookingTime.split(":").map(Number);
    }
    const scheduledDate = new Date(year, month - 1, day, hour, minute);
    setSettingKeepLooking(true);
    try {
      const result = await keepLookingForReplacement(gig, scheduledDate);
      if (result.ok) {
        toast.success("Looking for a replacement — the gig is accepting applicants again.");
        setKeepLookingOpen(false);
      } else {
        toast.error(result.reason);
      }
    } catch (err) {
      console.error("Failed to set keep-looking schedule:", err);
      toast.error("Couldn't update this gig. Please try again.");
    } finally {
      setSettingKeepLooking(false);
    }
  }

  // Seeds a one-off prefill (see post-again.ts) and hands off to the
  // posting form on its matching tab — schedule, location, and (for
  // offered gigs) the picked workers are deliberately left for the host to
  // set fresh, same as any new post.
  function handlePostAgain() {
    if (!gig) return;
    setPostAgainPrefill({
      gigType: gig.gigType,
      title: gig.title,
      description: gig.description,
      payType: gig.payType === "hourly" ? "hourly" : "flat",
      amount: gig.payType === "hourly" ? (gig.hourlyRate ?? gig.ratePerSlot) : gig.ratePerSlot,
      workDurationHours: gig.workDurationHours,
      workerSlots: gig.workerSlots,
      requiredSkill: gig.requiredSkills?.[0],
      skillRequired: gig.skillRequired,
      experienceLevel: gig.experienceLevel as ExperienceLevel | undefined,
    });
    router.push(`/app/host/my-gigs/post?tab=${gig.gigType}`);
  }

  useEffect(() => {
    if (!gigType) {
      // Resetting local state before bailing out, not reacting to it.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setError("Unknown gig type.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);

    const unsubscribe = subscribeHostGigDetail(
      gigType,
      id,
      (fetched) => {
        if (!fetched) setError("This gig couldn't be found.");
        else setGig(fetched);
        setLoading(false);
      },
      (err) => {
        console.error("Failed to load gig details:", err);
        setError("Couldn't load this gig. Please try again.");
        setLoading(false);
      }
    );

    return unsubscribe;
  }, [gigType, id]);

  // Flags whichever workers just had a status change (a host looking at the
  // page while, say, a worker moves from 'arrived' to 'working' should see
  // that update happen, not just silently find the badge different later).
  useEffect(() => {
    if (!gig) return;
    const prev = prevWorkerStatusesRef.current;
    if (prev) {
      const changedIds = gig.workers
        .filter((w) => {
          const prevStatus = prev.get(w.workerId);
          return prevStatus !== undefined && prevStatus !== w.status;
        })
        .map((w) => w.workerId);
      if (changedIds.length > 0) {
        const now = Date.now();
        setStatusGlowNonces((current) => {
          const next = new Map(current);
          for (const id of changedIds) next.set(id, now);
          return next;
        });
      }
    }
    prevWorkerStatusesRef.current = new Map(gig.workers.map((w) => [w.workerId, w.status]));
  }, [gig]);

  // Mirrors working_ui.dart's `_isTravelling`: the worker's device only pings
  // workerLocation while actually navigating — either toward the gig itself
  // (status "navigating"), or, on a route gig, toward the drop-off once
  // they've picked up (status "working" with a drop-off set). Any other
  // status (arrived, task_complete, payment, completed, or "working" on a
  // non-route gig) means the last-written location is just stale, so the
  // map hides rather than show a frozen pin as if it were still live.
  const trackableWorkers =
    gig?.workers.filter(
      (w) => w.workerLocation && (w.status === "navigating" || (w.status === "working" && gig.dropoffLocation != null))
    ) ?? [];

  return (
    <JoshDiv>
      <Button
        variant="ghost"
        size="sm"
        className="mb-2 -ml-2 gap-1.5"
        render={<Link href="/app/host/my-gigs" />}
        nativeButton={false}
      >
        <ArrowLeft className="size-4" />
        Back to My Gigs
      </Button>

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-32 w-full rounded-2xl" />
          <Skeleton className="h-32 w-full rounded-2xl" />
        </div>
      ) : error || !gig ? (
        <p className="text-sm text-destructive">{error ?? "This gig couldn't be found."}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-baseline gap-2">
                <h1 className="text-2xl font-bold text-ink">{gig.title}</h1>
                <span className="text-xs text-muted">#{gig.id.slice(-6).toUpperCase()}</span>
              </div>
              <p className="flex items-center gap-1.5 text-sm text-muted">
                <Calendar className="size-3.5 shrink-0" />
                Posted {formatSchedule(gig.createdAt)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="secondary" className={GIG_TYPE_BADGE_CLASSES[gig.gigType]}>
                {capitalize(gig.gigType)}
              </Badge>
              <Badge variant="secondary">{formatStatus(gig.status)}</Badge>
              {canEditGig(gig) && (
                <Button
                  variant="outline"
                  size="sm"
                  render={<Link href={`/app/host/my-gigs/post?tab=${gig.gigType}&editId=${gig.id}`} />}
                  nativeButton={false}
                >
                  <Pencil className="size-3.5" />
                  Edit
                </Button>
              )}
              {canPostAgain(gig) && (
                <Button variant="outline" size="sm" onClick={handlePostAgain}>
                  <RefreshCw className="size-3.5" />
                  Post Again
                </Button>
              )}
              {canCancelGig(gig) && (
                <Button
                  variant="outline"
                  size="sm"
                  className="border-(--danger-text)/30 text-(--danger-text) hover:bg-(--danger-tint)"
                  onClick={() => setCancellingGig(gig)}
                >
                  <XCircle className="size-3.5" />
                  Cancel Gig
                </Button>
              )}
              {canDeleteGig(gig) && (
                <Button
                  variant="outline"
                  size="sm"
                  className="border-(--danger-text)/30 text-(--danger-text) hover:bg-(--danger-tint)"
                  onClick={() => setConfirmDeleteGig(true)}
                >
                  <Trash2 className="size-3.5" />
                  Delete
                </Button>
              )}
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="Save as Template"
                onClick={() => setSavingTemplateFor(gig)}
              >
                <Bookmark className="size-3.5" />
              </Button>
            </div>
          </div>

          {needsCompletionDecision(gig) && (
            <Card className="mt-4 border-(--host-tint) bg-(--host-tint)/30 p-4">
              <div className="flex items-start gap-3">
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-(--host-text)" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">This gig didn&apos;t fill all its slots</p>
                  <p className="mt-0.5 text-sm text-muted">
                    Mark it complete, or keep looking for another worker for the remaining{" "}
                    {gig.workerSlots - gig.filledSlotCount} spot
                    {gig.workerSlots - gig.filledSlotCount === 1 ? "" : "s"}?
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={openKeepLookingDialog}>
                      Keep Looking
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => setConfirmMarkComplete(true)}
                      className="bg-(--success-start) text-white hover:bg-(--success-end)"
                    >
                      Mark Complete
                    </Button>
                  </div>
                </div>
              </div>
            </Card>
          )}

          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <StatTile icon={Users} label="Workers" value={`${gig.filledSlotCount} / ${gig.workerSlots}`} />
            <StatTile
              icon={Wallet}
              label="Rate / worker"
              value={payLabel(gig.currencyCode, { payType: gig.payType, budget: gig.ratePerSlot, hourlyRate: gig.hourlyRate })}
            />
            <StatTile
              icon={Banknote}
              label={gig.payType === "hourly" ? "Estimated total" : "Total budget"}
              value={gig.payType === "hourly" ? `${salary(gig.currencyCode, gig.budget)} (est.)` : payLabel(gig.currencyCode, gig)}
            />
          </div>

          <div className="mt-6 grid gap-4 lg:grid-cols-5">
            <div className="space-y-4 lg:col-span-3">
              <Card className="p-5">
                <CardHeader className="flex flex-row items-start justify-between gap-2 p-0">
                  <div>
                    <CardTitle className="text-sm">Workers</CardTitle>
                    <CardDescription>
                      Skills, progress, and payment status for each assigned worker
                    </CardDescription>
                  </div>
                  {gig.gigType === "open" && gig.filledSlotCount > 0 && isAcceptingApplicants(gig) && (
                    <Button variant="outline" size="sm" onClick={() => setConfirmCloseSpots(true)}>
                      Close remaining spots
                    </Button>
                  )}
                </CardHeader>
                <CardContent className="mt-3 space-y-2 p-0">
                  {trackableWorkers.length > 0 && gig.location && (
                    <div className="mb-3">
                      <WorkerTrackingMap
                        workers={trackableWorkers.map((w) => ({
                          workerId: w.workerId,
                          workerName: w.workerName,
                          location: w.workerLocation!,
                          photoUrl: w.photoUrl,
                          // On the drop-off leg (working + a drop-off set),
                          // this worker is heading there, not back to the
                          // gig's own location — see trackableWorkers above.
                          destination: w.status === "working" && gig.dropoffLocation ? gig.dropoffLocation : gig.location!,
                        }))}
                      />
                    </div>
                  )}
                  {gig.workers.length === 0 ? (
                    <p className="text-sm text-muted">No worker assigned.</p>
                  ) : (
                    <div className="space-y-2">
                      {gig.workers.map((w) => {
                        const expanded = !collapsedWorkerIds.has(w.workerId);
                        return (
                          <div
                            key={`${w.workerId}-${statusGlowNonces.get(w.workerId) ?? "static"}`}
                            className={`rounded-lg border border-hairline px-3 py-2 ${
                              statusGlowNonces.has(w.workerId) ? "worker-status-glow" : ""
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleWorkerCollapsed(w.workerId)}
                              className="flex w-full items-center justify-between gap-2 text-left"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <Avatar size="sm">
                                  <AvatarImage src={w.photoUrl || undefined} alt={w.workerName} />
                                  <AvatarFallback className="text-xs">{initials(w.workerName)}</AvatarFallback>
                                </Avatar>
                                <div className="min-w-0">
                                  <span className="flex items-center gap-1 truncate text-sm text-ink">
                                    {w.workerName}
                                    {w.isVerified && (
                                      <BadgeCheck
                                        className="size-3.5 shrink-0 fill-(--worker-end) text-white"
                                        aria-label="Verified"
                                      >
                                        <title>Verified</title>
                                      </BadgeCheck>
                                    )}
                                  </span>
                                  <SkillBadges skills={w.skills} gig={gig} />
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {w.status === "working" && w.workStartedAt && (
                                  <WorkingTimer startedAt={w.workStartedAt} />
                                )}
                                {w.status === "completed" && (
                                  <Badge className="bg-(--success-tint) text-(--success-text)">
                                    <Banknote />
                                    Paid
                                  </Badge>
                                )}
                                <Badge variant="secondary" className={WORKER_STATUS_CLASSES[w.status] ?? ""}>
                                  {(() => {
                                    const StatusIcon = WORKER_STATUS_ICONS[w.status];
                                    return StatusIcon && <StatusIcon />;
                                  })()}
                                  {formatWorkerStatus(w.status, gig.dropoffLocation != null)}
                                </Badge>
                                <ChevronDown
                                  className={`size-4 shrink-0 text-muted transition-transform ${expanded ? "rotate-180" : ""}`}
                                />
                              </div>
                            </button>

                            {expanded && (
                              <>
                                {w.status === "navigating" && !w.workerLocation && (
                                  <div className="mt-2 border-t border-hairline pt-2">
                                    <p className="text-xs text-muted">Waiting for {w.workerName}&apos;s location…</p>
                                  </div>
                                )}
                                {(w.timeline?.length ?? 0) > 0 && (
                                  <div className="mt-2 space-y-1.5 border-t border-hairline pt-2 pl-1">
                                    {w.timeline.map((entry, i) => (
                                      <div key={i} className="flex items-center gap-2">
                                        <div className="size-1.5 shrink-0 rounded-full bg-worker" />
                                        <p className="text-xs text-ink">{entry.label}</p>
                                        <p className="text-xs text-muted">{formatSchedule(entry.at)}</p>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {gig.dropoffLocation && (w.pickupPhotoUrl || w.pickupPhotoStatus || w.dropoffPhotoUrl || w.dropoffPhotoStatus) && (
                                  <div className="mt-2 flex gap-4 border-t border-hairline pt-2">
                                    {(w.pickupPhotoUrl || w.pickupPhotoStatus) && (
                                      <div className="flex-1">
                                        <p className="text-xs text-muted">Pick-up photo</p>
                                        {w.pickupPhotoUrl ? (
                                          <GigPhotos urls={[w.pickupPhotoUrl]} size="sm" />
                                        ) : (
                                          <p className="text-xs text-muted italic">
                                            {w.pickupPhotoStatus === "failed" ? "Upload failed" : "Uploading…"}
                                          </p>
                                        )}
                                      </div>
                                    )}
                                    {(w.dropoffPhotoUrl || w.dropoffPhotoStatus) && (
                                      <div className="flex-1">
                                        <p className="text-xs text-muted">Drop-off photo</p>
                                        {w.dropoffPhotoUrl ? (
                                          <GigPhotos urls={[w.dropoffPhotoUrl]} size="sm" />
                                        ) : (
                                          <p className="text-xs text-muted italic">
                                            {w.dropoffPhotoStatus === "failed" ? "Upload failed" : "Uploading…"}
                                          </p>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}
                                {w.durationSeconds != null && (
                                  <div className="mt-2 grid grid-cols-2 gap-3 border-t border-hairline pt-2">
                                    <div>
                                      <p className="text-xs text-muted">Worked Hours</p>
                                      <p className="text-sm font-medium text-ink">{formatDuration(w.durationSeconds)}</p>
                                    </div>
                                    <div>
                                      <p className="text-xs text-muted">Final Payment</p>
                                      <p className="text-sm font-medium text-ink">
                                        {salary(gig.currencyCode, payableAmountForWorker(gig, w))}
                                      </p>
                                    </div>
                                  </div>
                                )}
                                {(w.status === "task_complete" || w.status === "payment") && gig.drops.length > 0 && (
                                  // Multi-stop Delivery Services gig — the worker is paid cash at
                                  // pick-up (functions/src/deliveryAutoComplete.ts auto-completes
                                  // once the final stop is delivered), so there's nothing left to
                                  // confirm here; no "Gig Complete"/payment-code step at all.
                                  <div className="mt-2 border-t border-hairline pt-2">
                                    <p className="text-xs text-muted">
                                      {w.workerName} is paid in cash at pick-up, so this gig completes automatically —
                                      no action needed.
                                    </p>
                                  </div>
                                )}
                                {w.status === "task_complete" && gig.drops.length === 0 && (
                                  <div className="mt-2 border-t border-hairline pt-2">
                                    {gig.deliveryPayer === "receiver" && (
                                      <p className="mb-2 text-xs text-muted">
                                        Item delivered. Check the drop-off photo, then confirm the delivery.{" "}
                                        {gig.receiverName?.trim() || "The receiver"} pays {w.workerName}{" "}
                                        {salary(gig.currencyCode, payableAmountForWorker(gig, w))} cash.
                                      </p>
                                    )}
                                    <Button
                                      size="sm"
                                      onClick={() => setReviewTarget(w)}
                                      className="bg-(--success-start) text-white hover:bg-(--success-end)"
                                    >
                                      Gig Complete
                                    </Button>
                                  </div>
                                )}
                                {w.status === "payment" && gig.drops.length === 0 && w.paymentCode && (
                                  <div className="mt-2 border-t border-hairline pt-2">
                                    <Button size="sm" variant="outline" onClick={() => setViewCodeTarget(w)}>
                                      Show Payment Code
                                    </Button>
                                  </div>
                                )}
                                {w.status === "payment" && gig.drops.length === 0 && !w.paymentCode && gig.deliveryPayer === "receiver" && (
                                  <div className="mt-2 border-t border-hairline pt-2">
                                    <p className="text-xs text-muted">
                                      Waiting for the cash — {w.workerName} is collecting{" "}
                                      {salary(gig.currencyCode, payableAmountForWorker(gig, w))} from{" "}
                                      {gig.receiverName?.trim() || "the receiver"} and will confirm when paid.
                                    </p>
                                  </div>
                                )}
                                {(w.status === "task_complete" || w.status === "payment" || w.status === "completed") && (
                                  <div className="mt-2">
                                    <ViewInvoiceButton
                                      onClick={() =>
                                        setViewInvoiceId(invoiceId(INVOICE_COLLECTIONS[gig.gigType], gig.id, w.workerId))
                                      }
                                    />
                                  </div>
                                )}
                                {w.status === "completed" && (
                                  <div className="mt-2 flex items-center justify-end gap-2 border-t border-hairline pt-2">
                                    <button
                                      type="button"
                                      disabled={favoritingId !== null}
                                      onClick={() => handleToggleFavorite(w)}
                                      className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-60 ${
                                        favoriteIds.has(w.workerId)
                                          ? "border-destructive/40 bg-destructive/10 text-destructive"
                                          : "border-hairline text-muted hover:bg-accent"
                                      }`}
                                    >
                                      <Heart
                                        className={`size-3.5 shrink-0 ${favoriteIds.has(w.workerId) ? "fill-destructive" : ""}`}
                                      />
                                      {favoriteIds.has(w.workerId) ? "In Favorites" : `Add to Favorites`}
                                    </button>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {gig.gigType === "open" && gig.applicants.length > 0 && (
                    <>
                      <Separator className="my-3" />
                      <SectionLabel icon={Users}>
                        Applicants ({gig.applicants.length})
                      </SectionLabel>
                      <div className="space-y-2">
                        {gig.applicants.map((a) => {
                          const canSelect = gig.filledSlotCount < gig.workerSlots;
                          return (
                            <div
                              key={a.workerId}
                              className="flex items-center gap-2 rounded-lg border border-hairline px-3 py-2"
                            >
                              <Avatar size="sm">
                                <AvatarImage src={a.photoUrl || undefined} alt={a.workerName} />
                                <AvatarFallback className="text-xs">{initials(a.workerName)}</AvatarFallback>
                              </Avatar>
                              <div className="min-w-0 flex-1">
                                <div>
                                  <span className="truncate text-sm text-ink">{a.workerName}</span>
                                  {a.isVerified && (
                                    <BadgeCheck
                                      className="ml-1 inline size-3.5 shrink-0 fill-(--worker-end) text-white"
                                      aria-label="Verified"
                                    >
                                      <title>Verified</title>
                                    </BadgeCheck>
                                  )}
                                </div>
                                <SkillBadges skills={a.skills} gig={gig} />
                              </div>
                              {canSelect ? (
                                <Button
                                  size="sm"
                                  disabled={selectingId !== null}
                                  onClick={() => setConfirmApplicant(a)}
                                  className="shrink-0 bg-(--success-start) text-white hover:bg-(--success-end)"
                                >
                                  {selectingId === a.workerId ? "Selecting…" : "Select"}
                                </Button>
                              ) : (
                                <Badge variant="secondary" className="shrink-0">
                                  Not selected
                                </Badge>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>

              <Card className="p-5">
                <CardHeader className="p-0">
                  <CardTitle className="text-sm">Payment &amp; Slots</CardTitle>
                  <CardDescription>Budget breakdown and slot utilization for this gig</CardDescription>
                </CardHeader>
                <CardContent className="mt-3 p-0">
                  <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                    <div>
                      <p className="text-xs text-muted">Rate / worker</p>
                      <p className="font-semibold text-ink">
                        {payLabel(gig.currencyCode, { payType: gig.payType, budget: gig.ratePerSlot, hourlyRate: gig.hourlyRate })}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-muted">{gig.payType === "hourly" ? "Estimated total" : "Total budget"}</p>
                      <p className="font-semibold text-ink">
                        {gig.payType === "hourly"
                          ? `${salary(gig.currencyCode, gig.budget)} (est.)`
                          : payLabel(gig.currencyCode, gig)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-muted">Slots filled</p>
                      <p className="font-semibold text-ink">
                        {gig.filledSlotCount} of {gig.workerSlots}
                      </p>
                      <p className="text-xs text-muted">
                        {Math.round((gig.filledSlotCount / gig.workerSlots) * 100)}%
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-muted">Completed</p>
                      <p className="font-semibold text-ink">{gig.slotsCompleted}</p>
                      <p className="text-xs text-muted">worker{gig.slotsCompleted === 1 ? "" : "s"}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="p-5">
                <CardHeader className="p-0">
                  <CardTitle className="text-sm">Gig Timeline</CardTitle>
                  <CardDescription>Every milestone recorded for this gig, newest first</CardDescription>
                </CardHeader>
                <CardContent className="mt-3 p-0">
                  {gig.timeline.length === 0 ? (
                    <p className="text-sm text-muted">No activity recorded yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {gig.timeline.map((entry, i) => (
                        <div key={i} className="flex items-start justify-between gap-2.5">
                          <div className="flex items-start gap-2.5">
                            <div
                              className={`mt-1.5 size-2 shrink-0 rounded-full ${TIMELINE_DOT_CLASSES[entry.label] ?? "bg-worker"}`}
                            />
                            <div>
                              <p className="text-sm font-medium text-ink">{entry.label}</p>
                              <p className="text-xs text-muted">{formatSchedule(entry.at)}</p>
                            </div>
                          </div>
                          <Badge variant="secondary" className="shrink-0 bg-(--success-tint) text-(--success-text)">
                            Done
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="space-y-4 lg:col-span-2">
              <LocationRequestsCard collectionName={HOST_GIG_COLLECTIONS[gig.gigType]} gigId={gig.id} />
              <Card className="p-5">
                <CardHeader className="p-0">
                  <CardTitle className="text-sm">Gig Overview</CardTitle>
                </CardHeader>
                <CardContent className="mt-3 space-y-3 p-0">
                  <p className="text-sm text-ink">{gig.description || "No description provided."}</p>
                  {gig.images.length > 0 && <GigPhotos urls={gig.images} size="sm" />}
                  <Separator />
                  <div className="space-y-2 text-sm">
                    {gig.gigType === "quick" && (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted">Category</span>
                          <span className="font-medium text-ink">{gig.category || "—"}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted">Duration</span>
                          <span className="font-medium text-ink">{gig.duration || "—"}</span>
                        </div>
                      </>
                    )}
                    {gig.gigType === "open" && (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted">Required skill</span>
                          <span className="flex items-center gap-1.5 font-medium text-ink">
                            {gig.requiredSkills?.[0] && (
                              <SkillIcon skillName={gig.requiredSkills[0]} size={14} color="#1F4D80" className="text-(--worker-text)" />
                            )}
                            {gig.requiredSkills?.join(", ") || "—"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted">Experience level</span>
                          <span className="font-medium text-ink">{capitalize(gig.experienceLevel) || "—"}</span>
                        </div>
                      </>
                    )}
                    {gig.gigType === "offered" && (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted">Required skill</span>
                          <span className="flex items-center gap-1.5 font-medium text-ink">
                            {gig.skillRequired && (
                              <SkillIcon skillName={gig.skillRequired} size={14} color="#4A34A6" className="text-(--offered-text)" />
                            )}
                            {gig.skillRequired || "—"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted">Experience level</span>
                          <span className="font-medium text-ink">{capitalize(gig.experienceLevel) || "—"}</span>
                        </div>
                      </>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted">Posted by</span>
                      <span className="font-medium text-ink">{gig.hostName || "—"}</span>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="p-5">
                <CardHeader className="p-0">
                  <CardTitle className="text-sm">Schedule &amp; Location</CardTitle>
                </CardHeader>
                <CardContent className="mt-3 space-y-3 p-0">
                  <div className="flex items-start gap-2.5">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted">
                      <Calendar className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-muted">Scheduled</p>
                      <p className="text-sm text-ink">{formatGigSchedule(gig.scheduledDate)}</p>
                    </div>
                  </div>
                  {gig.workDurationHours !== undefined && (
                    <>
                      <Separator />
                      <div className="flex items-start gap-2.5">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted">
                          <Hourglass className="size-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs text-muted">Work Duration</p>
                          <p className="text-sm text-ink">
                            {formatWorkDuration(gig.workDurationHours)}{" "}
                            <span className="text-xs text-muted">estimate only, not a commitment</span>
                          </p>
                        </div>
                      </div>
                    </>
                  )}
                  <Separator />
                  <div className="flex items-start gap-2.5">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted">
                      <MapPin className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-muted">{gig.dropoffLocation ? "Pick-up" : "Address"}</p>
                      <p className="text-sm text-ink">{gig.address || "—"}</p>
                    </div>
                  </div>
                  {gig.dropoffLocation && (
                    <>
                      <Separator />
                      <div className="flex items-start gap-2.5">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--success-start)/10 text-(--success-text)">
                          <Flag className="size-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs text-muted">
                            Drop-off{gig.routeDistanceKm != null && ` · ${gig.routeDistanceKm.toFixed(1)} km`}
                          </p>
                          <p className="text-sm text-ink">{gig.dropoffAddress || "—"}</p>
                        </div>
                      </div>
                    </>
                  )}
                  {gig.deliveryPayer === "receiver" && (
                    <>
                      <Separator />
                      <div className="flex items-start gap-2.5">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted">
                          <Phone className="size-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs text-muted">Receiver pays on delivery</p>
                          <p className="text-sm text-ink">
                            {gig.receiverName || "—"}
                            {gig.receiverPhone && <span className="text-muted"> · {gig.receiverPhone}</span>}
                          </p>
                        </div>
                      </div>
                    </>
                  )}
                  {gig.location && <GigLocationMap location={gig.location} dropoff={gig.dropoffLocation} />}
                </CardContent>
              </Card>

              {gig.cancellation && (
                <Card className="border-(--danger-tint) bg-(--danger-tint)/40 p-5">
                  <CardHeader className="p-0">
                    <CardTitle className="text-sm text-(--danger-text)">Cancellation</CardTitle>
                    <CardDescription className="text-(--danger-text)/80">
                      Why this gig was cancelled or has a pending cancellation request
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="mt-3 space-y-3 p-0">
                    <div className="grid grid-cols-2 gap-3 text-sm">
                      <div>
                        <p className="text-xs text-muted">
                          {gig.cancellation.cancelledAt ? "Cancelled" : "Cancellation requested"}
                        </p>
                        <p className="text-ink">
                          {formatSchedule(gig.cancellation.cancelledAt ?? gig.cancellation.cancellationRequestedAt)}
                        </p>
                      </div>
                      {gig.cancellation.cancelledByAdmin && (
                        <div>
                          <p className="text-xs text-muted">Cancelled by</p>
                          <p className="text-ink">{gig.cancellation.cancelledByAdminName || "Admin"}</p>
                        </div>
                      )}
                      {gig.cancellation.ticketId && (
                        <div>
                          <p className="text-xs text-muted">Ticket ID</p>
                          <p className="text-ink">{gig.cancellation.ticketId}</p>
                        </div>
                      )}
                    </div>

                    {gig.cancellation.reasons.length > 0 && (
                      <>
                        <Separator />
                        <div className="space-y-2">
                          {gig.cancellation.reasons.map((r, i) => (
                            <div key={i} className="rounded-lg border border-hairline bg-card px-3 py-2 text-sm">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-ink capitalize">
                                  Requested by {r.requestedBy || "unknown"}
                                </span>
                                {r.approved !== null && (
                                  <Badge
                                    variant="secondary"
                                    className={
                                      r.approved
                                        ? "bg-(--success-tint) text-(--success-text)"
                                        : "bg-(--danger-tint) text-(--danger-text)"
                                    }
                                  >
                                    {r.approved ? "Approved" : "Denied"}
                                  </Badge>
                                )}
                              </div>
                              {r.reason && <p className="mt-1 text-muted">{r.reason}</p>}
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </CardContent>
                </Card>
              )}
            </div>
          </div>

          <AlertDialog
            open={confirmApplicant !== null}
            onOpenChange={(open) => {
              if (!open && selectingId === null) setConfirmApplicant(null);
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Select {confirmApplicant?.workerName}?</AlertDialogTitle>
                <AlertDialogDescription>
                  They&apos;ll be assigned this gig and notified to get started.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={selectingId !== null}>Cancel</AlertDialogCancel>
                <Button
                  disabled={selectingId !== null}
                  onClick={confirmSelectApplicant}
                  className="bg-(--success-start) text-white hover:bg-(--success-end)"
                >
                  {selectingId !== null ? "Selecting…" : "Select"}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog
            open={confirmCloseSpots}
            onOpenChange={(open) => {
              if (!open && !closingSpots) setConfirmCloseSpots(false);
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Close remaining spots?</AlertDialogTitle>
                <AlertDialogDescription>
                  {gig && (
                    <>
                      You&apos;ll continue with the {gig.filledSlotCount} worker
                      {gig.filledSlotCount === 1 ? "" : "s"} already on this gig. The other{" "}
                      {gig.workerSlots - gig.filledSlotCount} open spot
                      {gig.workerSlots - gig.filledSlotCount === 1 ? "" : "s"} will stop accepting applicants.
                    </>
                  )}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={closingSpots}>Cancel</AlertDialogCancel>
                <Button
                  disabled={closingSpots}
                  onClick={handleCloseRemainingSpots}
                  className="bg-(--success-start) text-white hover:bg-(--success-end)"
                >
                  {closingSpots ? "Closing…" : "Close remaining spots"}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog
            open={confirmMarkComplete}
            onOpenChange={(open) => {
              if (!open && !markingComplete) setConfirmMarkComplete(false);
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Mark this gig complete?</AlertDialogTitle>
                <AlertDialogDescription>
                  {gig && (
                    <>
                      The remaining {gig.workerSlots - gig.filledSlotCount} spot
                      {gig.workerSlots - gig.filledSlotCount === 1 ? "" : "s"} will stop accepting applicants for
                      good. This can&apos;t be undone.
                    </>
                  )}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={markingComplete}>Cancel</AlertDialogCancel>
                <Button
                  disabled={markingComplete}
                  onClick={handleMarkComplete}
                  className="bg-(--success-start) text-white hover:bg-(--success-end)"
                >
                  {markingComplete ? "Marking…" : "Mark Complete"}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog
            open={confirmDeleteGig}
            onOpenChange={(open) => {
              if (!open && !deletingGig) setConfirmDeleteGig(false);
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete Gig?</AlertDialogTitle>
                <AlertDialogDescription>This will permanently remove the gig. This can&apos;t be undone.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={deletingGig}>Keep</AlertDialogCancel>
                <Button disabled={deletingGig} onClick={handleDeleteGig} variant="destructive">
                  {deletingGig ? "Deleting…" : "Delete"}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog
            open={keepLookingOpen}
            onOpenChange={(open) => {
              if (!open && !settingKeepLooking) setKeepLookingOpen(false);
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Keep looking for a replacement</AlertDialogTitle>
                <AlertDialogDescription>
                  The original schedule may already be in the past — pick a new date and time before this gig starts
                  accepting applicants again.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <div className="flex gap-3">
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor="keep-looking-date">Date</Label>
                  <Input
                    id="keep-looking-date"
                    type="date"
                    value={keepLookingDate}
                    onChange={(e) => setKeepLookingDate(e.target.value)}
                  />
                </div>
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor="keep-looking-time">Time</Label>
                  <Input
                    id="keep-looking-time"
                    type="time"
                    value={keepLookingTime}
                    onChange={(e) => setKeepLookingTime(e.target.value)}
                  />
                </div>
              </div>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={settingKeepLooking}>Cancel</AlertDialogCancel>
                <Button
                  disabled={settingKeepLooking || !keepLookingDate}
                  onClick={handleKeepLooking}
                  className="bg-(--success-start) text-white hover:bg-(--success-end)"
                >
                  {settingKeepLooking ? "Saving…" : "Keep Looking"}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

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
            gig={gig}
            worker={paymentTarget}
            defaultAmount={invoiceAmount}
            startAtRating={rateOnly}
            onOpenChange={(open) => {
              if (!open) {
                setPaymentTarget(null);
                setRateOnly(false);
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

          <SaveTemplateDialog
            gig={savingTemplateFor}
            onOpenChange={(open) => {
              if (!open) setSavingTemplateFor(null);
            }}
          />

          <CancelGigDialog
            gig={cancellingGig}
            onOpenChange={(open) => {
              if (!open) setCancellingGig(null);
            }}
            onCancelled={() => setCancellingGig(null)}
          />

          <ViewPaymentCodeDialog
            workerName={viewCodeTarget?.workerName ?? null}
            paymentCode={viewCodeTarget?.paymentCode ?? null}
            onOpenChange={(open) => {
              if (!open) setViewCodeTarget(null);
            }}
          />
        </>
      )}
    </JoshDiv>
  );
}
