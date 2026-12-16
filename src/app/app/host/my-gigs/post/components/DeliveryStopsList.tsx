"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { UseDeliveryRoute } from "./use-delivery-route";

// The text list of the pick-up + drop-offs, split out of the map canvas so
// it can sit in the left field sidebar (next to Gig type/details/payment)
// while the map itself takes the wide column — same demo-style "ROUTE" list
// (index.html's renderStops), just relocated. Driven by the same
// useDeliveryRoute() instance DeliveryRouteMap uses, so clicking a row here
// still arms map-click placement the same way it always did.
export default function DeliveryStopsList({ route }: { route: UseDeliveryRoute }) {
  const { pickup, drops, mode, setMode, removeDrop, updateDropNote } = route;

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={() => setMode((m) => (m?.kind === "pickup" ? null : { kind: "pickup" }))}
        className="flex w-full items-center gap-2 rounded-md border border-input p-2 text-left text-sm hover:bg-accent"
      >
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-bold text-white">P</span>
        <span className="min-w-0 flex-1 truncate">{pickup?.address ?? "Set pick-up — click the map, search, or use current location"}</span>
      </button>

      {drops.map((drop, i) => (
        <div key={drop.id} className="space-y-1 rounded-md border border-input p-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMode((m) => (m?.kind === "move" && m.id === drop.id ? null : { kind: "move", id: drop.id }))}
              className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm"
            >
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-host text-xs font-bold text-on-host">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">{drop.address}</span>
            </button>
            <button
              type="button"
              onClick={() => removeDrop(drop.id)}
              aria-label={`Remove drop-off ${i + 1}`}
              className="shrink-0 rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-destructive"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          <Textarea
            value={drop.note}
            onChange={(e) => updateDropNote(drop.id, e.target.value)}
            placeholder="Customer note (optional): name, exact address, contact…"
            rows={2}
            className="text-xs"
          />
        </div>
      ))}

      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setMode((m) => (m?.kind === "add" ? null : { kind: "add" }))}
        className="w-full"
      >
        {mode?.kind === "add" ? "Cancel" : "+ Add drop-off"}
      </Button>
    </div>
  );
}
