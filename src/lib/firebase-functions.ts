import { getFunctions, httpsCallable, type HttpsCallableResult } from "firebase/functions";
import { app, useDevProject } from "@/lib/firebase";

// Gig Points' Deposit/Withdraw/Transfer requests are the first feature on
// this site to call a Cloud Functions callable directly (everything else so
// far is either a plain Firestore read/write or routed through our own
// /api/auth/session route). Region mirrors giggre_app's own split — prod
// Functions live in us-central1, the dev/sandbox project's in asia-east2.
const functionsRegion = useDevProject ? "asia-east2" : "us-central1";
const functions = getFunctions(app, functionsRegion);

function callable<Req, Res>(name: string, options?: { timeout?: number }) {
  return (data: Req) => httpsCallable<Req, Res>(functions, name, options)(data) as Promise<HttpsCallableResult<Res>>;
}

// Gig Points no longer has its own Deposit/Withdraw/Transfer — the app
// replaced all three with a single Points ⇄ GigCash conversion (see
// functions/src/gigPointsRequests.ts in giggre_app). "toCash" cashes points
// out to the Gig Wallet; "toPoints" buys points with GigCash. There is no
// more P2P transfer within Gig Points — sending money to another person now
// only happens through Gig Wallet's own Send (firebase-functions.ts's wallet
// section below).
export type PointsRequestType = "toCash" | "toPoints";

const POINTS_REQUEST_WIRE: Record<PointsRequestType, "to_cash" | "to_points"> = {
  toCash: "to_cash",
  toPoints: "to_points",
};

export interface CreateGigPointsRequestInput {
  type: PointsRequestType;
  points: number;
  clientRequestId: string;
  note?: string;
}

export async function createGigPointsRequest(
  input: CreateGigPointsRequestInput
): Promise<{ requestId: string; status: string; cash: number }> {
  const result = await callable<
    { type: "to_cash" | "to_points"; points: number; clientRequestId: string; note?: string },
    { requestId: string; status: string; cash: number }
  >("createGigPointsRequest")({
    type: POINTS_REQUEST_WIRE[input.type],
    points: input.points,
    clientRequestId: input.clientRequestId,
    note: input.note,
  });
  return result.data;
}

export async function cancelGigPointsRequest(requestId: string): Promise<{ status: string }> {
  const result = await callable<{ requestId: string }, { status: string }>("cancelGigPointsRequest")({ requestId });
  return result.data;
}

