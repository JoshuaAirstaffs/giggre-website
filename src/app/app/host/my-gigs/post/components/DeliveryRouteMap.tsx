"use client";

import { LoaderCircle, LocateFixed, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { DROP_COLOR, PICKUP_COLOR, type UseDeliveryRoute } from "./use-delivery-route";

// The map canvas half of the multi-stop delivery picker — search box, the
// Google Map itself, and the mode-hint/locate overlays. The stops list
// (DeliveryStopsList) renders separately, in the field sidebar, driven by
// the same useDeliveryRoute() instance passed down from DeliveryGigForm.
export default function DeliveryRouteMap({ route }: { route: UseDeliveryRoute }) {
  const { mapDivRef, searchInputRef, ready, loadError, locating, mode, pickup, drops, setMode, handleUseCurrentLocation } = route;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        Click the map, search below, or use your current location to set the pick-up point, then add every drop-off along
        the route.
      </p>

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input ref={searchInputRef} placeholder="Search for a drop-off address" aria-label="Search for a drop-off address" className="pl-8" />
      </div>

      <div
        className="relative h-80 w-full overflow-hidden rounded-lg border border-input lg:h-[44rem]"
        role="region"
        aria-label="Pick-up and drop-off route map"
      >
        {/* Text alternative for the map canvas — the actual pick-up/drop-off
            list (with the same addresses) is the sidebar list beside this
            map, so it isn't repeated row-by-row here. */}
        <p className="sr-only">
          {drops.length > 0 ? `Showing the route for ${drops.length} drop-off${drops.length === 1 ? "" : "s"}.` : "No drop-offs added yet."}
        </p>
        <div ref={mapDivRef} className="h-full w-full" />
        {!ready && !loadError && <Skeleton className="absolute inset-0 rounded-none" />}
        {loadError && (
          <div className="absolute inset-0 flex items-center justify-center bg-secondary px-4 text-center text-sm text-destructive">
            Couldn&apos;t load the map.
          </div>
        )}
        {mode && (
          <div className="absolute top-2 left-2 rounded-md bg-background px-3 py-1.5 text-xs shadow">
            {mode.kind === "pickup" ? "Click the map to set the pick-up point" : "Click the map to place the drop-off"}
            <button type="button" className="ml-2 rounded px-1.5 py-1 font-medium text-host hover:bg-host-tint" onClick={() => setMode(null)}>
              Cancel
            </button>
          </div>
        )}
        <div className="absolute top-2 right-2">
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="bg-background"
            onClick={handleUseCurrentLocation}
            disabled={locating}
            aria-label="Use current location for pick-up"
          >
            {locating ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <LocateFixed className="size-4" aria-hidden="true" />}
          </Button>
        </div>
        {ready && (pickup || drops.length > 0) && (
          <div className="absolute bottom-2 left-2 flex items-center gap-3 rounded-md bg-background px-2.5 py-1.5 text-xs text-ink shadow">
            <span className="flex items-center gap-1.5">
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: PICKUP_COLOR }} aria-hidden="true" />
              Pick-up
            </span>
            <span className="flex items-center gap-1.5">
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: DROP_COLOR }} aria-hidden="true" />
              Drop-off
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
