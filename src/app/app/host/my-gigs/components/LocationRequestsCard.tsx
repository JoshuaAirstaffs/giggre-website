"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  decideLocationRequest,
  subscribePendingLocationRequests,
  type LocationRequest,
} from "@/lib/gig-location-privacy";

// Workers on the gig only see its area and a ~1 km pin until the host shares
// the exact location (lib/gig-location-privacy.ts). Same card as the app's
// HostLocationRequestsCard (gig_shared/location_request_widgets.dart).
export default function LocationRequestsCard({ collectionName, gigId }: { collectionName: string; gigId: string }) {
  const [requests, setRequests] = useState<LocationRequest[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => subscribePendingLocationRequests(collectionName, gigId, setRequests), [collectionName, gigId]);

  async function decide(workerId: string, approve: boolean) {
    setBusy(workerId);
    try {
      await decideLocationRequest(collectionName, gigId, workerId, approve);
      toast.success(approve ? "Exact location shared." : "Location kept private.");
    } catch {
      toast.error("Couldn't save your answer. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  if (requests.length === 0) return null;
  return (
    <div className="space-y-2">
      {requests.map((r) => (
        <Card key={r.workerId} className="border-amber-400/60 p-4">
          <div className="flex items-start gap-3">
            <MapPin className="mt-0.5 size-5 shrink-0 text-amber-600" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink">
                {r.workerName.trim() || "Your worker"} asked for the exact location
              </p>
              <p className="mt-0.5 text-xs text-muted">
                Approving shows them the exact pin and full address. Until then they only see the area.
              </p>
              <div className="mt-3 flex gap-2">
                <Button variant="outline" size="sm" disabled={busy === r.workerId} onClick={() => decide(r.workerId, false)}>
                  Deny
                </Button>
                <Button size="sm" disabled={busy === r.workerId} onClick={() => decide(r.workerId, true)}>
                  Approve
                </Button>
              </div>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}
