"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { currencySymbol } from "@/lib/utils";
import type { DeliveryRate } from "@/lib/delivery-pricing";

interface DeliveryFeeBreakdownProps {
  rate: DeliveryRate;
  km: number;
  stopCount: number;
  fee: number;
  currencyCode: string;
  roadKnown: boolean;
}

// Mirrors the demo's #fee breakdown (index.html's renderFee) — base fare,
// an extra-km line, an extra-stops line (only when there is one), total, and
// a reminder that the worker keeps all of it. Collapsible, closed by default.
export default function DeliveryFeeBreakdown({ rate, km, stopCount, fee, currencyCode, roadKnown }: DeliveryFeeBreakdownProps) {
  const [open, setOpen] = useState(false);
  const symbol = currencySymbol(currencyCode);
  const extraStops = Math.max(0, stopCount - 1);

  return (
    <div className="rounded-lg border border-input p-3">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-lg font-semibold text-ink tabular-nums">
            {symbol}
            {fee.toFixed(2)}
          </p>
          <p className="text-xs text-muted tabular-nums">
            {km.toFixed(1)} km{roadKnown ? "" : " (estimating…)"} · {stopCount} stop{stopCount === 1 ? "" : "s"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex items-center gap-1 rounded px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-ink"
        >
          Details
          {open ? <ChevronUp className="size-3.5" aria-hidden="true" /> : <ChevronDown className="size-3.5" aria-hidden="true" />}
        </button>
      </div>

      {open && (
        <div className="mt-3 space-y-1 border-t border-input pt-3 text-xs text-ink">
          <div className="flex justify-between">
            <span>Base fare + {km.toFixed(1)} km</span>
            <span className="tabular-nums">
              {symbol}
              {Math.max(rate.minimum, rate.base + rate.perKm * km).toFixed(2)}
            </span>
          </div>
          {extraStops > 0 && (
            <div className="flex justify-between">
              <span>
                Extra stops {extraStops} × {symbol}
                {rate.perStop.toFixed(2)}
              </span>
              <span className="tabular-nums">
                {symbol}
                {(extraStops * rate.perStop).toFixed(2)}
              </span>
            </div>
          )}
          <div className="flex justify-between border-t border-input pt-1 font-semibold">
            <span>Total</span>
            <span className="tabular-nums">
              {symbol}
              {fee.toFixed(2)}
            </span>
          </div>
          <p className="pt-1 text-muted">100% of this fee goes to the worker.</p>
        </div>
      )}
    </div>
  );
}
