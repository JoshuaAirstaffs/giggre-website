"use client";

import { useEffect, useRef } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { HOST_GIG_COLLECTIONS, type HostGigDetail, type HostGigWorkerEntry } from "@/lib/host-gigs";

// Opens "Rate Your Worker" once a worker's gig turns completed without the
// host going through the cash-payment dialog — e.g. a delivery that
// auto-completes when the worker marks the last stop delivered
// (functions/src/deliveryAutoComplete.ts in the app repo). The rating step
// normally lives at the end of CashPaymentDialog, which the host never opens
// in that case.
//
// Asks once per gig + worker per browser (localStorage), and never when the
// host already rated them: ratings use a deterministic id (ratings.ts), and
// the rules let a rater read their own rating, so a readable doc = rated.
// Reading a missing one is denied by the rules, which also means "not rated".
export function useRateAfterCompletion(
  gig: HostGigDetail | null,
  hostId: string | undefined,
  onPrompt: (worker: HostGigWorkerEntry) => void,
  enabled = true
) {
  const checked = useRef(new Set<string>());
  const onPromptRef = useRef(onPrompt);
  useEffect(() => {
    onPromptRef.current = onPrompt;
  }, [onPrompt]);

  useEffect(() => {
    if (!enabled || !gig || !hostId) return;
    const col = HOST_GIG_COLLECTIONS[gig.gigType];
    let cancelled = false;
    for (const w of gig.workers) {
      if (w.status !== "completed") continue;
      const ratingId = `${col}__${gig.id}__${hostId}__${w.workerId}`;
      if (checked.current.has(ratingId)) continue;
      checked.current.add(ratingId);
      const askedKey = `giggre:rate-asked:${ratingId}`;
      if (typeof window !== "undefined" && window.localStorage.getItem(askedKey)) continue;

      getDoc(doc(db, "ratings", ratingId))
        .then((snap) => snap.exists())
        .catch(() => false)
        .then((rated) => {
          if (cancelled || rated) return;
          window.localStorage.setItem(askedKey, "1");
          onPromptRef.current(w);
        });
      break; // one prompt at a time
    }
    return () => {
      cancelled = true;
    };
  }, [gig, hostId, enabled]);
}
