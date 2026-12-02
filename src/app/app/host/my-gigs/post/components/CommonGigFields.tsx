"use client";

import { LoaderCircle, LocateFixed, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn, currencySymbol } from "@/lib/utils";
import type { CommonGigFieldsState } from "./useCommonGigFields";
import type { GigLocation } from "@/lib/post-gig";
import { routeDistanceKm, type DeliveryPayer } from "@/lib/gig-route";
import LocationMapPicker from "./LocationMapPicker";

function ClearableInput({
  id,
  type,
  value,
  onChange,
  clearLabel,
}: {
  id: string;
  type: "date" | "time";
  value: string;
  onChange: (value: string) => void;
  clearLabel: string;
}) {
  return (
    <div className="relative">
      <Input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label={clearLabel}
          className="absolute top-1/2 right-2 -translate-y-1/2"
        >
          <X className="size-3.5 text-muted-foreground" />
        </button>
      )}
    </div>
  );
}

interface CommonGigDetailsProps {
  fields: CommonGigFieldsState;
  setField: <K extends keyof CommonGigFieldsState>(key: K, value: CommonGigFieldsState[K]) => void;
  currencyCode: string;
  // Slot for a field only one gig type needs, positioned right after the
  // Budget/Workers-needed row — e.g. OfferedGigForm's worker picker.
  afterBudget?: React.ReactNode;
  // Replaces the default editable "Workers needed" input — for Offered gigs
  // the slot count isn't a target the host types in, it's just how many
  // workers they've picked (see OfferedGigInput in post-gig.ts), so
  // OfferedGigForm passes a read-only count here instead.
  workerSlotsField?: React.ReactNode;
}

// Title/description/budget — the "what and how much" side of the form.
// Rendered in the left column; CommonGigFieldsSchedule (below) goes right.
export function CommonGigDetails({
  fields,
  setField,
  currencyCode,
  afterBudget,
  workerSlotsField,
}: CommonGigDetailsProps) {
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="gig-title">
          Title <span className="text-destructive">*</span>
        </Label>
        <Input
          id="gig-title"
          value={fields.title}
          onChange={(e) => setField("title", e.target.value)}
          placeholder="e.g. Move a couch, Weekend yard work"
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="gig-description">
          Description <span className="text-destructive">*</span>
        </Label>
        <Textarea
          id="gig-description"
          value={fields.description}
          onChange={(e) => setField("description", e.target.value)}
          placeholder="What does the job involve?"
          rows={3}
        />
      </div>

      <div className="space-y-1.5">
        <Label>Pay type</Label>
        <div className="flex gap-2">
          {(["flat", "hourly"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setField("payType", value)}
              className={
                value === fields.payType
                  ? "flex-1 rounded-lg border border-worker bg-worker-tint py-2 text-center text-xs font-bold text-(--worker-text)"
                  : "flex-1 rounded-lg border border-hairline py-2 text-center text-xs text-muted"
              }
            >
              {value === "flat" ? "Flat Rate" : "Hourly Rate"}
            </button>
          ))}
        </div>
      </div>

      <div className="flex gap-3">
        <div className="flex-1 space-y-1.5">
          <Label htmlFor="gig-budget">
            {fields.payType === "hourly" ? "Hourly Rate (per hour)" : "Budget per worker"}{" "}
            <span className="text-destructive">*</span>
          </Label>
          <p className="text-xs text-muted">
            {fields.payType === "hourly"
              ? "How much you'll pay per hour worked — the final payout is based on actual tracked time."
              : "Total amount you'll pay for this gig, regardless of how long it takes."}
          </p>
          <div className="relative">
            <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm text-muted-foreground">
              {currencySymbol(currencyCode)}
            </span>
            <Input
              id="gig-budget"
              type="number"
              min={0}
              className="pl-6"
              value={fields.budget}
              onChange={(e) => setField("budget", e.target.value)}
              placeholder="0.00"
            />
          </div>
        </div>
        <div className="flex-1 space-y-1.5">
          <Label htmlFor="gig-slots">
            Workers needed <span className="text-destructive">*</span>
          </Label>
          {workerSlotsField ?? (
            <Input
              id="gig-slots"
              type="number"
              min={1}
              value={fields.workerSlots}
              onChange={(e) => setField("workerSlots", e.target.value)}
            />
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="gig-work-duration">Work Duration (optional)</Label>
        <p className="text-xs text-muted">
          Roughly how long this gig will take — just a heads-up for workers, not a minimum or a commitment.
        </p>
        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm text-muted-foreground">
            ~
          </span>
          <Input
            id="gig-work-duration"
            type="number"
            min={0}
            step="0.5"
            className="pl-6"
            value={fields.workDurationHours}
            onChange={(e) => setField("workDurationHours", e.target.value)}
            placeholder="e.g. 4"
          />
        </div>
      </div>

      {fields.payType === "hourly" && (
        <div className="space-y-1.5">
          <Label htmlFor="gig-estimated-hours">
            Estimated Hours <span className="text-destructive">*</span>
          </Label>
          <Input
            id="gig-estimated-hours"
            type="number"
            min={0}
            value={fields.estimatedHours}
            onChange={(e) => setField("estimatedHours", e.target.value)}
            placeholder="0"
          />
          <p className="text-xs text-muted">
            Used only to show an estimated total — the worker is actually paid for their real tracked time.
          </p>
        </div>
      )}

      {afterBudget}
    </div>
  );
}

