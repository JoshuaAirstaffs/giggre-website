'use client'

import { useDisplayPay } from "@/hooks/use-display-pay";
import { useUnverifiedLimitGuard } from "@/components/UnverifiedLimit";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarBadge, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cn, currencySymbol, formatDate, maskEmail } from "@/lib/utils";
import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import {
    BadgeCheck,
    Ban,
    Bookmark,
    Briefcase,
    Building2,
    Calendar,
    CalendarDays,
    Check,
    ChevronDown,
    ChevronUp,
    FileText,
    ImageIcon,
    Flag,
    Hourglass,
    Loader2,
    Mail,
    MapIcon,
    Search,
    Send,
    Star,
    Tag,
    User,
    Users,
    Wallet,
    X,
} from "lucide-react";
import { toast } from "sonner";
import { Separator } from "@/components/ui/separator";
import { useAppSelector } from "@/store/hooks";
import { GigPhotos } from "@/app/app/host/my-gigs/post/components/GigPhotosInput";
import { useDistanceUnits } from "@/hooks/use-distance-units";
import { useViewedGigs } from "@/hooks/use-viewed-gigs";
import SkillIcon from "@/components/SkillIcon";
import { GIG_TYPE_BADGE_CLASSES } from "@/lib/earnings";
import { capitalize, formatGigSchedule, formatPostedAge, formatScheduleShort, formatWorkDuration, initialsOf, gigAreaOrHidden, approximateCoords } from "@/lib/gig-format";
import { REPORT_REASONS, submitReport } from "@/lib/reports";
import {
    acceptOfferedGig,
    applyToOpenGig,
    blockUser,
    countryCodeFromCoordinates,
    declineOfferedGig,
    fetchHostByUid,
    fetchGigFilters,
    fetchHostQuickInfo,
    fetchSkillNames,
    gigMatchesPayRange,
    isPhGig,
    gigMatchesPayType,
    gigMatchesScheduleDate,
    gigMatchesSearch,
    saveGigFilters,
    searchWords,
    haversineKm,
    subscribeBlockedUserIds,
    subscribeOfferedGigs,
    subscribeOpenGigs,
    subscribeSavedGigEntries,
    toggleSavedGig,
    withdrawApplication,
    workerHasActiveGig,
    workerHasPendingCancellation,
    type Gig,
    type HostLookupResult,
    type HostQuickInfo,
    type PayTypeFilter,
} from "@/lib/browse-gigs";

// Mirrors giggre_app's gigs-near-you feed — see src/lib/browse-gigs.ts for the
// Firestore query/filter/action logic this page is built on.

type SkillFilter = "all" | "mySkills" | "specific";
const FAR_GIG_THRESHOLD_KM = 50;
// Distance slider stops, in the shown unit (km, or mi in the US); the last
// stop (null) is "Any" — also the steps the skills-default radius snaps to.
const RADIUS_OPTIONS: (number | null)[] = [1, 2, 5, 10, 15, 25, 50, 75, 100, null];
const NEAREST_FALLBACK_COUNT = 10;

// Slider position for a radius in km: the closest stop (a saved value from
// the old chip set, or a region/unit switch, may sit between stops).
function radiusStopIndex(radiusKm: number | null, toKm: (shown: number) => number): number {
  if (radiusKm == null) return RADIUS_OPTIONS.length - 1;
  let best = 0;
  let bestDiff = Infinity;
  RADIUS_OPTIONS.forEach((r, i) => {
    if (r === null) return;
    const diff = Math.abs(toKm(r) - radiusKm);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  });
  return best;
}

// Pay-range slider stops, in the worker's own currency; the last stop means
// "no maximum". PHP steps are peso-scaled, everything else (USD) dollar-scaled.
function payStops(currency: string): number[] {
  return currency === "PHP"
    ? [0, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000]
    : [0, 10, 15, 20, 25, 30, 40, 50, 75, 100, 200, 500];
}

function payStopIndex(amount: number | null, stops: number[], isMax: boolean): number {
  if (amount == null) return isMax ? stops.length - 1 : 0;
  let best = 0;
  stops.forEach((s, i) => {
    if (Math.abs(s - amount) < Math.abs(stops[best] - amount)) best = i;
  });
  return best;
}
// PAUSED (2026-11-09), same as the app: filters aren't saved to or loaded
// from users/{uid}.gigFilters for now, so every visit starts on the dynamic
// defaults. Existing saved data is left in place; set true to resume.
const PERSIST_GIG_FILTERS = false;

// A saved schedule-date filter that's already in the past would hide every
// gig forever — gig_map_section.dart silently drops it back to "Any date"
// on load for the same reason.
function todayLocalDateString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

// Either "report this host" (from the host profile drawer) or "report this
// gig posting" (from the gig detail panel) — same reason list/dialog for
// both, just different Firestore contentType/id, mirroring ReportService's
// single shared sheet in the mobile app.
interface ReportTarget {
    contentType: "user" | "gig";
    contentId: string;
    contentSnapshot: string;
    reportedUserId: string;
    reportedUserName: string;
    reportedUserEmail?: string;
    gigId?: string;
}

function timeAgo(date: Date | null) {
    if (!date) return null;
    const seconds = Math.max(0, (Date.now() - date.getTime()) / 1000);
    if (seconds < 60) return "Just now";
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
}

function matchesSkill(a: string, b: string) {
    return a.toLowerCase().trim() === b.toLowerCase().trim();
}

// Mirrors the gig detail sheet's host avatar in gig_map_section.dart: the
// real photo when there is one, otherwise a generic person icon (the app
// itself falls back to a single initial letter here, not an icon, but
// Icons.person is its own established fallback for a missing profile photo
// elsewhere in the app — used here instead since initials-only was the
// thing being replaced).
function AvatarHost({ hostname, photoUrl }: { hostname?: string; photoUrl?: string | null }) {
    return (<Avatar className="h-20 w-20 rounded-2xl after:rounded-2xl">
        {photoUrl && <AvatarImage src={photoUrl} alt={hostname} className="rounded-2xl" />}
        <AvatarFallback className="rounded-2xl bg-worker-tint text-(--worker-text)">
            <User className="size-8" />
        </AvatarFallback>
    </Avatar>)
}

// List order, same options as the app (gig_map_section.dart _GigSort).
type GigSort = "newest" | "nearest" | "offers" | "payHigh" | "payLow" | "startingSoon" | "fewestApplicants" | "oldest";
const GIG_SORT_LABELS: Record<GigSort, string> = {
    newest: "Newest",
    nearest: "Nearest",
    offers: "Offers for you",
    payHigh: "Pay: highest",
    payLow: "Pay: lowest",
    startingSoon: "Starting soonest",
    fewestApplicants: "Fewest applicants",
    oldest: "Oldest",
};

// Ties, and gigs missing the sorted value (they go last), fall back to newest.
function sortGigs(gigs: Gig[], sort: GigSort, me: { lat: number; lng: number } | null, currency: string, convert?: (amount: number, from: string | undefined) => number | null): Gig[] {
    const newest = (a: Gig, b: Gig) => {
        if (!a.createdAt && !b.createdAt) return 0;
        if (!a.createdAt) return 1;
        if (!b.createdAt) return -1;
        return b.createdAt.getTime() - a.createdAt.getTime();
    };
    const nullsLast = (x: number | null, y: number | null, desc = false) => {
        if (x == null && y == null) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        return desc ? y - x : x - y;
    };
    const pay = (g: Gig) => {
        const raw = g.payType === "hourly" && g.hourlyRate != null ? g.hourlyRate : g.budget;
        return g.currencyCode === currency ? raw : (convert?.(raw, g.currencyCode) ?? null);
    };
    const soon = Date.now() - 60 * 60 * 1000;
    const start = (g: Gig) => (g.scheduledDate && g.scheduledDate.getTime() >= soon ? g.scheduledDate.getTime() : null);
    const km = new Map<string, number | null>();
    const dist = (g: Gig) => {
        if (!km.has(g.id)) km.set(g.id, me && g.location ? haversineKm(me, g.location) : null);
        return km.get(g.id) ?? null;
    };
    const cmp = (a: Gig, b: Gig): number => {
        switch (sort) {
            case "newest": return newest(a, b);
            case "oldest": return -newest(a, b);
            case "nearest": return nullsLast(dist(a), dist(b));
            case "offers": return (a.gigType === "offered" ? 0 : 1) - (b.gigType === "offered" ? 0 : 1);
            case "payHigh": return nullsLast(pay(a), pay(b), true);
            case "payLow": return nullsLast(pay(a), pay(b));
            case "startingSoon": return nullsLast(start(a), start(b));
            case "fewestApplicants":
                return nullsLast(a.gigType === "open" ? a.applicantCount : null, b.gigType === "open" ? b.applicantCount : null);
        }
    };
    return [...gigs].sort((a, b) => cmp(a, b) || newest(a, b));
}

