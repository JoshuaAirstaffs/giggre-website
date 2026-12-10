"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, ReceiptText } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { salary } from "@/lib/gig-format";
import {
  approveInvoice,
  disputeInvoice,
  fetchInvoice,
  setInvoiceWorkerNote,
  watchInvoice,
  type InvoiceStatus,
  type WorkInvoice,
} from "@/lib/invoices";

// Web version of the app's lib/features/gig_shared/invoice_widgets.dart.

const STATUS: Record<InvoiceStatus, { label: string; className: string }> = {
  submitted: { label: "Waiting for host", className: "bg-(--worker-tint) text-(--worker-text)" },
  approved: { label: "Approved", className: "bg-(--success-tint) text-(--success-text)" },
  disputed: { label: "Disputed", className: "bg-destructive/10 text-destructive" },
  paid: { label: "Paid", className: "bg-secondary text-ink" },
  void: { label: "Void", className: "bg-secondary text-muted" },
};

function fmtTime(d: Date | null) {
  if (!d) return "—";
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function fmtHours(h: number) {
  const mins = Math.round(h * 60);
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;
  if (hh === 0) return `${mm} min`;
  return mm === 0 ? `${hh} hr` : `${hh} hr ${mm} min`;
}

function methodLabel(method: string, paidBy: string | null) {
  const base =
    { cash: "Cash", gcash: "GCash", wallet: "Gig Wallet", outside: "Paid outside Giggre" }[method] ??
    method.charAt(0).toUpperCase() + method.slice(1);
  return paidBy === "receiver" ? `${base} (paid by the receiver)` : base;
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex gap-3 py-1">
      <p className="w-28 shrink-0 text-xs text-muted">{label}</p>
      <p className={strong ? "text-base font-bold text-ink" : "text-sm font-medium text-ink"}>{value}</p>
    </div>
  );
}

function Section({ title }: { title: string }) {
  return <p className="pt-3 pb-0.5 text-[11px] font-semibold tracking-wide text-muted uppercase">{title}</p>;
}