// An 8–64 char [A-Za-z0-9_-] idempotency key the caller generates itself —
// safe to retry createGigPointsRequest with the same id if a request appears
// to fail client-side but actually landed (e.g. a dropped response).
export function generateClientRequestId(): string {
  return `web_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// ---------- Gig Wallet (GigCash) ----------
// A separate real-money system from Gig Points above — same callable-wrapper
// pattern, same region split. See src/lib/wallet.ts for the Firestore reads.

export interface WalletRecipient {
  recipientId: string;
  name: string;
  code: string;
  photoUrl: string;
  /** The recipient's own wallet currency, for a converted Send preview. */
  currencyCode: string;
}

export async function lookupWalletRecipient(query: string): Promise<WalletRecipient> {
  const result = await callable<{ query: string }, WalletRecipient>("lookupWalletRecipient")({ query });
  return result.data;
}

export type WalletRequestType = "deposit" | "transfer" | "withdraw";

export type CreateWalletRequestInput =
  | {
      type: "deposit";
      amount: number;
      clientRequestId: string;
      method: string;
      methodKind: "ewallet" | "office" | "remittance";
      reference: string;
      proofPath?: string;
      proofUrl?: string;
      note?: string;
    }
  | {
      type: "transfer";
      amount: number;
      clientRequestId: string;
      recipientId: string;
      note?: string;
    }
  | {
      type: "withdraw";
      amount: number;
      clientRequestId: string;
      method: string;
      methodKind: "ewallet" | "office" | "remittance";
      payoutName?: string;
      payoutNumber?: string;
      note?: string;
    };

export async function createWalletRequest(input: CreateWalletRequestInput): Promise<{ requestId: string; status: string }> {
  const result = await callable<CreateWalletRequestInput, { requestId: string; status: string }>("createWalletRequest")(
    input
  );
  return result.data;
}

export async function cancelWalletRequest(requestId: string): Promise<{ status: string }> {
  const result = await callable<{ requestId: string }, { status: string }>("cancelWalletRequest")({ requestId });
  return result.data;
}

// ---------- Referral tree ----------
// Mirrors giggre_app's referral_tree_screen.dart. A user can only read their
// own referrals_list in Firestore, so everything below the first level has
// to be gathered server-side — see functions/src/referralTree.ts.

export interface ReferralTreeMember {
  uid: string;
  referrerId: string;
  name: string;
  isVerified: boolean;
  joinedMs: number | null;
  depth: number;
  gigDone: boolean;
}

export interface ReferralTreeLevelEarning {
  label: string;
  rate: number;
  promoActive: boolean;
  promoUntilMs: number | null;
  people: number;
  qualified: number;
  earned: number;
  capped: boolean;
  maxEarn: number;
}

export interface ReferralTreeEarnings {
  levels: ReferralTreeLevelEarning[];
  total: number;
  totalCapped: boolean;
  totalMax: number;
  deeperPeople: number;
}

export interface ReferralTreeResult {
  root: { uid: string; name: string; referralCode: string | null; isVerified: boolean; gigDone: boolean };
  members: ReferralTreeMember[];
  truncated: boolean;
  earnings: ReferralTreeEarnings | null;
}

export async function getMyReferralTree(): Promise<ReferralTreeResult> {
  const result = await callable<undefined, ReferralTreeResult>("getMyReferralTree")(undefined);
  return result.data;
}

// ---------- Direct chat (user search) ----------
// Mirrors giggre_app's user_search_service.dart. Any dm_* chat room other
// than a host messaging a favorite worker (the one client-side path
// firestore.rules still allows) MUST be created through this callable —
// it's the only way a room between two people who haven't met yet starts as
// a message request instead of an open chat, and the only path that checks
// blocking, the "let others find me" opt-out, and the daily request quota.

export interface StartDirectChatResult {
  roomId: string;
  requestStatus: "pending" | "accepted" | "declined";
  peerName: string;
}

export async function startDirectChat(peerUid: string): Promise<StartDirectChatResult> {
  const result = await callable<{ peerUid: string }, StartDirectChatResult>("startDirectChat")({ peerUid });
  return result.data;
}

// ---------- Pre-sign-in lookups ----------
// users/{uid} is readable only by signed-in users (giggre_app firestore.rules),
// so checks made before the account exists go through these callables
// (giggre_app functions/src/publicLookups.ts). They return the minimum —
// never the referrer's email or other profile data.

export interface ReferralCodeLookup {
  found: boolean;
  userId?: string;
  name?: string;
}

export async function lookupReferralCode(code: string): Promise<ReferralCodeLookup> {
  const result = await callable<{ code: string }, ReferralCodeLookup>("lookupReferralCode")({ code });
  return result.data;
}

export async function checkAccountExists(email: string): Promise<boolean> {
  const result = await callable<{ email: string }, { exists: boolean }>("checkAccountExists")({ email });
  return result.data.exists === true;
}

// ---------- Group chat ----------
// Mirrors giggre_app's group_chat_service.dart / functions/src/groupChats.ts.
// Every write that changes membership, name, photo or admin status goes
// through one of these callables — firestore.rules blocks a client from
// writing a group_chats doc directly except for its own lastRead/mutedBy
// entries (see group-chat.ts's markGroupRead/setGroupMuted). See
// group-chat.ts for the Firestore reads (subscriptions, contacts, people).

export async function createGroup(name: string, memberUids: string[]): Promise<{ groupId: string }> {
  const result = await callable<{ name: string; memberUids: string[] }, { groupId: string }>("createGroup")({
    name,
    memberUids,
  });
  return result.data;
}

export async function addGroupMembers(groupId: string, memberUids: string[]): Promise<void> {
  await callable<{ groupId: string; memberUids: string[] }, void>("addGroupMembers")({ groupId, memberUids });
}

export async function removeGroupMember(groupId: string, memberUid: string): Promise<void> {
  await callable<{ groupId: string; memberUid: string }, void>("removeGroupMember")({ groupId, memberUid });
}

export async function leaveGroup(groupId: string): Promise<void> {
  await callable<{ groupId: string }, void>("leaveGroup")({ groupId });
}

export async function updateGroup(input: { groupId: string; name?: string; photoUrl?: string | null }): Promise<void> {
  await callable<{ groupId: string; name?: string; photoUrl?: string | null }, void>("updateGroup")(input);
}

export async function makeGroupAdmin(groupId: string, memberUid: string): Promise<void> {
  await callable<{ groupId: string; memberUid: string }, void>("makeGroupAdmin")({ groupId, memberUid });
}

// Server-side recursiveDelete of the group + its messages can take a while
// on a large group — mirrors the app's own 300s client timeout for this call.
export async function deleteGroup(groupId: string): Promise<void> {
  await callable<{ groupId: string }, void>("deleteGroup", { timeout: 300_000 })({ groupId });
}

// ── Promo codes (giggre-admin → Promotions; giggre_app functions/src/promos.ts)
export interface PromoRedeemResult {
  type: "gig_points" | "wallet_credit" | "gig_cashback";
  name?: string;
  message?: string;
  points?: number;
  amount?: number;
  currencyCode?: string;
  voucherId?: string;
}

export async function redeemPromoCode(code: string): Promise<PromoRedeemResult> {
  const result = await callable<{ code: string }, PromoRedeemResult>("redeemPromoCode")({ code });
  return result.data;
}