interface CommonGigScheduleProps {
  fields: CommonGigFieldsState;
  setField: <K extends keyof CommonGigFieldsState>(key: K, value: CommonGigFieldsState[K]) => void;
  setLocation: (location: GigLocation) => void;
  locating: boolean;
  captureLocation: () => void;
  // Open/Offered only — a Quick Gig is dispatched by a client-side matching
  // service keyed off a real scheduledDate (see quick_gig_matching_service.dart),
  // which has no concept of "Anytime", so QuickGigForm opts out.
  allowAnytime?: boolean;
  // Route gigs (delivery/errand skill or task type — see lib/gig-route.ts)
  // relabel Location to "Pick-up point" and show a required Drop-off point
  // plus a "Who pays the worker?" choice right after it.
  isRouteGig?: boolean;
  setDropoffLocation?: (location: GigLocation) => void;
  dropoffLocating?: boolean;
  captureDropoffLocation?: () => void;
}

/** "Who pays the worker?" on a route gig — mirrors DeliveryPayerField in the app's delivery_payment.dart. */
function DeliveryPayerField({
  payer,
  onPayerChange,
  receiverName,
  onReceiverNameChange,
  receiverPhone,
  onReceiverPhoneChange,
}: {
  payer: DeliveryPayer;
  onPayerChange: (payer: DeliveryPayer) => void;
  receiverName: string;
  onReceiverNameChange: (value: string) => void;
  receiverPhone: string;
  onReceiverPhoneChange: (value: string) => void;
}) {
  const options: { value: DeliveryPayer; title: string; body: string }[] = [
    { value: "host", title: "I pay on delivery", body: "You're at the drop-off and pay the worker cash when it arrives." },
    { value: "receiver", title: "Receiver pays on delivery", body: "Someone else receives it and pays the worker cash." },
  ];
  return (
    <div className="space-y-1.5">
      <Label>Who pays the worker?</Label>
      <div className="space-y-2">
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onPayerChange(opt.value)}
            className={cn(
              "w-full rounded-lg border p-3 text-left transition-colors",
              payer === opt.value ? "border-(--success-start) bg-(--success-start)/10" : "border-hairline"
            )}
          >
            <p className={cn("text-sm", payer === opt.value ? "font-semibold text-(--success-text)" : "font-medium text-ink")}>
              {opt.title}
            </p>
            <p className="mt-0.5 text-xs text-muted">{opt.body}</p>
          </button>
        ))}
      </div>
      {payer === "receiver" && (
        <div className="space-y-2 pt-1">
          <div className="space-y-1">
            <Label htmlFor="receiver-name" className="text-xs font-normal text-muted-foreground">
              Receiver&apos;s name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="receiver-name"
              value={receiverName}
              onChange={(e) => onReceiverNameChange(e.target.value)}
              placeholder="Who receives the item"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="receiver-phone" className="text-xs font-normal text-muted-foreground">
              Receiver&apos;s phone (optional)
            </Label>
            <Input
              id="receiver-phone"
              type="tel"
              value={receiverPhone}
              onChange={(e) => onReceiverPhoneChange(e.target.value)}
              placeholder="So the worker can call"
            />
          </div>
          <p className="text-xs text-muted">The worker sees these after being accepted, to find the receiver at the drop-off.</p>
        </div>
      )}
    </div>
  );
}