/** The invoice itself, no buttons. */
export function InvoiceDetails({ invoice: inv }: { invoice: WorkInvoice }) {
  const status = STATUS[inv.status] ?? STATUS.submitted;
  const isHourly = inv.payType === "hourly";
  return (
    <div className="text-sm">
      <div className="flex items-start justify-between gap-3 border-b border-hairline pr-8 pb-3">
        <div>
          <p className="text-lg font-bold text-ink">Work Invoice</p>
          <p className="text-xs text-muted">{inv.number}</p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${status.className}`}>
          {status.label}
        </span>
      </div>

      <Section title="Gig" />
      <Row label="Title" value={inv.gigTitle} />
      {inv.gsins && <Row label="Task code" value={inv.gsins} />}
      {inv.area && <Row label="Area" value={inv.area} />}
      <Row label="Worker" value={inv.workerName} />
      <Row label="Host" value={inv.hostName || "—"} />

      <Section title="Work record (from the app)" />
      <Row label="Accepted" value={fmtTime(inv.acceptedAt)} />
      <Row label="Arrived" value={fmtTime(inv.arrivedAt)} />
      <Row label="Started" value={fmtTime(inv.workStartedAt)} />
      <Row label="Completed" value={fmtTime(inv.workCompletedAt)} />
      {inv.hasDeliveryPhotos && <Row label="Proof" value="Pick-up / drop-off photos on the gig" />}

      <Section title="Pay" />
      {isHourly ? (
        <>
          <Row label="Rate" value={`${salary(inv.currencyCode, inv.hourlyRate ?? 0)} / hr`} />
          {inv.hoursWorked != null && <Row label="Time worked" value={fmtHours(inv.hoursWorked)} />}
          {inv.estimateHours != null && <Row label="Host estimate" value={fmtHours(inv.estimateHours)} />}
          {inv.hoursBilled != null && (
            <Row
              label="Billed"
              value={`${fmtHours(inv.hoursBilled)}${inv.capped ? " (capped at 1.5× estimate)" : ""}`}
            />
          )}
        </>
      ) : (
        <Row label="Pay" value="Flat rate" />
      )}
      <Row label="Amount" value={salary(inv.currencyCode, inv.amount)} strong />

      {inv.workerNote && (
        <>
          <Section title="Worker note" />
          <p className="text-sm leading-relaxed whitespace-pre-wrap text-ink">{inv.workerNote}</p>
        </>
      )}
      {inv.status === "disputed" && inv.disputeReason && (
        <>
          <Section title="Dispute" />
          <p className="text-sm leading-relaxed whitespace-pre-wrap text-destructive">{inv.disputeReason}</p>
        </>
      )}
      {inv.status === "paid" && (
        <>
          <Section title="Payment" />
          <Row label="Paid" value={salary(inv.currencyCode, inv.paidAmount ?? inv.amount)} strong />
          {inv.paymentMethod && <Row label="Method" value={methodLabel(inv.paymentMethod, inv.paidBy)} />}
          {inv.adjustmentReason && <Row label="Adjusted" value={inv.adjustmentReason} />}
          <Row label="Paid on" value={fmtTime(inv.paidAt)} />
        </>
      )}

      <p className="mt-4 text-[11px] leading-relaxed text-muted">
        Amounts and times come from the gig in the Giggre app. Not an official tax receipt.
      </p>
    </div>
  );
}

function useInvoice(id: string | null) {
  const [invoice, setInvoice] = useState<WorkInvoice | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    return watchInvoice(id, (inv) => {
      setInvoice(inv);
      setLoadedFor(id);
    });
  }, [id]);
  const current = id && loadedFor === id ? invoice : null;
  return { invoice: current, loaded: id !== null && loadedFor === id };
}

function Waiting({ text }: { text: string }) {
  return (
    <div className="flex flex-col items-center gap-3 py-10 text-muted">
      <Loader2 className="size-6 animate-spin" />
      <p className="text-sm">{text}</p>
    </div>
  );
}

/**
 * View an invoice (worker or host). The worker can add a note while the host
 * hasn't paid yet. Pass `invoiceId = null` to close.
 */
export function InvoiceDialog({
  invoiceId,
  viewerIsWorker,
  onOpenChange,
}: {
  invoiceId: string | null;
  viewerIsWorker: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { invoice, loaded } = useInvoice(invoiceId);
  const [note, setNote] = useState("");
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const canNote = viewerIsWorker && !!invoice && (invoice.status === "submitted" || invoice.status === "disputed");
  if (invoice && noteFor !== invoice.id) {
    setNoteFor(invoice.id);
    setNote(invoice.workerNote);
  }

  async function saveNote() {
    if (!invoiceId) return;
    setSaving(true);
    try {
      await setInvoiceWorkerNote(invoiceId, note);
      toast.success("Note saved to your invoice.");
    } catch {
      toast.error("Couldn't save the note. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={invoiceId !== null} onOpenChange={(next) => !next && onOpenChange(false)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader className="sr-only">
          <DialogTitle>Work invoice</DialogTitle>
          <DialogDescription>Proof of work for this gig</DialogDescription>
        </DialogHeader>
        {invoice ? (
          <>
            <InvoiceDetails invoice={invoice} />
            {canNote && (
              <div className="space-y-2">
                <Label htmlFor="invoice-note">Note for the host (optional)</Label>
                <Textarea
                  id="invoice-note"
                  value={note}
                  maxLength={500}
                  rows={3}
                  placeholder="e.g. Also fixed the leaking faucet in the kitchen"
                  onChange={(e) => setNote(e.target.value)}
                />
                <Button className="w-full" disabled={saving} onClick={saveNote}>
                  {saving ? "Saving…" : "Save note"}
                </Button>
              </div>
            )}
          </>
        ) : (
          <Waiting text={loaded ? "Preparing the invoice… it appears once the gig is marked complete." : "Loading invoice…"} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Small "View work invoice" button. */
export function ViewInvoiceButton({ onClick, label = "View work invoice" }: { onClick: () => void; label?: string }) {
  return (
    <Button size="sm" variant="outline" onClick={onClick}>
      <ReceiptText className="size-4" />
      {label}
    </Button>
  );
}

export type InvoiceDecision = { kind: "approved"; amount: number } | { kind: "noInvoice" };

/**
 * Host's "Review work proof" step before paying. When the gig has no open
 * invoice (older gigs), calls `onDecision({kind: "noInvoice"})` right away
 * so paying works exactly as before. A dispute just closes the dialog.
 */
export function HostInvoiceReviewDialog({
  invoiceId,
  onDecision,
  onOpenChange,
}: {
  invoiceId: string | null;
  onDecision: (decision: InvoiceDecision) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const { invoice } = useInvoice(checkedFor === invoiceId ? invoiceId : null);
  const [busy, setBusy] = useState(false);
  const [disputing, setDisputing] = useState(false);
  const [reason, setReason] = useState("");

  // First check once whether there's an invoice to review at all.
  useEffect(() => {
    if (!invoiceId) return;
    let cancelled = false;
    fetchInvoice(invoiceId).then((inv) => {
      if (cancelled) return;
      if (!inv || inv.status === "paid" || inv.status === "void") {
        onDecision({ kind: "noInvoice" });
      } else {
        setDisputing(false);
        setReason("");
        setCheckedFor(invoiceId);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceId]);

  const open = invoiceId !== null && checkedFor === invoiceId;

  async function approve() {
    if (!invoiceId || !invoice) return;
    setBusy(true);
    try {
      await approveInvoice(invoiceId);
      onDecision({ kind: "approved", amount: invoice.amount });
    } catch {
      toast.error("Couldn't save your approval. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function sendDispute() {
    if (!invoiceId || !reason.trim()) return;
    setBusy(true);
    try {
      await disputeInvoice(invoiceId, reason);
      toast.success("Dispute sent. Message the worker to sort it out — you can still pay once you agree.");
      onOpenChange(false);
    } catch {
      toast.error("Couldn't send the dispute. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const disputed = invoice?.status === "disputed";

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onOpenChange(false)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Review work proof</DialogTitle>
          <DialogDescription>Check the worker&apos;s invoice before you pay.</DialogDescription>
        </DialogHeader>
        {!invoice ? (
          <Waiting text="Loading invoice…" />
        ) : disputing ? (
          <div className="space-y-2">
            <Label htmlFor="dispute-reason">What doesn&apos;t match?</Label>
            <Textarea
              id="dispute-reason"
              autoFocus
              rows={4}
              maxLength={1000}
              value={reason}
              placeholder="e.g. The worker left at 2 PM, not 4 PM"
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        ) : (
          <InvoiceDetails invoice={invoice} />
        )}
        {invoice && (
          <DialogFooter className="gap-2 sm:gap-2">
            {disputing ? (
              <>
                <Button variant="outline" disabled={busy} onClick={() => setDisputing(false)}>
                  Back
                </Button>
                <Button variant="destructive" disabled={busy || !reason.trim()} onClick={sendDispute}>
                  {busy ? "Sending…" : "Send dispute"}
                </Button>
              </>
            ) : (
              <>
                {!disputed && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    className="border-destructive/40 text-destructive hover:bg-destructive/10"
                    onClick={() => setDisputing(true)}
                  >
                    Dispute
                  </Button>
                )}
                <Button
                  disabled={busy}
                  onClick={approve}
                  className="bg-(--success-start) text-white hover:bg-(--success-end)"
                >
                  {busy ? "Saving…" : disputed ? "Resolved — approve & pay" : "Approve & pay"}
                </Button>
              </>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
