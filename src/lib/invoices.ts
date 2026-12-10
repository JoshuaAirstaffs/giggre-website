import { doc, getDoc, onSnapshot, serverTimestamp, updateDoc, type Timestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { GigTypeKey } from "@/lib/earnings";

// Work invoice (proof of work) — same model as the Flutter app's
// core/services/invoice_service.dart. Invoices are created and marked paid
// only by Cloud Functions (functions/src/invoices.ts); the web can read
// them, the worker can add a note, the host can approve or dispute.

export type InvoiceStatus = "submitted" | "approved" | "disputed" | "paid" | "void";

export const INVOICE_COLLECTIONS: Record<GigTypeKey, string> = {
  quick: "quick_gigs",
  open: "open_gigs",
  offered: "offered_gigs",
};

export interface WorkInvoice {
  id: string;
  number: string;
  status: InvoiceStatus;
  gigId: string;
  gigTitle: string;
  gsins: string | null;
  area: string;
  workerId: string;
  workerName: string;
  hostId: string;
  hostName: string;
  currencyCode: string;
  payType: string;
  hourlyRate: number | null;
  estimateHours: number | null;
  hoursWorked: number | null;
  hoursBilled: number | null;
  capped: boolean;
  amount: number;
  acceptedAt: Date | null;
  arrivedAt: Date | null;
  workStartedAt: Date | null;
  workCompletedAt: Date | null;
  hasDeliveryPhotos: boolean;
  workerNote: string;
  disputeReason: string;
  paidAmount: number | null;
  paymentMethod: string | null;
  paidBy: string | null;
  adjustmentReason: string | null;
  paidAt: Date | null;
}

export function invoiceId(gigCollection: string, gigId: string, workerId: string) {
  return `${gigCollection}_${gigId}_${workerId}`;
}

const num = (v: unknown) => (typeof v === "number" ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const date = (v: unknown) => (v && typeof (v as Timestamp).toDate === "function" ? (v as Timestamp).toDate() : null);

function toInvoice(id: string, d: Record<string, unknown>): WorkInvoice {
  const gsins = d.gsins;
  return {
    id,
    number: str(d.number),
    status: (str(d.status) || "submitted") as InvoiceStatus,
    gigId: str(d.gigId),
    gigTitle: str(d.gigTitle) || "Gig",
    gsins: Array.isArray(gsins) ? gsins.join(", ") : typeof gsins === "string" ? gsins : null,
    area: str(d.area),
    workerId: str(d.workerId),
    workerName: str(d.workerName) || "Worker",
    hostId: str(d.hostId),
    hostName: str(d.hostName),
    currencyCode: str(d.currencyCode) || "USD",
    payType: str(d.payType) || "flat",
    hourlyRate: num(d.hourlyRate),
    estimateHours: num(d.estimateHours),
    hoursWorked: num(d.hoursWorked),
    hoursBilled: num(d.hoursBilled),
    capped: d.capped === true,
    amount: num(d.amount) ?? 0,
    acceptedAt: date(d.acceptedAt),
    arrivedAt: date(d.arrivedAt),
    workStartedAt: date(d.workStartedAt),
    workCompletedAt: date(d.workCompletedAt),
    hasDeliveryPhotos: d.hasDeliveryPhotos === true,
    workerNote: str(d.workerNote),
    disputeReason: str(d.disputeReason),
    paidAmount: num(d.paidAmount),
    paymentMethod: typeof d.paymentMethod === "string" ? d.paymentMethod : null,
    paidBy: typeof d.paidBy === "string" ? d.paidBy : null,
    adjustmentReason: typeof d.adjustmentReason === "string" ? d.adjustmentReason : null,
    paidAt: date(d.paidAt),
  };
}

const ref = (id: string) => doc(db, "invoices", id);

/** Live invoice; `null` until the backend has created it (or if it can't be read). */
export function watchInvoice(id: string, onChange: (invoice: WorkInvoice | null) => void): () => void {
  return onSnapshot(
    ref(id),
    (snap) => onChange(snap.exists() ? toInvoice(snap.id, snap.data()) : null),
    () => onChange(null),
  );
}

export async function fetchInvoice(id: string): Promise<WorkInvoice | null> {
  try {
    const snap = await getDoc(ref(id));
    return snap.exists() ? toInvoice(snap.id, snap.data()) : null;
  } catch {
    return null;
  }
}

export function setInvoiceWorkerNote(id: string, note: string) {
  return updateDoc(ref(id), { workerNote: note.trim().slice(0, 500) });
}

export function approveInvoice(id: string) {
  return updateDoc(ref(id), { status: "approved", reviewedAt: serverTimestamp() });
}

export function disputeInvoice(id: string, reason: string) {
  return updateDoc(ref(id), {
    status: "disputed",
    disputeReason: reason.trim().slice(0, 1000),
    reviewedAt: serverTimestamp(),
  });
}
