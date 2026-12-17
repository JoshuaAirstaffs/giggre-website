"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAppSelector } from "@/store/hooks";
import {
  decideLocationRequest,
  subscribeHostPendingLocationRequests,
  type HostLocationRequest,
} from "@/lib/gig-location-privacy";

function requestKey(r: HostLocationRequest) {
  return `${r.gigCollection}/${r.gigId}/${r.workerId}`;
}

function RequestToastContent({
  request,
  busy,
  error,
}: {
  request: HostLocationRequest;
  busy: boolean;
  error: string | null;
}) {
  return (
    <div className="flex w-full items-start gap-3">
      <MapPin className="mt-0.5 size-5 shrink-0 text-amber-600" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink">
          {request.workerName.trim() || "Your worker"} asked for the exact location
        </p>
        <p className="mt-0.5 truncate text-xs text-muted">{request.gigTitle}</p>
        {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
        <div className="mt-2.5 flex gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => decideFromToast(request, false)}>
            Deny
          </Button>
          <Button size="sm" disabled={busy} onClick={() => decideFromToast(request, true)}>
            Approve
          </Button>
        </div>
      </div>
    </div>
  );
}

// Module-scope (not closures over component state) so the effect below
// doesn't need these as dependencies — same reasoning as
// NewMessageToaster.tsx's showNewMessageToast/showNewGroupMessageToast.
function showRequestToast(request: HostLocationRequest, busy: boolean, error: string | null) {
  toast(<RequestToastContent request={request} busy={busy} error={error} />, {
    id: requestKey(request),
    position: "bottom-right",
    duration: Infinity,
  });
}

async function decideFromToast(request: HostLocationRequest, approve: boolean) {
  showRequestToast(request, true, null);
  try {
    await decideLocationRequest(request.gigCollection, request.gigId, request.workerId, approve);
    toast.dismiss(requestKey(request));
  } catch {
    showRequestToast(request, false, "Couldn't save your answer. Try again.");
  }
}

// Headless, layout-mounted alert for a worker's "share the exact location"
// request (lib/gig-location-privacy.ts) — same baseline-diff-a-live-listener
// pattern as NewMessageToaster.tsx, but host-wide (every gig, via
// subscribeHostPendingLocationRequests' collectionGroup query) instead of
// page-specific: a request can arrive while the host is anywhere in the app,
// not just on that one gig's detail page (LocationRequestsCard, still shown
// there too for when the host is already looking at that gig). Bottom-right
// and non-auto-dismissing (duration: Infinity), unlike the top-right,
// auto-expiring toasts elsewhere — approving/denying is an action the host
// still needs to take, not just something to read.
export default function LocationRequestToaster() {
  const hostId = useAppSelector((root) => root.user.authUser?.uid);
  const seenRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (!hostId) return;
    seenRef.current = null;
    return subscribeHostPendingLocationRequests(
      hostId,
      (requests) => {
        const seen = seenRef.current;
        const currentKeys = new Set(requests.map(requestKey));
        if (!seen) {
          seenRef.current = currentKeys;
          return;
        }
        // No longer pending (decided here, from the inline card on the
        // gig's own page, or by another host session) — drop the toast and
        // forget it, so a future re-request toasts again.
        seen.forEach((key) => {
          if (!currentKeys.has(key)) toast.dismiss(key);
        });
        seenRef.current = currentKeys;
        requests.forEach((request) => {
          if (!seen.has(requestKey(request))) showRequestToast(request, false, null);
        });
      },
      (err) => console.error("Failed to subscribe to location requests for toasts:", err)
    );
  }, [hostId]);

  return null;
}