function GigSortSelect({ value, onChange, hasLocation }: { value: GigSort; onChange: (s: GigSort) => void; hasLocation: boolean }) {
    return (
        <Select value={value} onValueChange={(v) => onChange((v ?? "newest") as GigSort)}>
            <SelectTrigger size="sm">
                <SelectValue>{GIG_SORT_LABELS[value]}</SelectValue>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} align="end" className="min-w-44">
                {(Object.keys(GIG_SORT_LABELS) as GigSort[]).map((s) => (
                    <SelectItem key={s} value={s} disabled={s === "nearest" && !hasLocation} label={GIG_SORT_LABELS[s]}>
                        {s === "nearest" && !hasLocation ? "Nearest (turn on location)" : GIG_SORT_LABELS[s]}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}

// Mirrors the gig list card's left-side "skill icon tile" in
// gig_map_section.dart (_GigListCard) — the gig's first required skill's
// GSIN icon (or a generic handshake icon, same as SkillIcon's own fallback),
// tinted with the gig type's own accent color instead of a host photo. The
// app shows no host avatar at all in this list — only the detail view does
// (see AvatarHost above), which is unaffected by this.
function GigSkillTile({ gigType, requiredSkills, images = [] }: { gigType: Gig["gigType"]; requiredSkills: string[]; images?: string[] }) {
    const isOpen = gigType === "open";
    const [photoFailed, setPhotoFailed] = useState(false);
    // The gig's first photo replaces the skill icon when it has one.
    if (images.length > 0 && !photoFailed) {
        return (
            // eslint-disable-next-line @next/next/no-img-element
            <img
                src={images[0]}
                alt=""
                loading="lazy"
                onError={() => setPhotoFailed(true)}
                className="h-20 w-20 shrink-0 rounded-2xl object-cover bg-muted"
            />
        );
    }
    // The lucide fallback icon tints correctly via `className` (it's inline
    // SVG honoring currentColor and so follows dark mode); the admin's own
    // Iconify-hosted icon is a remote image instead, tinted server-side via
    // Iconify's `color` query param, which needs a literal color value — a
    // light-mode-only tradeoff versus the CSS custom properties used
    // everywhere else on this page.
    return (
        <div
            className={cn(
                "flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl",
                isOpen ? "bg-worker-tint" : "bg-(--offered-tint)"
            )}
        >
            <SkillIcon
                skillName={requiredSkills[0]}
                size={40}
                color={isOpen ? "#1F4D80" : "#4A34A6"}
                className={isOpen ? "text-(--worker-text)" : "text-(--offered-text)"}
            />
        </div>
    );
}

function Skills({ skills }: { skills: string[] | [] }) {
    if (skills.length === 0) return null;
    return (
        <div className="flex flex-wrap gap-1.5">
            {skills.map((skill) => (
                <Badge key={skill} variant="secondary" className="gap-1">
                    <SkillIcon skillName={skill} size={12} color="#1F4D80" className="text-(--worker-text)" />
                    {skill}
                </Badge>
            ))}
        </div>
    )
}

function SectionLabel({ icon: Icon, children }: { icon: ComponentType<{ className?: string }>; children: ReactNode }) {
    return (
        <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted uppercase">
            <Icon className="size-3.5" />
            {children}
        </div>
    )
}

const Browse = () => {
    const uid = useAppSelector((root) => root.user.authUser?.uid);
    const profile = useAppSelector((root) => root.user.profile);
    const workerName = profile?.name || "Worker";
    const workerSkills = useMemo(() => Object.keys(profile?.skillsXP ?? {}), [profile?.skillsXP]);
    const isVerified = profile?.isVerified === "verified";

    const [openGigs, setOpenGigs] = useState<Gig[]>([]);
    const [offeredGigs, setOfferedGigs] = useState<Gig[]>([]);
    const [openLoaded, setOpenLoaded] = useState(false);
    const [offeredLoaded, setOfferedLoaded] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const loading = !(openLoaded && offeredLoaded);

    const [searchTerm, setSearchTerm] = useState("");
    const [selectedId, setSelectedId] = useState<string | null>(null);
    // Read/unread like the app's gig list. Only an actual click marks a gig
    // viewed — the detail pane auto-selecting the first result doesn't.
    const { viewed: viewedGigIds, markViewed } = useViewedGigs(uid);
    const [pendingActionId, setPendingActionId] = useState<string | null>(null);
    // Unverified earning limit (same check as the app before apply / accept).
    const { guard: limitGuard, dialog: limitDialog } = useUnverifiedLimitGuard();

    const [skillFilter, setSkillFilter] = useState<SkillFilter>("all");
    const [specificSkill, setSpecificSkill] = useState<string | null>(null);
    const [allSkillNames, setAllSkillNames] = useState<string[]>([]);
    // Distance filter in the shown unit (miles for US, km otherwise — see
    // useDistanceUnits); compared in km. null until the dynamic-defaults
    // effect below sets it (or the worker picks one).
    const units = useDistanceUnits();
    const [radius, setRadius] = useState<number | null>(null);
    const radiusKm = radius == null ? null : units.toKm(radius);
    const [myLocation, setMyLocation] = useState<{ lat: number; lng: number } | null>(null);
    // yyyy-MM-dd, or null for "Any date"
    const [scheduleDate, setScheduleDate] = useState<string | null>(null);
    const [payTypeFilter, setPayTypeFilter] = useState<PayTypeFilter>("all");
    // Pay range, on the gig's shown rate (hourly rate for hourly gigs, else
    // the budget), in the worker's own currency — null bound = no limit on
    // that side. A gig in a different currency is hidden once a range is
    // set, same as the app (never converted).
    const [payMin, setPayMin] = useState<number | null>(null);
    const [payMax, setPayMax] = useState<number | null>(null);
    const payCurrency = profile?.currencyCode === "PHP" ? "PHP" : "USD";
    // Gig pay shown (and compared) in the worker's currency; see lib/display-currency.ts.
    const { payLabel: showPay, convert: toMyCurrency } = useDisplayPay();
    // Only gigs in the worker's own region: Philippines → PH gigs, US and
    // everywhere else → non-PH gigs (lib/browse-gigs.ts isPhGig). Gigs offered
    // to this worker directly always show.
    const regionOpenGigs = useMemo(() => openGigs.filter((g) => isPhGig(g) === (payCurrency === "PHP")), [openGigs, payCurrency]);
    // "desc" (newest post on top) is the default — not part of changeFilters/
    // Reset, since it's a display order rather than a filter that narrows
    // results.
    const [sortOrder, setSortOrder] = useState<GigSort>("newest");
    // Collapsed by default — the full grouped panel is tall, so once a
    // worker has their filters set the way they want, hide it and just
    // show what's active as a one-line summary instead.
    const [filtersOpen, setFiltersOpen] = useState(false);

    const [viewingHostId, setViewingHostId] = useState<string | null>(null);
    const [hostProfile, setHostProfile] = useState<HostLookupResult | null>(null);
    const [hostProfileLoading, setHostProfileLoading] = useState(false);
    // Keyed by hostId so repeatedly selecting gigs from the same host (common
    // when one host posts several) doesn't refetch — separate from
    // hostProfile above since that's only populated once the full profile
    // drawer is opened, but the gig details panel needs this immediately
    // (verification badge + avatar photo).
    const [hostInfoById, setHostInfoById] = useState<Map<string, HostQuickInfo>>(new Map());
    const [blockedHostIds, setBlockedHostIds] = useState<Set<string>>(new Set());
    const [blocking, setBlocking] = useState(false);

    const [savedGigIds, setSavedGigIds] = useState<Set<string>>(new Set());

    const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
    const [reportReason, setReportReason] = useState<string | null>(null);
    const [reportDetails, setReportDetails] = useState("");
    const [reportSubmitting, setReportSubmitting] = useState(false);
    const [reportSubmitted, setReportSubmitted] = useState(false);

    // Filters are saved on the account (users/{uid}.gigFilters), shared
    // with the app. Only a change the worker makes is saved, so untouched
    // defaults keep following their skills: none yet → every gig at any
    // distance; with skills → "My skills" within the smallest distance that
    // reaches the nearest gig needing one of their skills, or No limit when
    // there's none (same as the app).
    const [filtersLoaded, setFiltersLoaded] = useState(!PERSIST_GIG_FILTERS);
    const [usingDefaultFilters, setUsingDefaultFilters] = useState(true);
    const lastSavedFilters = useRef<string | null>(null);
    const hasSkills = workerSkills.length > 0;

    // Smallest radius option (in the shown unit) that reaches the nearest
    // gig needing one of the worker's skills; null = No limit.
    const nearestSkillGigRadius = useMemo(() => {
        if (!myLocation || !hasSkills) return null;
        let nearestKm: number | null = null;
        for (const g of [...regionOpenGigs, ...offeredGigs]) {
            if (blockedHostIds.has(g.hostId) || !g.location) continue;
            if (!g.requiredSkills.some((s) => workerSkills.some((ws) => matchesSkill(ws, s)))) continue;
            const km = haversineKm(myLocation, g.location);
            if (nearestKm === null || km < nearestKm) nearestKm = km;
        }
        if (nearestKm === null) return null;
        const shown = units.fromKm(nearestKm);
        return RADIUS_OPTIONS.find((r) => r !== null && shown <= r) ?? null;
    }, [myLocation, hasSkills, regionOpenGigs, offeredGigs, blockedHostIds, workerSkills, units]);

    useEffect(() => {
        if (!usingDefaultFilters) return;
        // Defaults track the profile's skills, the live gigs and location.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setSkillFilter(hasSkills ? "mySkills" : "all");
        setSpecificSkill(null);
        setRadius(nearestSkillGigRadius);
    }, [hasSkills, nearestSkillGigRadius, usingDefaultFilters]);

    // Wraps every filter control: the worker's own choice replaces the defaults
    // (and is what's saved, when PERSIST_GIG_FILTERS is on).
    function changeFilters(update: () => void) {
        setUsingDefaultFilters(false);
        update();
    }

    useEffect(() => {
        if (!uid) return;
        if (!PERSIST_GIG_FILTERS) return;
        let cancelled = false;
        fetchGigFilters(uid)
            .then((saved) => {
                if (cancelled) return;
                if (saved && saved.skill) {
                    setUsingDefaultFilters(false);
                    const skill = saved.skill === "all" || saved.skill === "mySkills" || saved.skill === "specific" ? saved.skill : "all";
                    const specific = typeof saved.specificSkill === "string" ? saved.specificSkill : null;
                    const nextSkill = skill === "specific" && !specific ? "all" : skill;
                    setSkillFilter(nextSkill);
                    setSpecificSkill(specific);
                    const nextRadiusKm = saved.radiusSet ? (typeof saved.radiusKm === "number" ? saved.radiusKm : null) : null;
                    const nextRadius = nextRadiusKm == null ? null : units.fromKm(nextRadiusKm);
                    setRadius(nextRadius);
                    const nextSchedule =
                        typeof saved.scheduleDate === "string" && saved.scheduleDate >= todayLocalDateString() ? saved.scheduleDate : null;
                    setScheduleDate(nextSchedule);
                    const nextPayType = saved.payType === "hourly" || saved.payType === "flat" ? saved.payType : "all";
                    setPayTypeFilter(nextPayType);
                    lastSavedFilters.current = JSON.stringify([nextSkill, specific, nextRadiusKm, nextSchedule, nextPayType]);
                }
                setFiltersLoaded(true);
            })
            .catch((err) => {
                console.error("Failed to load saved filters:", err);
                if (!cancelled) setFiltersLoaded(true);
            });
        return () => { cancelled = true; };
        // Runs once per uid — not re-run when `units` resolves later, same as
        // every other load-once-on-mount effect in this file.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [uid]);

    useEffect(() => {
        if (!PERSIST_GIG_FILTERS || !uid || !filtersLoaded || usingDefaultFilters) return;
        const key = JSON.stringify([skillFilter, specificSkill, radiusKm, scheduleDate, payTypeFilter]);
        if (key === lastSavedFilters.current) return;
        lastSavedFilters.current = key;
        saveGigFilters(uid, { skill: skillFilter, specificSkill, radiusKm, radiusSet: true, scheduleDate, payType: payTypeFilter })
            .catch((err) => console.error("Failed to save filters:", err));
    }, [uid, filtersLoaded, usingDefaultFilters, skillFilter, specificSkill, radiusKm, scheduleDate, payTypeFilter]);

    useEffect(() => {
        if (!uid) return;
        const unsubOpen = subscribeOpenGigs(
            uid,
            (gigs) => { setOpenGigs(gigs); setOpenLoaded(true); },
            (err) => { console.error("Failed to load open gigs:", err); setError("Couldn't load gigs. Please try again."); setOpenLoaded(true); }
        );
        const unsubOffered = subscribeOfferedGigs(
            uid,
            (gigs) => { setOfferedGigs(gigs); setOfferedLoaded(true); },
            (err) => { console.error("Failed to load offered gigs:", err); setOfferedLoaded(true); }
        );
        return () => { unsubOpen(); unsubOffered(); };
    }, [uid]);

    // Mirrors the mobile feed's blocked-host filter — a live subscription so a
    // block made from this drawer hides that host's gigs immediately.
    useEffect(() => {
        if (!uid) return;
        return subscribeBlockedUserIds(uid, (ids) => setBlockedHostIds(new Set(ids)));
    }, [uid]);

    useEffect(() => {
        if (!uid) return;
        return subscribeSavedGigEntries(
            uid,
            (entries) => setSavedGigIds(new Set(entries.map((e) => e.id))),
            (err) => console.error("Failed to load saved gigs:", err)
        );
    }, [uid]);

    useEffect(() => {
        // Firestore's `skills` collection requires an authenticated read
        // (isAuth() in the rules) — without this gate, the request can fire
        // before the client's auth token is attached yet, right after a
        // fresh page load, and fail with "Missing or insufficient permissions."
        if (!uid) return;
        fetchSkillNames().then(setAllSkillNames).catch(() => {});
    }, [uid]);

    useEffect(() => {
        if (!viewingHostId) return;
        let cancelled = false;
        (async () => {
            setHostProfileLoading(true);
            setHostProfile(null);
            try {
                const result = await fetchHostByUid(viewingHostId);
                if (!cancelled) setHostProfile(result);
            } catch (err) {
                console.error("Failed to load host profile:", err);
            } finally {
                if (!cancelled) setHostProfileLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [viewingHostId]);

    // Cached location first (from the user doc), then refine with a fresh
    // browser fix — mirrors the app's "quick fix, then high-accuracy fix" flow.
    useEffect(() => {
        // Syncing from the Redux-mirrored Firestore profile, not local state.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (profile?.location) setMyLocation({ lat: profile.location.latitude, lng: profile.location.longitude });
    }, [profile?.location]);

    useEffect(() => {
        if (typeof navigator === "undefined" || !("geolocation" in navigator)) return;
        navigator.geolocation.getCurrentPosition(
            (pos) => setMyLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
            () => {},
            { enableHighAccuracy: true, timeout: 15_000 }
        );
    }, []);

    const allGigs = useMemo(
        () => [...regionOpenGigs, ...offeredGigs].filter((g) => !blockedHostIds.has(g.hostId)),
        [regionOpenGigs, offeredGigs, blockedHostIds]
    );

    const mySkillsMatched = useMemo(
        () =>
            allGigs.filter(
                (g) => g.requiredSkills.length === 0 || g.customSkill || g.requiredSkills.some((s) => workerSkills.some((ws) => matchesSkill(ws, s)))
            ),
        [allGigs, workerSkills]
    );

    // Mirrors gig_map_section.dart's _filteredGigs: if "Matches My Skills"
    // would hide every gig, it falls back to showing all of them (with a
    // note) rather than an empty list.
    const noSkillMatches = skillFilter === "mySkills" && mySkillsMatched.length === 0 && allGigs.length > 0;

    const skillFiltered = useMemo(() => {
        if (skillFilter === "all") return allGigs;
        if (skillFilter === "specific") {
            if (!specificSkill) return allGigs;
            return allGigs.filter((g) => g.requiredSkills.some((s) => matchesSkill(s, specificSkill)));
        }
        return noSkillMatches ? allGigs : mySkillsMatched;
    }, [allGigs, skillFilter, specificSkill, mySkillsMatched, noSkillMatches]);

    const scheduleFiltered = useMemo(
        () => skillFiltered.filter((g) => gigMatchesScheduleDate(g, scheduleDate)),
        [skillFiltered, scheduleDate]
    );

    const payTypeFiltered = useMemo(
        () => scheduleFiltered.filter((g) => gigMatchesPayType(g, payTypeFilter)),
        [scheduleFiltered, payTypeFilter]
    );

    const payRangeFiltered = useMemo(
        () => payTypeFiltered.filter((g) => gigMatchesPayRange(g, payMin, payMax, payCurrency, toMyCurrency)),
        [payTypeFiltered, payMin, payMax, payCurrency, toMyCurrency]
    );

    // Mirrors gig_map_section.dart's _filteredGigs: distance is applied last
    // so that when nothing is inside the worker's radius, it can fall back
    // to the nearest NEAREST_FALLBACK_COUNT gigs that match every other
    // filter, instead of showing an empty list.
    const { radiusFiltered, nearestFallbackKm } = useMemo(() => {
        if (radiusKm == null || !myLocation) return { radiusFiltered: payRangeFiltered, nearestFallbackKm: null as number | null };
        const inside = payRangeFiltered.filter((g) => g.location && haversineKm(myLocation, g.location) <= radiusKm);
        if (inside.length > 0 || payRangeFiltered.length === 0) {
            return { radiusFiltered: inside, nearestFallbackKm: null as number | null };
        }
        const byDistance = payRangeFiltered
            .filter((g): g is typeof g & { location: NonNullable<typeof g.location> } => !!g.location)
            .map((g) => ({ gig: g, km: haversineKm(myLocation, g.location) }))
            .sort((a, b) => a.km - b.km);
        const nearest = byDistance.slice(0, NEAREST_FALLBACK_COUNT);
        return { radiusFiltered: nearest.map((n) => n.gig), nearestFallbackKm: nearest[0]?.km ?? null };
    }, [payRangeFiltered, radiusKm, myLocation]);

    // A typed search looks past the radius, so searching another city or
    // ZIP finds its gigs (same as the app) — schedule/pay type/pay range still apply.
    const queryWords = useMemo(() => searchWords(searchTerm), [searchTerm]);
    const searching = queryWords.length > 0;
    const searchIgnoresRadius = searching && radiusKm != null && myLocation != null;
    const filteredGigs = useMemo(() => {
        const base = queryWords.length === 0 ? radiusFiltered : payRangeFiltered.filter((gig) => gigMatchesSearch(gig, queryWords));
        return sortGigs(base, sortOrder, myLocation, payCurrency, toMyCurrency);
    }, [radiusFiltered, payRangeFiltered, queryWords, sortOrder, myLocation, payCurrency, toMyCurrency]);

    useEffect(() => {
        // Defaults the detail pane to the first result whenever filters/search
        // change the list out from under the current selection.
        if ((!selectedId || !filteredGigs.some((g) => g.id === selectedId)) && filteredGigs.length > 0) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setSelectedId(filteredGigs[0].id);
        }
    }, [filteredGigs, selectedId]);

    const selectedGig = filteredGigs.find((gig) => gig.id === selectedId) ?? null;

    // Mirrors gig_map_section.dart's general "others" fallback: below the
    // filtered list (any filter combo — skill, distance, schedule, pay type/
    // range), show every other gig that didn't match, same sort order,
    // instead of dead-ending once the matches run out. Suppressed while
    // actively text-searching, same as the app (a search result is exactly
    // what was asked for).
    const othersGigs = useMemo(() => {
        if (searching) return [];
        const shownIds = new Set(filteredGigs.map((g) => g.id));
        const rest = allGigs.filter((g) => !shownIds.has(g.id));
        return sortGigs(rest, sortOrder, myLocation, payCurrency, toMyCurrency);
    }, [searching, filteredGigs, allGigs, sortOrder, myLocation, payCurrency, toMyCurrency]);

    useEffect(() => {
        const hostId = selectedGig?.hostId;
        if (!hostId || hostInfoById.has(hostId)) return;
        let cancelled = false;
        fetchHostQuickInfo(hostId)
            .then((info) => {
                if (cancelled) return;
                setHostInfoById((prev) => new Map(prev).set(hostId, info));
            })
            .catch((err) => console.error("Failed to load host info:", err));
        return () => { cancelled = true; };
    }, [selectedGig?.hostId, hostInfoById]);

    function hasApplied(gig: Gig) {
        return !!uid && gig.applicants.some((a) => a.workerId === uid);
    }

    function missingSkills(gig: Gig) {
        // A skill typed under "Other" isn't in anyone's profile — anyone can apply.
        if (gig.gigType !== "open" || gig.requiredSkills.length === 0 || gig.customSkill) return [];
        return gig.requiredSkills.filter((s) => !workerSkills.some((ws) => matchesSkill(ws, s)));
    }

    // Shared guards before an apply/accept write — mirrors _applyToOpenGig /
    // _acceptOfferedGig's checks in the app (verification, in-progress gig,
    // pending cancellation, cross-country, far-distance confirmation).
    async function passPreflightChecks(gig: Gig): Promise<boolean> {
        if (!isVerified) {
            toast.error("Your account needs to be verified before you can continue. Please request verification from the admin.");
            return false;
        }
        if (!uid) return false;
        if (await workerHasPendingCancellation(uid)) {
            toast.warning("Your cancellation request hasn't been approved by the admin yet.");
            return false;
        }
        if (await workerHasActiveGig(uid)) {
            toast.warning("You need to finish your current gig before taking another one.");
            return false;
        }
        if (gig.location && myLocation) {
            const [myCountry, gigCountry] = await Promise.all([
                countryCodeFromCoordinates(myLocation.lat, myLocation.lng),
                countryCodeFromCoordinates(gig.location.lat, gig.location.lng),
            ]);
            if (myCountry && gigCountry && myCountry !== gigCountry) {
                toast.error("This gig is based in a different country than yours, so you can't take it from here.");
                return false;
            }
            const distKm = haversineKm(myLocation, gig.location);
            if (distKm >= FAR_GIG_THRESHOLD_KM) {
                const proceed = window.confirm(
                    `This gig is about ${units.formatKm(distKm)} from your current location. Make sure you're able to travel there before you take it. Continue?`
                );
                if (!proceed) return false;
            }
        }
        return true;
    }

    async function handleApply(gig: Gig) {
        if (!uid) return;
        setPendingActionId(gig.id);
        try {
            if (!(await passPreflightChecks(gig))) return;
            if (!(await limitGuard({ amount: gig.budget, currencyCode: gig.currencyCode ?? "USD", action: "apply" }))) return;
            const result = await applyToOpenGig(gig.id, uid, workerName);
            if (result.ok) toast.success("Application submitted! Waiting for host selection.");
            else toast.warning(result.reason);
        } catch (err) {
            console.error("Failed to apply to gig:", err);
            toast.error("Couldn't submit your application. Please try again.");
        } finally {
            setPendingActionId(null);
        }
    }

    async function handlePass(gig: Gig) {
        if (!uid) return;
        if (!window.confirm("Pass? You can take it again later if this gig is still open.")) return;
        setPendingActionId(gig.id);
        try {
            const result = await withdrawApplication(gig.id, uid);
            if (result.ok) toast.success("Application withdrawn.");
            else toast.warning(result.reason);
        } catch (err) {
            console.error("Failed to withdraw application:", err);
            toast.error("Couldn't withdraw your application. Please try again.");
        } finally {
            setPendingActionId(null);
        }
    }

    async function handleAccept(gig: Gig) {
        setPendingActionId(gig.id);
        try {
            if (!(await passPreflightChecks(gig))) return;
            if (!(await limitGuard({ amount: gig.budget, currencyCode: gig.currencyCode ?? "USD", action: "accept" }))) return;
            const result = await acceptOfferedGig(gig);
            if (result.ok) toast.success("Gig accepted!");
            else toast.warning(result.reason);
        } catch (err) {
            console.error("Failed to accept offered gig:", err);
            toast.error("Couldn't accept this gig. Please try again.");
        } finally {
            setPendingActionId(null);
        }
    }

    async function handleDecline(gig: Gig) {
        if (!window.confirm("Decline this offer?")) return;
        setPendingActionId(gig.id);
        try {
            const result = await declineOfferedGig(gig);
            if (result.ok) toast("Offer declined.");
            else toast.warning(result.reason);
        } catch (err) {
            console.error("Failed to decline offered gig:", err);
            toast.error("Couldn't decline this offer. Please try again.");
        } finally {
            setPendingActionId(null);
        }
    }

    async function handleBlock() {
        if (!uid || !hostProfile || blocking) return;
        setBlocking(true);
        try {
            await blockUser(uid, hostProfile.uid);
            toast.success(`${hostProfile.name} has been blocked`);
            setViewingHostId(null);
        } catch (err) {
            console.error("Failed to block host:", err);
            toast.error("Couldn't block this user. Please try again.");
        } finally {
            setBlocking(false);
        }
    }

    async function handleToggleSaved(gig: Gig) {
        if (!uid) return;
        const isSaved = savedGigIds.has(gig.id);
        try {
            await toggleSavedGig(uid, gig.id, gig.gigType, isSaved);
            toast.success(isSaved ? "Bookmark removed." : "Gig saved.");
        } catch (err) {
            console.error("Failed to update saved gig:", err);
            toast.error(isSaved ? "Couldn't remove this bookmark." : "Couldn't save this gig.");
        }
    }

    function closeReportDialog(open: boolean) {
        if (!open) {
            setReportTarget(null);
            setReportReason(null);
            setReportDetails("");
            setReportSubmitted(false);
        }
    }

    async function handleSubmitReport() {
        if (!uid || !reportTarget || !reportReason || reportSubmitting) return;
        setReportSubmitting(true);
        try {
            await submitReport({
                contentType: reportTarget.contentType,
                contentId: reportTarget.contentId,
                contentSnapshot: reportTarget.contentSnapshot,
                surface: "gig_detail",
                gigId: reportTarget.gigId,
                reporterId: uid,
                reportedUserId: reportTarget.reportedUserId,
                reportedUserName: reportTarget.reportedUserName,
                reportedUserEmail: reportTarget.reportedUserEmail,
                reason: reportReason,
                details: reportDetails.trim(),
            });
            setReportSubmitted(true);
        } catch (err) {
            console.error("Failed to submit report:", err);
            toast.error("Couldn't submit this report. Please try again.");
        } finally {
            setReportSubmitting(false);
        }
    }

    // Derived once per render for the Pay Range slider's label/stops — cheap
    // (fixed 12-entry arrays), no memo needed.
    const payRangeStops = payStops(payCurrency);
    const payRangeLast = payRangeStops.length - 1;
    const payRangeLo = payStopIndex(payMin, payRangeStops, false);
    const payRangeHi = payStopIndex(payMax, payRangeStops, true);
    const money = (v: number) => `${currencySymbol(payCurrency)}${v}`;
    const payRangeLabel =
        payRangeLo === 0 && payRangeHi === payRangeLast
            ? "Any pay"
            : payRangeHi === payRangeLast
              ? `${money(payRangeStops[payRangeLo])} and up`
              : payRangeLo === 0
                ? `Up to ${money(payRangeStops[payRangeHi])}`
                : `${money(payRangeStops[payRangeLo])} – ${money(payRangeStops[payRangeHi])}`;

    // What shows in the collapsed summary — only the filters that differ
    // from their default, so "no filters set" reads as empty, not a wall
    // of "All"/"Any" chips.
    const hasActiveFilters =
        skillFilter !== "all" || radius !== null || scheduleDate !== null || payTypeFilter !== "all" || payMin != null || payMax != null;
    const activeFilterLabels: string[] = [
        skillFilter === "all" ? "All Gigs" : skillFilter === "mySkills" ? "Matches My Skills" : specificSkill ?? "Specific Skill",
        radius === null ? "Any distance" : `Within ${radius} ${units.unit}`,
        scheduleDate ? formatScheduleShort(new Date(`${scheduleDate}T00:00:00`)) : "Any schedule",
        payTypeFilter === "all" ? "All pay types" : payTypeFilter === "hourly" ? "Hourly" : "Day",
        payRangeLabel,
        `Sort: ${GIG_SORT_LABELS[sortOrder]}`,
    ];

    // Shared between the main filtered list and the "other gigs" fallback
    // below it — same card markup either way.
    function renderGigCard(gig: Gig) {
        return (
            <div
                key={gig.id}
                onClick={() => {
                    setSelectedId(gig.id);
                    markViewed(gig.id);
                }}
                className={cn(
                    "flex gap-4 rounded-lg border p-5 transition-all cursor-pointer",
                    gig.id === selectedId
                        ? "border-worker bg-worker-tint shadow-sm"
                        : viewedGigIds.has(gig.id)
                          // Viewed: flat, no outline (transparent keeps the size).
                          ? "border-transparent bg-sidebar hover:bg-mist"
                          // Unseen: outlined and raised. border-ink/20 follows the
                          // theme, so it stays visible in dark mode too.
                          : "border-ink/20 bg-sidebar shadow-md hover:shadow-lg"
                )}
            >
                <GigSkillTile gigType={gig.gigType} requiredSkills={gig.requiredSkills} images={gig.images} />
                <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                        <div
                            className={cn(
                                "line-clamp-1 font-display text-lg text-ink",
                                viewedGigIds.has(gig.id) ? "font-medium" : "font-bold"
                            )}
                        >
                            {gig.title}
                            {!viewedGigIds.has(gig.id) && <span className="sr-only"> (not viewed)</span>}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                            <span className="font-semibold text-ink">{showPay(gig.currencyCode, gig)}</span>
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={savedGigIds.has(gig.id) ? "Remove bookmark" : "Save gig"}
                                className="text-muted hover:text-worker"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleToggleSaved(gig);
                                }}
                            >
                                <Bookmark className={cn("size-4", savedGigIds.has(gig.id) && "fill-worker text-worker")} />
                            </Button>
                        </div>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-sm text-muted">
                        <MapIcon className="size-3.5 shrink-0" />
                        <span className="truncate">{gig.address}</span>
                        <span className="shrink-0">· {formatScheduleShort(gig.scheduledDate)}</span>
                        {myLocation && gig.location && (
                            <span className="shrink-0">· {units.format(haversineKm(myLocation, gig.location) * 1000)}</span>
                        )}
                    </div>
                    <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                        <Badge variant="secondary" className={GIG_TYPE_BADGE_CLASSES[gig.gigType]}>
                            {capitalize(gig.gigType)}
                        </Badge>
                        {formatPostedAge(gig.createdAt)} • {capitalize(gig.experienceLevel)}
                        <span className="flex items-center gap-1 font-medium text-(--success-text)">
                            • <Users className="size-3" />
                            {Math.max(0, gig.workerSlots - gig.filledSlotCount)}/{gig.workerSlots} slot{gig.workerSlots === 1 ? "" : "s"}
                        </span>
                        {gig.gigType === "open" && hasApplied(gig) && (
                            <span className="font-medium text-(--success-text)">• Applied</span>
                        )}
                    </p>
                    {gig.requiredSkills.length > 0 && (
                        <div className="mt-3">
                            <Skills skills={gig.requiredSkills} />
                        </div>
                    )}
                </div>
            </div>
        );
    }

    return (
        <>
        {limitDialog}
        <div className="flex h-[calc(100dvh-var(--header-height))] flex-col overflow-hidden p-4">
            <div className="grid min-h-0 flex-1 grid-cols-5 gap-4">
                <div className="col-span-3 flex min-h-0 flex-col">
                    <div className="flex gap-2">
                        <div className="relative flex-1">
                            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
                            <Input
                                placeholder="Search gigs, city, province or ZIP"
                                className="pl-9"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                        </div>
                        <Button className="bg-worker text-white hover:bg-(--worker-end)">Search</Button>
                    </div>

                    {/* Grouped the same way as the app's filter sheet (Gigs →
                        Where & when → Pay → Order & display) — Reset sits
                        above the groups, mirroring its own header-level
                        placement there rather than being just another control.
                        Collapsed by default: the full panel is tall, so when
                        it's hidden the active filters show as a text summary
                        instead. */}
                    <div className="mt-3 flex items-center justify-between gap-2">
                        <button
                            type="button"
                            onClick={() => setFiltersOpen((v) => !v)}
                            className="flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-ink"
                        >
                            {filtersOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                            Filters
                        </button>
                        {!filtersOpen && (
                            <p className="flex-1 truncate text-xs text-muted">
                                {activeFilterLabels.join(" • ")}
                            </p>
                        )}
                        {hasActiveFilters && (
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="text-muted"
                                onClick={() =>
                                    changeFilters(() => {
                                        setSkillFilter("all");
                                        setSpecificSkill(null);
                                        setRadius(null);
                                        setScheduleDate(null);
                                        setPayTypeFilter("all");
                                        setPayMin(null);
                                        setPayMax(null);
                                    })
                                }
                            >
                                Reset
                            </Button>
                        )}
                    </div>

                    {filtersOpen && (
                    <>
                    <div className="mt-2 space-y-1.5">
                        <p className="text-xs font-bold text-ink">Gigs</p>
                        <div className="flex flex-wrap items-start gap-3">
                            <div className="flex flex-col gap-1">
                                <Label className="text-xs text-muted">Skills</Label>
                                <Select value={skillFilter} onValueChange={(v) => changeFilters(() => setSkillFilter((v ?? "mySkills") as SkillFilter))}>
                                    <SelectTrigger size="sm">
                                        <SelectValue>
                                            {skillFilter === "all" ? "All Gigs" : skillFilter === "mySkills" ? "Matches My Skills" : specificSkill ?? "Specific Skill"}
                                        </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="all">All Gigs</SelectItem>
                                        <SelectItem value="mySkills">Matches My Skills</SelectItem>
                                        <SelectItem value="specific">Specific Skill</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                            {skillFilter === "specific" && (
                                <div className="flex flex-col gap-1">
                                    <Label className="text-xs text-muted">Which skill</Label>
                                    <Select value={specificSkill ?? undefined} onValueChange={(v) => changeFilters(() => setSpecificSkill(v))}>
                                        <SelectTrigger size="sm">
                                            <SelectValue>{specificSkill ?? "Choose a skill"}</SelectValue>
                                        </SelectTrigger>
                                        <SelectContent>
                                            {allSkillNames.map((name) => (
                                                <SelectItem key={name} value={name}>{name}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            )}
                        </div>
                    </div>

                    <Separator className="my-3" />

                    <div className="space-y-1.5">
                        <p className="text-xs font-bold text-ink">Where &amp; when</p>
                        <div className="flex flex-wrap items-start gap-12">
                            <div className="flex w-56 flex-col gap-1">
                                <div className="flex items-center justify-between">
                                    <Label className="text-xs text-muted">Distance</Label>
                                    <span className="text-xs font-semibold text-(--quick-text)">
                                        {radius === null ? "Any distance" : `Within ${radius} ${units.unit}`}
                                    </span>
                                </div>
                                <Slider
                                    value={radiusStopIndex(radiusKm, units.toKm)}
                                    min={0}
                                    max={RADIUS_OPTIONS.length - 1}
                                    step={1}
                                    onValueChange={(v) => {
                                        const i = Array.isArray(v) ? v[0] : v;
                                        changeFilters(() => setRadius(RADIUS_OPTIONS[i]));
                                    }}
                                />
                                <div className="flex justify-between text-[11px] text-muted">
                                    <span>{RADIUS_OPTIONS[0]} {units.unit}</span>
                                    <span>Any</span>
                                </div>
                            </div>
                            <div className="flex flex-col gap-1">
                                <Label className="text-xs text-muted">Schedule</Label>
                                <div className="flex items-center gap-1">
                                    <button
                                        type="button"
                                        onClick={() => changeFilters(() => setScheduleDate(null))}
                                        className={cn(
                                            "flex h-8 shrink-0 items-center rounded-lg border px-2.5 text-sm",
                                            scheduleDate === null
                                                ? "border-worker bg-worker-tint font-medium text-(--worker-text)"
                                                : "border-input text-muted-foreground hover:bg-accent"
                                        )}
                                    >
                                        Any
                                    </button>
                                    <Input
                                        type="date"
                                        className="h-8 w-[9.5rem] text-sm"
                                        value={scheduleDate ?? ""}
                                        min={todayLocalDateString()}
                                        onChange={(e) => changeFilters(() => setScheduleDate(e.target.value || null))}
                                    />
                                    {scheduleDate && (
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon-sm"
                                            aria-label="Clear schedule filter"
                                            onClick={() => changeFilters(() => setScheduleDate(null))}
                                        >
                                            <X className="size-3.5" />
                                        </Button>
                                    )}
                                </div>
                            </div>
                        </div>
                        {radiusKm != null && myLocation != null && (
                            <p className="text-xs text-muted">If nothing is within this distance, the nearest gigs are shown instead.</p>
                        )}
                        {radiusKm != null && myLocation == null && (
                            <p className="text-xs text-muted">Your location isn&apos;t available yet — distance filter will apply once located.</p>
                        )}
                    </div>

                    <Separator className="my-3" />

                    <div className="space-y-1.5">
                        <p className="text-xs font-bold text-ink">Pay</p>
                        <div className="flex flex-wrap items-start gap-12">
                            <div className="flex flex-col gap-1">
                                <Label className="text-xs text-muted">Pay Type</Label>
                                <Select value={payTypeFilter} onValueChange={(v) => changeFilters(() => setPayTypeFilter((v ?? "all") as PayTypeFilter))}>
                                    <SelectTrigger size="sm">
                                        <SelectValue>
                                            {payTypeFilter === "all" ? "All" : payTypeFilter === "hourly" ? "Hourly" : "Day"}
                                        </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="all">All</SelectItem>
                                        <SelectItem value="hourly">Hourly</SelectItem>
                                        <SelectItem value="flat">Day</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="flex w-56 flex-col gap-1">
                                <div className="flex items-center justify-between">
                                    <Label className="text-xs text-muted">Pay range</Label>
                                    <span className="text-xs font-semibold text-(--quick-text)">{payRangeLabel}</span>
                                </div>
                                <Slider
                                    value={[payRangeLo, payRangeHi]}
                                    min={0}
                                    max={payRangeLast}
                                    step={1}
                                    onValueChange={(v) => {
                                        const [a, b] = Array.isArray(v) ? v : [v, v];
                                        changeFilters(() => {
                                            setPayMin(a === 0 ? null : payRangeStops[a]);
                                            setPayMax(b === payRangeLast ? null : payRangeStops[b]);
                                        });
                                    }}
                                />
                                <div className="flex justify-between text-[11px] text-muted">
                                    <span>{money(payRangeStops[0])}</span>
                                    <span>{money(payRangeStops[payRangeLast])}+</span>
                                </div>
                            </div>
                        </div>
                        {(payMin != null || payMax != null) && (
                            <p className="text-[11px] text-muted">
                                Compares the hourly rate for hourly gigs and the day rate for day gigs.
                            </p>
                        )}
                    </div>

                    <Separator className="my-3" />

                    <div className="space-y-1.5">
                        <p className="text-xs font-bold text-ink">Order &amp; display</p>
                        <div className="flex flex-wrap items-start gap-3">
                            <div className="flex flex-col gap-1">
                                <Label className="text-xs text-muted">Sort</Label>
                                <GigSortSelect value={sortOrder} onChange={setSortOrder} hasLocation={!!myLocation} />
                            </div>
                        </div>
                    </div>
                    </>
                    )}

                    <div className="mt-2 flex items-center justify-between gap-3">
                        <p className="text-sm text-muted">
                            {loading ? "Loading gigs…" : `${filteredGigs.length} gig${filteredGigs.length === 1 ? "" : "s"}`}
                            {!loading && searchIgnoresRadius && " · search shows matches at any distance"}
                        </p>
                        <div className="flex items-center gap-1.5">
                            <span className="text-xs text-muted">Sort</span>
                            <GigSortSelect value={sortOrder} onChange={setSortOrder} hasLocation={!!myLocation} />
                        </div>
                    </div>

                    {!loading && noSkillMatches && (
                        <p className="mt-2 rounded-lg border border-(--quick-start)/60 bg-sidebar px-3 py-2 text-xs text-muted">
                            No gigs for your skills yet. Add more in your{" "}
                            <a href="/app/worker/toolchest" className="font-medium text-worker underline underline-offset-2">
                                Toolchest
                            </a>
                            .
                        </p>
                    )}
                    {!loading && !searching && nearestFallbackKm != null && radius != null && (
                        <p className="mt-2 rounded-lg border border-(--quick-start)/60 bg-sidebar px-3 py-2 text-xs text-muted">
                            No gigs within {radius} {units.unit}. Showing the nearest — {units.format(nearestFallbackKm * 1000)} away.
                        </p>
                    )}

                    <div className="mt-4 min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
                        {loading && (
                            <>
                                <Skeleton className="h-32 w-full rounded-lg" />
                                <Skeleton className="h-32 w-full rounded-lg" />
                                <Skeleton className="h-32 w-full rounded-lg" />
                            </>
                        )}

                        {!loading && error && (
                            <p className="rounded-lg border border-hairline bg-sidebar p-6 text-sm text-destructive">{error}</p>
                        )}

                        {!loading && !error && filteredGigs.length === 0 && othersGigs.length === 0 && (
                            <p className="rounded-lg border border-dashed border-hairline p-6 text-sm text-muted">{searching ? `No gigs match “${searchTerm.trim()}”.` : "No gigs match your filters."}</p>
                        )}

                        {!loading && !error && filteredGigs.map((gig) => renderGigCard(gig))}

                        {!loading && !error && othersGigs.length > 0 && (
                            <div className="flex items-center gap-3 py-1">
                                <Separator className="flex-1" />
                                <span className="shrink-0 text-xs font-medium text-muted">
                                    {filteredGigs.length === 0 ? "No matches" : "End of results"} · showing other gigs
                                </span>
                                <Separator className="flex-1" />
                            </div>
                        )}

                        {!loading && !error && othersGigs.map((gig) => renderGigCard(gig))}
                    </div>
                </div>
                <div className="col-span-2 col-start-4 min-h-0 h-full">
                    {selectedGig ? (
                        <div className="flex h-full min-h-0 flex-col overflow-y-auto rounded-lg border border-hairline bg-sidebar p-6 shadow-sm">
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex items-start gap-4">
                                    <AvatarHost hostname={selectedGig.hostName} photoUrl={hostInfoById.get(selectedGig.hostId)?.photoUrl} />
                                    <div className="min-w-0">
                                        <div className="font-display text-xl font-semibold text-ink">{selectedGig.title}</div>
                                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted">
                                            <button
                                                type="button"
                                                onClick={() => setViewingHostId(selectedGig.hostId)}
                                                className="inline-flex items-center gap-1 font-medium hover:cursor-pointer text-ink underline-offset-2 hover:underline"
                                            >
                                                {selectedGig.hostName}
                                                {hostInfoById.get(selectedGig.hostId)?.isVerified && (
                                                    <BadgeCheck className="size-3.5 shrink-0 fill-blue-500 text-white" />
                                                )}
                                            </button>
                                            <span aria-hidden>•</span>
                                            <span>
                                                {selectedGig.gigType === "open" && selectedGig.applicantCount > 0
                                                    ? `Posted ${timeAgo(selectedGig.createdAt)} · ${selectedGig.applicantCount} applicant${selectedGig.applicantCount === 1 ? "" : "s"} so far`
                                                    : `Posted ${timeAgo(selectedGig.createdAt)}`}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                    <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={savedGigIds.has(selectedGig.id) ? "Remove bookmark" : "Save gig"}
                                        className="text-muted hover:text-worker"
                                        onClick={() => handleToggleSaved(selectedGig)}
                                    >
                                        <Bookmark className={cn("size-4", savedGigIds.has(selectedGig.id) && "fill-worker text-worker")} />
                                    </Button>
                                    <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label="Report this gig"
                                        className="text-orange-500 hover:bg-orange-50 hover:text-orange-600"
                                        onClick={() =>
                                            setReportTarget({
                                                contentType: "gig",
                                                contentId: selectedGig.id,
                                                contentSnapshot: selectedGig.title,
                                                reportedUserId: selectedGig.hostId,
                                                reportedUserName: selectedGig.hostName,
                                                gigId: selectedGig.id,
                                            })
                                        }
                                    >
                                        <Flag className="size-4" />
                                    </Button>
                                </div>
                            </div>

                            <div className="mt-6 space-y-5">
                                <div>
                                    <SectionLabel icon={Briefcase}>Experience Level</SectionLabel>
                                    <p className="mt-1 text-sm text-ink">{capitalize(selectedGig.experienceLevel)}</p>
                                </div>

                                <Separator />

                                <div>
                                    <SectionLabel icon={Wallet}>Salary</SectionLabel>
                                    <p className="mt-1 text-sm font-medium text-ink">{showPay(selectedGig.currencyCode, selectedGig, { withOriginal: true })}</p>
                                </div>

                                <Separator />

                                <div>
                                    <SectionLabel icon={Calendar}>Schedule</SectionLabel>
                                    <p className="mt-1 text-sm text-ink">{formatGigSchedule(selectedGig.scheduledDate)}</p>
                                </div>

                                {selectedGig.workDurationHours !== undefined && (
                                    <>
                                        <Separator />
                                        <div>
                                            <SectionLabel icon={Hourglass}>Work Duration</SectionLabel>
                                            <p className="mt-1 text-sm text-ink">
                                                {formatWorkDuration(selectedGig.workDurationHours)}{" "}
                                                <span className="text-xs text-muted">estimate only, not a commitment</span>
                                            </p>
                                        </div>
                                    </>
                                )}

                                <Separator />

                                <div>
                                    <SectionLabel icon={Users}>Workers Needed</SectionLabel>
                                    <p className="mt-1 text-sm font-medium text-(--success-text)">
                                        {Math.max(0, selectedGig.workerSlots - selectedGig.filledSlotCount)} of {selectedGig.workerSlots} spots open
                                    </p>
                                    {selectedGig.workerSlots > 1 && (
                                        <p className="text-xs text-muted">Each worker is paid independently</p>
                                    )}
                                </div>

                                <Separator />

                                <div>
                                    {/* Not accepted yet: only the general area (city, province) and an approximate map. */}
                                    <SectionLabel icon={MapIcon}>{selectedGig.dropoffLocation ? "Pick-up area" : "Area"}</SectionLabel>
                                    <p className="mt-1 text-sm text-ink">{gigAreaOrHidden(selectedGig.address, selectedGig.place)}</p>
                                    <p className="text-xs text-muted">Exact address shown once you&apos;re accepted</p>
                                    {selectedGig.location && (
                                        <a
                                            href={`https://www.google.com/maps?q=${approximateCoords(selectedGig.location.lat, selectedGig.location.lng).lat},${approximateCoords(selectedGig.location.lat, selectedGig.location.lng).lng}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="mt-1 inline-block text-sm text-worker hover:underline"
                                        >
                                            See area on map
                                        </a>
                                    )}
                                </div>

                                {selectedGig.dropoffLocation && (
                                    <>
                                    <Separator />
                                    <div>
                                        <SectionLabel icon={Flag}>
                                            Drop-off area{selectedGig.routeDistanceKm != null && ` · ${selectedGig.routeDistanceKm.toFixed(1)} km`}
                                        </SectionLabel>
                                        <p className="mt-1 text-sm text-ink">{gigAreaOrHidden(selectedGig.dropoffAddress, selectedGig.dropoffPlace)}</p>
                                        <a
                                            href={`https://www.google.com/maps?q=${approximateCoords(selectedGig.dropoffLocation.lat, selectedGig.dropoffLocation.lng).lat},${approximateCoords(selectedGig.dropoffLocation.lat, selectedGig.dropoffLocation.lng).lng}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="mt-1 inline-block text-sm text-worker hover:underline"
                                        >
                                            See area on map
                                        </a>
                                    </div>
                                    </>
                                )}

                                {selectedGig.requiredSkills.length > 0 && (
                                    <>
                                        <Separator />
                                        <div>
                                            <SectionLabel icon={Tag}>Required Skill</SectionLabel>
                                            <div className="mt-2">
                                                <Skills skills={selectedGig.requiredSkills} />
                                            </div>
                                            {missingSkills(selectedGig).length > 0 && (
                                                <p className="mt-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                                                    Missing {missingSkills(selectedGig).length === 1 ? "skill" : "skills"}: {missingSkills(selectedGig).join(", ")}
                                                </p>
                                            )}
                                        </div>
                                    </>
                                )}

                                {selectedGig.images.length > 0 && (
                                    <>
                                        <Separator />
                                        <div className="space-y-2">
                                            <SectionLabel icon={ImageIcon}>Photos</SectionLabel>
                                            <GigPhotos urls={selectedGig.images} />
                                        </div>
                                    </>
                                )}

                                {selectedGig.description && (
                                    <>
                                        <Separator />
                                        <div>
                                            <SectionLabel icon={FileText}>Gig Description</SectionLabel>
                                            <p className="mt-1 text-sm leading-relaxed text-ink">{selectedGig.description}</p>
                                        </div>
                                    </>
                                )}
                            </div>

                            {selectedGig.gigType === "open" ? (
                                hasApplied(selectedGig) ? (
                                    <Button
                                        variant="outline"
                                        className="mt-6 w-full border-destructive/40 text-destructive hover:bg-destructive/10"
                                        disabled={pendingActionId === selectedGig.id}
                                        onClick={() => handlePass(selectedGig)}
                                    >
                                        Pass
                                    </Button>
                                ) : (
                                    <Button
                                        className="mt-6 w-full bg-worker text-white hover:bg-(--worker-end)"
                                        disabled={missingSkills(selectedGig).length > 0 || pendingActionId === selectedGig.id}
                                        onClick={() => handleApply(selectedGig)}
                                    >
                                        Take Gig
                                    </Button>
                                )
                            ) : (
                                <div className="mt-6 flex gap-2">
                                    <Button
                                        variant="outline"
                                        className="flex-1"
                                        disabled={pendingActionId === selectedGig.id}
                                        onClick={() => handleDecline(selectedGig)}
                                    >
                                        Decline
                                    </Button>
                                    <Button
                                        className="flex-1 bg-worker text-white hover:bg-(--worker-end)"
                                        disabled={pendingActionId === selectedGig.id}
                                        onClick={() => handleAccept(selectedGig)}
                                    >
                                        <Send className="size-4" />
                                        I&apos;m In
                                    </Button>
                                </div>
                            )}
                            {selectedGig.gigType === "open" && !hasApplied(selectedGig) && (
                                <p className="mt-2 text-center text-xs text-muted">You can pass anytime before you&apos;re selected</p>
                            )}
                        </div>
                    ) : (
                        <div className="flex h-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-hairline text-center text-sm text-muted">
                            <Briefcase className="size-6" />
                            Select a gig to see details
                        </div>
                    )}
                </div>
            </div>
        </div>

        <Sheet open={viewingHostId !== null} onOpenChange={(open) => !open && setViewingHostId(null)}>
            <SheetContent>
                <SheetHeader>
                    <SheetTitle>Host Profile</SheetTitle>
                    {hostProfile && <SheetDescription>{hostProfile.userId}</SheetDescription>}
                </SheetHeader>
                <div className="px-4 pb-4">
                    {hostProfileLoading ? (
                        <div className="space-y-3">
                            <Skeleton className="h-16 w-full" />
                            <Skeleton className="h-10 w-full" />
                        </div>
                    ) : hostProfile ? (
                        <>
                            <div className="flex items-center gap-3">
                                <Avatar className="size-16">
                                    <AvatarImage src={hostProfile.photoUrl || undefined} alt={hostProfile.name} />
                                    <AvatarFallback className="bg-worker-tint text-lg font-semibold text-(--worker-text)">
                                        {initialsOf(hostProfile.name)}
                                    </AvatarFallback>
                                    {hostProfile.isOnline && <AvatarBadge className="bg-(--success-start)" />}
                                </Avatar>
                                <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <p className="truncate text-base font-semibold text-ink">{hostProfile.name}</p>
                                        {hostProfile.isVerified && <BadgeCheck className="size-4 fill-blue-500 text-white" />}
                                    </div>
                                </div>
                            </div>

                            <Separator className="my-4" />

                            <div className="space-y-3 text-sm">
                                <div className="flex items-center justify-between">
                                    <span className="text-muted">Rating</span>
                                    {hostProfile.ratingCount > 0 ? (
                                        <span className="flex items-center gap-1 font-medium text-ink">
                                            <Star className="size-3.5 fill-amber-400 text-amber-400" />
                                            {hostProfile.ratingAsHost.toFixed(1)} ({hostProfile.ratingCount})
                                        </span>
                                    ) : (
                                        <span className="text-muted">No ratings yet</span>
                                    )}
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-muted">Posted gigs completed</span>
                                    <span className="flex items-center gap-1 font-medium text-ink">
                                        <Briefcase className="size-3.5" />
                                        {hostProfile.completedGigCount}
                                    </span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-muted">Member since</span>
                                    <span className="flex items-center gap-1 font-medium text-ink">
                                        <CalendarDays className="size-3.5" />
                                        {hostProfile.memberSince ? formatDate(hostProfile.memberSince) : "Unknown"}
                                    </span>
                                </div>
                                {hostProfile.company && (
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-muted">Company</span>
                                        <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-ink">
                                            <Building2 className="size-3.5 shrink-0" />
                                            <span className="truncate">{hostProfile.company}</span>
                                        </span>
                                    </div>
                                )}
                                {hostProfile.email && (
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-muted">Email</span>
                                        <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-ink">
                                            <Mail className="size-3.5 shrink-0" />
                                            <span className="truncate">{maskEmail(hostProfile.email)}</span>
                                        </span>
                                    </div>
                                )}
                            </div>

                            {hostProfile.bio && (
                                <>
                                    <Separator className="my-4" />
                                    <p className="mb-2 text-sm font-medium text-muted">About</p>
                                    <p className="text-sm whitespace-pre-line text-ink">{hostProfile.bio}</p>
                                </>
                            )}
                        </>
                    ) : (
                        <p className="text-sm text-destructive">Couldn&apos;t load this host&apos;s profile.</p>
                    )}
                </div>

                {hostProfile && hostProfile.uid !== uid && (
                    <SheetFooter className="flex-row justify-start gap-1 border-t border-hairline pt-3">
                        <Button
                            variant="ghost"
                            size="sm"
                            className="gap-1.5 text-orange-500 hover:bg-orange-50 hover:text-orange-600"
                            onClick={() =>
                                setReportTarget({
                                    contentType: "user",
                                    contentId: hostProfile.uid,
                                    contentSnapshot: hostProfile.bio,
                                    reportedUserId: hostProfile.uid,
                                    reportedUserName: hostProfile.name,
                                    reportedUserEmail: hostProfile.email,
                                })
                            }
                        >
                            <Flag className="size-4" />
                            Report
                        </Button>
                        <Button
                            variant="ghost"
                            size="sm"
                            disabled={blocking}
                            className="gap-1.5 text-red-500 hover:bg-red-50 hover:text-red-600"
                            onClick={handleBlock}
                        >
                            {blocking ? <Loader2 className="size-4 animate-spin" /> : <Ban className="size-4" />}
                            Block
                        </Button>
                    </SheetFooter>
                )}
            </SheetContent>
        </Sheet>

        <Dialog open={reportTarget !== null} onOpenChange={closeReportDialog}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>
                        {reportTarget?.contentType === "gig" ? `Report "${reportTarget.contentSnapshot}"` : `Report ${reportTarget?.reportedUserName}`}
                    </DialogTitle>
                    <DialogDescription>Tell us what&apos;s wrong. Reports are confidential.</DialogDescription>
                </DialogHeader>

                {reportSubmitted ? (
                    <p className="text-sm text-ink">Report received. Our team will review and resolve this within 24 hours.</p>
                ) : (
                    <>
                        <div className="space-y-1.5">
                            {REPORT_REASONS.map((reason) => (
                                <button
                                    key={reason}
                                    type="button"
                                    onClick={() => setReportReason(reason)}
                                    className={cn(
                                        "flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                                        reportReason === reason ? "border-worker bg-worker-tint text-ink" : "border-hairline hover:bg-mist"
                                    )}
                                >
                                    {reason}
                                    {reportReason === reason && <Check className="size-4 text-(--worker-text)" />}
                                </button>
                            ))}
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="report-details">Additional details (optional)</Label>
                            <Textarea
                                id="report-details"
                                value={reportDetails}
                                onChange={(e) => setReportDetails(e.target.value)}
                                rows={3}
                                placeholder="Add any extra context…"
                            />
                        </div>
                    </>
                )}

                <DialogFooter>
                    {reportSubmitted ? (
                        <Button onClick={() => closeReportDialog(false)}>Done</Button>
                    ) : (
                        <>
                            <Button variant="outline" onClick={() => closeReportDialog(false)} disabled={reportSubmitting}>
                                Cancel
                            </Button>
                            <Button
                                disabled={!reportReason || reportSubmitting}
                                onClick={handleSubmitReport}
                                className="bg-worker text-white hover:bg-(--worker-end)"
                            >
                                {reportSubmitting ? "Submitting…" : "Submit report"}
                            </Button>
                        </>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
        </>
    )
}

export default Browse
