"use client";

import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { History, Plus, Search, Truck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAppSelector } from "@/store/hooks";
import { capitalize, payLabel } from "@/lib/gig-format";
import { fetchHostGigs, isActiveGigStatus, isDeliveryGig, type HostGig } from "@/lib/host-gigs";
import { cn } from "@/lib/utils";
import DeliveryBookingsMap from "./DeliveryBookingsMap";
import DeliveryTrackingPanel from "./DeliveryTrackingPanel";

function formatStatus(status: string) {
  return capitalize(status.replace(/_/g, " "));
}

interface BookingRowProps {
  gig: HostGig;
  highlighted: boolean;
  index: number;
  // Both active and history rows open the same DeliveryTrackingPanel within
  // this dashboard instead of linking out to the old single-destination
  // gig-detail page, which has no idea what `drops`/`currentDropIndex` are
  // — see that panel's own comment. The panel already renders whatever's
  // appropriate for a finished booking (its static DeliveryStopsMap, the
  // Gig Complete/invoice/payment history, etc.), so history needs no
  // separate "old page" path anymore.
  onTrack: (gig: HostGig) => void;
}

// A dense, table-like row (status dot + title + right-aligned pay) instead
// of a boxed card per booking — same divide-y list treatment as an admin
// console's record list, not a stack of cards. Dot color matches
// DeliveryBookingsMap's marker colors (green=active, gray=history) so the
// list and the map read as one consistent status language. Fades/slides in
// with a slight per-row stagger, same pattern GsinOptionGrid uses for its
// category tiles, capped so a long list doesn't take forever to finish.
function BookingRow({ gig, highlighted, index, onTrack }: BookingRowProps) {
  const active = isActiveGigStatus(gig.status);
  const rowClassName = cn(
    "flex w-full items-center gap-2 px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent",
    highlighted && "bg-host-tint"
  );
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, delay: Math.min(index * 0.03, 0.3) }}>
      <button type="button" onClick={() => onTrack(gig)} className={rowClassName}>
        <span className={cn("size-1.5 shrink-0 rounded-full", active ? "bg-[#16a34a]" : "bg-[#9ca3af]")} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-medium text-ink">{gig.title}</span>
        <span className="shrink-0 text-xs text-muted tabular-nums">{formatStatus(gig.status)}</span>
        <span className="shrink-0 text-xs font-medium text-ink tabular-nums">{payLabel(gig.currencyCode, gig)}</span>
      </button>
    </motion.div>
  );
}

interface DeliveryDashboardProps {
  onCreateNew: () => void;
}

// The "My Deliveries" landing step shown right after a host picks the
// Delivery Services subcategory — mirrors the demodemo prototype's own entry
// screen for this category: a create button, active/history booking lists,
// and a map of every one of this host's delivery gigs. "Delivery gig" here
// means any gig (quick/open/offered) with a non-empty `drops` array — see
// isDeliveryGig in host-gigs.ts, since gigs don't carry a category id.
export default function DeliveryDashboard({ onCreateNew }: DeliveryDashboardProps) {
  const uid = useAppSelector((root) => root.user.authUser?.uid);
  const [gigs, setGigs] = useState<HostGig[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [historyDate, setHistoryDate] = useState("");
  const [trackedGig, setTrackedGig] = useState<HostGig | null>(null);

  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    fetchHostGigs(uid)
      .then((fetched) => {
        if (!cancelled) setGigs(fetched.filter(isDeliveryGig));
      })
      .catch((err) => {
        console.error("Failed to load delivery gigs:", err);
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [uid]);

  const active = useMemo(() => (gigs ?? []).filter((g) => isActiveGigStatus(g.status)), [gigs]);

  const history = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return (gigs ?? [])
      .filter((g) => !isActiveGigStatus(g.status))
      .filter((g) => !q || g.title.toLowerCase().includes(q))
      .filter((g) => !historyDate || g.createdAt?.toISOString().slice(0, 10) === historyDate);
  }, [gigs, historySearch, historyDate]);

  return (
    <div className="lg:flex lg:items-start lg:gap-4">
      <div className="space-y-3 lg:w-[23rem] lg:shrink-0">
        <p className="text-sm text-muted">
          Track your delivery bookings here. Start a new one, follow what&apos;s active, and review your history — every
          pickup is plotted on the map alongside this list.
        </p>

        <Button type="button" onClick={onCreateNew} className="w-full gap-1.5">
          <Plus className="size-4" aria-hidden="true" />
          Create new delivery gig
        </Button>

        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Truck className="size-4 text-muted-foreground" aria-hidden="true" />
                Active bookings
              </span>
              {gigs !== null && !loadError && <Badge variant="secondary">{active.length}</Badge>}
            </CardTitle>
            <CardDescription>Deliveries in progress or still waiting for a worker.</CardDescription>
          </CardHeader>
          <CardContent>
            {gigs === null ? (
              <div className="space-y-2">
                <Skeleton className="h-9 w-full rounded-md" />
                <Skeleton className="h-9 w-full rounded-md" />
              </div>
            ) : loadError ? (
              <p className="text-sm text-destructive">Couldn&apos;t load your bookings. Please try again.</p>
            ) : active.length === 0 ? (
              <p className="text-sm text-muted">No live bookings.</p>
            ) : (
              <div className="divide-y divide-input rounded-md border border-input">
                {active.map((gig, i) => (
                  <BookingRow key={gig.id} gig={gig} highlighted={gig.id === trackedGig?.id} index={i} onTrack={setTrackedGig} />
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <History className="size-4 text-muted-foreground" aria-hidden="true" />
                History
              </span>
              {gigs !== null && !loadError && <Badge variant="secondary">{history.length}</Badge>}
            </CardTitle>
            <CardDescription>Completed, cancelled, or declined deliveries.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search"
                  aria-label="Search delivery history by title"
                  className="pl-8"
                />
              </div>
              <Input
                type="date"
                value={historyDate}
                onChange={(e) => setHistoryDate(e.target.value)}
                aria-label="Filter delivery history by date"
                className="w-36"
              />
            </div>
            {gigs === null ? (
              <Skeleton className="h-9 w-full rounded-md" />
            ) : history.length === 0 ? (
              <p className="text-sm text-muted">Completed deliveries will appear here.</p>
            ) : (
              <div className="divide-y divide-input rounded-md border border-input">
                {history.map((gig, i) => (
                  <BookingRow key={gig.id} gig={gig} highlighted={gig.id === trackedGig?.id} index={i} onTrack={setTrackedGig} />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Wide map column — same shell as DeliveryGigForm's map card, so
          switching between this dashboard and the posting form doesn't
          visually jump around. Swaps to the live tracking panel for one
          booking once the host picks an active one, instead of navigating
          away to the old gig-detail page. */}
      <div className="mt-3 lg:sticky lg:top-6 lg:mt-0 lg:min-w-0 lg:flex-1">
        {trackedGig ? (
          // key={trackedGig.id} forces a remount when the host switches
          // straight from one tracked gig to another (without going back to
          // the list first) — otherwise this panel's internal dialog state
          // (paymentTarget, viewInvoiceId, …) would carry over from the
          // previous gig.
          <DeliveryTrackingPanel key={trackedGig.id} gig={trackedGig} onBack={() => setTrackedGig(null)} />
        ) : (
          <Card size="sm">
            <CardContent>
              <DeliveryBookingsMap gigs={gigs ?? []} onSelect={setTrackedGig} />
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