// Schedule + location — the "when and where" side of the form. Rendered in
// the right column.
export function CommonGigSchedule({
  fields,
  setField,
  setLocation,
  locating,
  captureLocation,
  allowAnytime = true,
  isRouteGig = false,
  setDropoffLocation,
  dropoffLocating = false,
  captureDropoffLocation,
}: CommonGigScheduleProps) {
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label>
            Scheduled date &amp; time {!(allowAnytime && fields.anytime) && <span className="text-destructive">*</span>}
          </Label>
          {allowAnytime && (
            <div className="flex gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setField("anytime", false)}
                className={
                  !fields.anytime
                    ? "rounded-md border border-worker bg-worker-tint px-2 py-1 font-medium text-(--worker-text)"
                    : "rounded-md border border-hairline px-2 py-1 text-muted"
                }
              >
                Specific time
              </button>
              <button
                type="button"
                onClick={() => setField("anytime", true)}
                className={
                  fields.anytime
                    ? "rounded-md border border-worker bg-worker-tint px-2 py-1 font-medium text-(--worker-text)"
                    : "rounded-md border border-hairline px-2 py-1 text-muted"
                }
              >
                Anytime
              </button>
            </div>
          )}
        </div>
        {allowAnytime && fields.anytime ? (
          <p className="text-xs text-muted">No fixed schedule — a worker can take this gig whenever they&apos;re available.</p>
        ) : (
          <>
            <div className="flex gap-3">
              <div className="flex-1 space-y-1">
                <Label htmlFor="gig-schedule-date" className="text-xs font-normal text-muted-foreground">
                  Date
                </Label>
                <ClearableInput
                  id="gig-schedule-date"
                  type="date"
                  value={fields.scheduledDate}
                  onChange={(v) => setField("scheduledDate", v)}
                  clearLabel="Clear date"
                />
              </div>
              <div className="flex-1 space-y-1">
                <Label htmlFor="gig-schedule-time" className="text-xs font-normal text-muted-foreground">
                  Time
                </Label>
                <ClearableInput
                  id="gig-schedule-time"
                  type="time"
                  value={fields.scheduledTime}
                  onChange={(v) => setField("scheduledTime", v)}
                  clearLabel="Clear time"
                />
              </div>
            </div>
            <p className="text-xs text-muted">A date without a time defaults to 8:00 AM.</p>
          </>
        )}
      </div>

      <div className="space-y-1.5">
        <Label>
          {isRouteGig ? "Pick-up point" : "Location"} <span className="text-destructive">*</span>
        </Label>
        <LocationMapPicker
          location={fields.location}
          onLocationChange={setLocation}
          locating={locating}
          onUseCurrentLocation={captureLocation}
        />
        <div className="flex gap-2">
          <Input
            id="gig-address"
            className="flex-1 bg-input/50 text-muted-foreground"
            value={fields.address}
            readOnly
            placeholder="Street address"
          />
          <Button type="button" variant="outline" onClick={captureLocation} disabled={locating}>
            {locating ? <LoaderCircle className="size-4 animate-spin" /> : <LocateFixed className="size-4" />}
            Use current location
          </Button>
        </div>
        <p className="text-xs text-muted">Auto-filled from the map — drag the pin or search above to change it.</p>
      </div>

      {isRouteGig && setDropoffLocation && (
        <div className="space-y-1.5 rounded-lg border border-(--success-start)/30 bg-(--success-start)/5 p-3">
          <Label>
            Drop-off point <span className="text-destructive">*</span>
          </Label>
          <p className="text-xs text-muted">
            {fields.location && fields.dropoffLocation
              ? `${routeDistanceKm(fields.location, fields.dropoffLocation).toFixed(1)} km from pick-up (straight line)`
              : "Where this gig delivers or goes to."}
          </p>
          <LocationMapPicker
            location={fields.dropoffLocation}
            onLocationChange={setDropoffLocation}
            locating={dropoffLocating}
            onUseCurrentLocation={captureDropoffLocation ?? (() => {})}
          />
          <div className="flex gap-2">
            <Input
              id="gig-dropoff-address"
              className="flex-1 bg-input/50 text-muted-foreground"
              value={fields.dropoffAddress}
              readOnly
              placeholder="Drop-off address"
            />
            <Button type="button" variant="outline" onClick={captureDropoffLocation} disabled={dropoffLocating}>
              {dropoffLocating ? <LoaderCircle className="size-4 animate-spin" /> : <LocateFixed className="size-4" />}
              Use current location
            </Button>
          </div>
        </div>
      )}

      {isRouteGig && (
        <DeliveryPayerField
          payer={fields.deliveryPayer}
          onPayerChange={(v) => setField("deliveryPayer", v)}
          receiverName={fields.receiverName}
          onReceiverNameChange={(v) => setField("receiverName", v)}
          receiverPhone={fields.receiverPhone}
          onReceiverPhoneChange={(v) => setField("receiverPhone", v)}
        />
      )}
    </div>
  );
}
