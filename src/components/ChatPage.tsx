"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft,
  Ban,
  BadgeCheck,
  Check,
  CheckCheck,
  File as FileIcon,
  Flag,
  Inbox,
  Loader2,
  MapPin,
  MessageCircle,
  MoreVertical,
  Paperclip,
  Plus,
  Search,
  Send,
  Trash2,
  UsersRound,
  X,
  Zap,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Message, MessageAvatar, MessageContent, MessageFooter } from "@/components/ui/message";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton, SkeletonBubbles, SkeletonRows } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import TitlePage from "@/components/TitlePage";
// Reused as-is for the location-message bubble below — same read-only,
// single-pin map used for a gig's fixed location, no giggre_app equivalent
// to mirror instead.
import GigLocationMap from "@/app/app/host/my-gigs/components/GigLocationMap";
import { useAppSelector } from "@/store/hooks";
import { cn } from "@/lib/utils";
import { fetchFavoriteWorkers, type WorkerLookupResult } from "@/lib/post-gig";
import { blockUser, subscribeBlockedUserIds } from "@/lib/browse-gigs";
import { CONTENT_REJECTION_MESSAGE, containsBlockedContent } from "@/lib/content-filter";
import { unblockUser } from "@/lib/blocked-users";
import { REPORT_REASONS, submitReport } from "@/lib/reports";
import { startDirectChat } from "@/lib/firebase-functions";
import { subscribeLiveSupportConfig } from "@/lib/live-support";
import { searchUsers, type UserSearchResult } from "@/lib/user-search";
import {
  attachmentTypeForFile,
  ATTACHMENT_MAX_BYTES,
  canSendInRoom,
  deleteMessage,
  directMessageRoomId,
  fetchChatPeer,
  fetchOlderMessages,
  hiddenFromInbox,
  isRequestToMe,
  markRoomMessagesSeen,
  otherParticipant,
  OLDER_MESSAGES_PAGE_SIZE,
  respondToMessageRequest,
  sendAttachmentMessage,
  sendDirectMessage,
  sendLocationMessage,
  subscribeChatRooms,
  subscribeMessages,
  subscribeRoomUnread,
  type ChatMessage,
  type ChatPeer,
  type ChatRoom,
} from "@/lib/chat";
import {
  groupAvatarColor,
  groupInitials,
  isGroupUnread,
  subscribeGroup,
  subscribeMyGroups,
  type GroupChat,
} from "@/lib/group-chat";
import CreateGroupDialog from "@/components/CreateGroupDialog";
import GroupChatThread from "@/components/GroupChatThread";
import GroupInfoDialog from "@/components/GroupInfoDialog";

const SCROLL_TOP_THRESHOLD = 80;
// No giggre_app precedent for this (canned replies don't exist on mobile),
// so this is a web-original addition — same combined list on both sides,
// same as Share Location. One tap sends immediately; doesn't touch
// whatever's already typed in the composer.
const QUICK_REPLIES = [
  "On my way",
  "I've arrived",
  "Running a few minutes late",
  "On it!",
  "All done",
  "Thanks!",
  "Thanks for the update",
  "Can you confirm your ETA?",
  "Sounds good",
  "Great work, thank you!",
  "Please see the gig details",
  "Let me know if anything changes",
];
// Senders can only delete a message while it's still fresh — mirrors the
// giggre_app chat screen's `_deleteWindow`.
const DELETE_WINDOW_MS = 2 * 60 * 1000;

function withinDeleteWindow(createdAt: Date) {
  return Date.now() - createdAt.getTime() <= DELETE_WINDOW_MS;
}

function timeLabel(date: Date | null) {
  if (!date) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function calendarDiffDays(date: Date): number {
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
}

// Mirrors _formatTime in home_chat.dart — the conversation list always shows
// a clock time, prefixed by how far back the day is (bare time today,
// "Yesterday", a 3-letter weekday within the last week, else "Mon D").
function conversationTimeLabel(date: Date | null) {
  if (!date) return "";
  const time = timeLabel(date);
  const diffDays = calendarDiffDays(date);
  if (diffDays <= 0) return time;
  if (diffDays === 1) return `Yesterday ${time}`;
  if (diffDays < 7) return `${date.toLocaleDateString("en-US", { weekday: "short" })} ${time}`;
  return `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${time}`;
}

// Mirrors _formatDay in chat.dart — the label shown on the date divider
// above the first message of each calendar day in a thread.
function dayDividerLabel(date: Date | null): string {
  if (!date) return "";
  const diffDays = calendarDiffDays(date);
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function isSameDay(a: Date | null, b: Date | null): boolean {
  if (!a || !b) return false;
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function initials(name: string) {
  return name.trim().slice(0, 2).toUpperCase() || "?";
}

// Mirrors _ResultTile's _ratingLine getter in user_search_screen.dart.
function userSearchRatingLine(result: UserSearchResult): string | null {
  const parts: string[] = [];
  if (result.workerRating != null) parts.push(`★ ${result.workerRating.toFixed(1)} as Gig Worker`);
  if (result.hostRating != null) parts.push(`★ ${result.hostRating.toFixed(1)} as Gig Host`);
  return parts.length ? parts.join(" · ") : null;
}

// Live support "pre-chat": Giggre Support introduces itself at the top of
// the chat — same copy as giggre_app's _SupportIntro (lib/screens/chat/
// chat.dart). Display only: nothing is written to Firestore, so it costs
// nothing and doesn't count as unread for either side.
function SupportIntro({ name }: { name: string }) {
  const firstName = name.trim().split(/\s+/)[0] ?? "";
  const hi = firstName ? `Hi ${firstName}! 👋` : "Hi there! 👋";
  return (
    <div className="space-y-4 pt-2 pb-2">
      <div className="flex flex-col items-center gap-1 text-center">
        <span className="flex size-14 items-center justify-center rounded-full bg-white ring-1 ring-foreground/10">
          <Image src="/assets/giggre_logo.png" alt="" width={40} height={40} className="object-contain" />
        </span>
        <p className="mt-1 text-sm font-semibold text-ink">Giggre Support</p>
        <p className="text-xs text-muted">The Giggre team</p>
      </div>
      <div className="max-w-[75%] rounded-2xl border border-hairline bg-card px-3 py-2 text-sm text-ink">
        <p>{hi} I&apos;m Giggre Support.</p>
        <p className="mt-2">
          Tell me anything about Giggre, or if you have a concern, a question or something isn&apos;t working, just
          send me a message. I&apos;m here to help!
        </p>
      </div>
    </div>
  );
}

function ChatRoomRow({
  room,
  myUid,
  peer,
  active,
  onSelect,
}: {
  room: ChatRoom;
  myUid: string;
  peer: ChatPeer | undefined;
  active: boolean;
  onSelect: () => void;
}) {
  const otherUid = otherParticipant(room, myUid);
  const [unread, setUnread] = useState(false);

  useEffect(() => {
    if (!otherUid) return;
    return subscribeRoomUnread(room.id, otherUid, setUnread);
  }, [room.id, otherUid]);

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left transition-colors",
        active ? "bg-worker-tint" : "hover:bg-accent"
      )}
    >
      <Avatar className="size-10 shrink-0">
        {peer?.photoUrl && <AvatarImage src={peer.photoUrl} alt={peer.name} />}
        <AvatarFallback>{initials(peer?.name ?? "?")}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-sm font-medium text-ink">{peer?.name ?? "…"}</p>
          <span className="shrink-0 text-[11px] text-muted">{conversationTimeLabel(room.lastMessageAt)}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className={`truncate text-xs ${unread ? "font-semibold text-ink" : "text-muted"}`}>
            {room.lastMessage && (room.lastMessageSenderId === myUid ? "You: " : peer?.name ? `${peer.name}: ` : "")}
            {room.lastMessage || "No messages yet"}
          </p>
          {unread && <Badge className="h-4.5 shrink-0 px-1.5 text-[10px]">New</Badge>}
        </div>
      </div>
    </button>
  );
}

// Mirrors GroupListTile in group_widgets.dart — groups are interleaved with
// 1:1 rooms in the same scrollable list (see the combinedItems memo below),
// so this sits right alongside ChatRoomRow rather than in a separate list.
function GroupRoomRow({ group, myUid, active, onSelect }: { group: GroupChat; myUid: string; active: boolean; onSelect: () => void }) {
  const unread = isGroupUnread(group, myUid);
  // System messages (membership/rename/etc.) carry no senderId — shown with
  // no "Name:" prefix, matching the app exactly.
  const previewPrefix = !group.lastMessage
    ? ""
    : group.lastMessageSenderId === myUid
      ? "You: "
      : group.lastMessageSenderId
        ? `${group.lastMessageSenderName.split(" ")[0]}: `
        : "";
  const avatarColor = groupAvatarColor(group.id);

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left transition-colors",
        active ? "bg-worker-tint" : "hover:bg-accent"
      )}
    >
      <Avatar className="size-10 shrink-0">
        {group.photoUrl ? (
          <AvatarImage src={group.photoUrl} alt={group.name} />
        ) : (
          <AvatarFallback style={{ backgroundColor: avatarColor, color: "white" }}>{groupInitials(group.name)}</AvatarFallback>
        )}
      </Avatar>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-sm font-medium text-ink">{group.name}</p>
          <span className="shrink-0 text-[11px] text-muted">{conversationTimeLabel(group.lastMessageAt)}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className={`truncate text-xs ${unread ? "font-semibold text-ink" : "text-muted"}`}>
            {previewPrefix}
            {group.lastMessage || "No messages yet"}
          </p>
          {unread && <Badge className="h-4.5 shrink-0 px-1.5 text-[10px]">New</Badge>}
        </div>
      </div>
    </button>
  );
}

// Shared between /app/host/chat and /app/worker/chat — direct-message chat
// backed by the same `chat_rooms` collection the mobile app uses (see
// src/lib/chat.ts), so a conversation started here is visible in the
// mobile app too. Gig-scoped chat rooms and support tickets share the same
// collection/shape but aren't created from here.
export default function ChatPage({ role }: { role?: "host" | "worker" } = {}) {
  const { authUser, profile } = useAppSelector((root) => root.user);
  const myUid = authUser?.uid;
  const myName = profile?.name || authUser?.displayName || "Me";
  const searchParams = useSearchParams();
  const peerParam = searchParams.get("peer");

  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [peers, setPeers] = useState<Map<string, ChatPeer>>(new Map());
  const [search, setSearch] = useState("");

  const [activePeer, setActivePeer] = useState<ChatPeer | null>(null);
  // Set explicitly when an existing sidebar row is clicked (handleSelectRoom)
  // so the real room id — which may not follow the dm_{sortedUids} scheme,
  // e.g. a gig-scoped gig_{gigId} room the participants query also surfaces
  // — is never discarded in favor of one re-derived from the peer's uid.
  // null when starting a fresh conversation (handleStartChat, the ?peer=
  // deep link), which falls back to finding-or-lazily-creating a dm room.
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  // The live window (most recent messages, real-time) and manually paginated
  // history (older messages, fetched once per page when scrolled to the
  // top) are tracked separately and merged for rendering — this way a new
  // incoming message never clobbers history the user scrolled back to load,
  // and loading older history never disturbs the live tail.
  const [liveMessages, setLiveMessages] = useState<ChatMessage[]>([]);
  const [olderMessages, setOlderMessages] = useState<ChatMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMoreOlder, setHasMoreOlder] = useState(true);
  const [messageText, setMessageText] = useState("");
  const [sending, setSending] = useState(false);
  const [sharingLocation, setSharingLocation] = useState(false);
  const [quickRepliesOpen, setQuickRepliesOpen] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatQuery, setNewChatQuery] = useState("");
  const [favoriteWorkers, setFavoriteWorkers] = useState<WorkerLookupResult[]>([]);
  const [loadingFavorites, setLoadingFavorites] = useState(false);
  // "Find anyone on Giggre by name" (user_search_screen.dart) — a second,
  // debounced result set shown alongside the favorites list once the query
  // is 2+ characters, same minimum as the app's UserSearchService.normalize.
  const [searchResults, setSearchResults] = useState<UserSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [startingChatUid, setStartingChatUid] = useState<string | null>(null);
  // Toggles the sidebar between the normal room list and pending/declined
  // requests addressed to me (message_requests.dart) — a banner above the
  // list switches into this mode instead of a separate route, since this
  // page already keeps everything in one view.
  const [requestsView, setRequestsView] = useState(false);
  // Chats with the live-support account (live-support.ts) have no call,
  // block or report actions — mirrors chat.dart's isLiveSupportAccount.
  const [supportUid, setSupportUid] = useState<string | null>(null);

  // Group chats (group_chats collection) — interleaved with 1:1 rooms in the
  // same list (see combinedItems below), with their own parallel "active"
  // state since a group has no single peer to key activeRoomId/activePeer
  // off of. Selecting a group clears activePeer/selectedRoomId and vice
  // versa (see handleSelectGroup / the existing select handlers below).
  const [groups, setGroups] = useState<GroupChat[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [activeGroup, setActiveGroup] = useState<GroupChat | null>(null);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);

  const [myBlockedIds, setMyBlockedIds] = useState<Set<string>>(new Set());
  const [peerBlockedIds, setPeerBlockedIds] = useState<Set<string>>(new Set());
  const [blockDialogOpen, setBlockDialogOpen] = useState(false);
  const [blockSubmitting, setBlockSubmitting] = useState(false);
  const [blockDone, setBlockDone] = useState(false);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<string | null>(null);
  const [reportDetails, setReportDetails] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportSubmitted, setReportSubmitted] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ChatMessage | null>(null);
  const [deletingMessage, setDeletingMessage] = useState(false);

  // Prefer the exact room the user clicked (selectedRoomId). Otherwise —
  // starting a conversation fresh — reuse any room that already exists with
  // this peer (any id scheme), falling back to the lazy dm_{sortedUids} id
  // only when no room with them exists yet at all.
  const activeRoomId =
    selectedRoomId ??
    (myUid && activePeer
      ? (rooms.find((r) => otherParticipant(r, myUid) === activePeer.uid)?.id ??
        directMessageRoomId(myUid, activePeer.uid))
      : null);
  // Mirrors chat.dart's bidirectional block check — either side blocking
  // disables the composer, but only the blocker sees an "Unblock" action.
  const isBlocked = activePeer ? myBlockedIds.has(activePeer.uid) : false;
  // Chat with the live-support account → shows the Giggre Support intro.
  const isSupportChat = !!supportUid && activePeer?.uid === supportUid;
  const isBlockedByPeer = myUid ? peerBlockedIds.has(myUid) : false;
  const chatDisabled = isBlocked || isBlockedByPeer;
  // A brand-new conversation (started via the + lookup) has no room doc yet
  // — it's only created lazily on first send (see sendDirectMessage) — so
  // its id won't be in `rooms` until then. Querying the messages
  // subcollection of a room that doesn't exist is denied by the security
  // rules (they get() the parent room doc to check participants), so
  // messages/mark-seen must wait until the room actually exists.
  const roomExists = activeRoomId ? rooms.some((r) => r.id === activeRoomId) : false;
  const activeRoom = useMemo(() => rooms.find((r) => r.id === activeRoomId) ?? null, [rooms, activeRoomId]);
  // Message-request gating for the open thread (chat.dart's _requestBar /
  // _requestSentNote) — mirrors firestore.rules' requestAllowsMessage.
  const iAmRequestRecipient = !!activeRoom && !!myUid && activeRoom.requestTo === myUid;
  const requestPending = activeRoom?.requestStatus === "pending";
  const requestDeclined = activeRoom?.requestStatus === "declined";
  const showRequestBar = iAmRequestRecipient && (requestPending || requestDeclined);
  const askerBlockedByDecline = !!activeRoom && !iAmRequestRecipient && requestDeclined;
  const askerRequestPending = !!activeRoom && !iAmRequestRecipient && requestPending;
  const requestComposerDisabled = !!myUid && !!activeRoom && !canSendInRoom(activeRoom, myUid);

  const mainRooms = useMemo(() => (myUid ? rooms.filter((r) => !hiddenFromInbox(r, myUid)) : rooms), [rooms, myUid]);
  const requestRooms = useMemo(() => (myUid ? rooms.filter((r) => isRequestToMe(r, myUid)) : []), [rooms, myUid]);

  useEffect(() => {
    if (!myUid) return;
    // Resetting before (re)subscribing, not reacting to loading itself.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    const unsubscribe = subscribeChatRooms(
      myUid,
      (fetched) => {
        setRooms(fetched);
        setLoading(false);
        setError(null);
      },
      (err) => {
        console.error("Failed to load chats:", err);
        setError("Couldn't load your conversations.");
        setLoading(false);
      }
    );
    return unsubscribe;
  }, [myUid]);

  useEffect(() => {
    if (!myUid) return;
    return subscribeMyGroups(
      myUid,
      (fetched) => setGroups(fetched),
      (err) => console.error("Failed to load groups:", err)
    );
  }, [myUid]);

  // The dialog/header need the active group's own live doc (admins, photo,
  // member list) beyond what the sidebar's `groups` list already has —
  // GroupChatThread subscribes to the same doc independently for its own
  // rendering, which is fine: Firestore multiplexes repeat listeners on one
  // doc over the same connection, it isn't a second network round trip.
  useEffect(() => {
    if (!activeGroupId) {
      // Clearing before (re)subscribing / when no group is active, not
      // reacting to activeGroup itself.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setActiveGroup(null);
      return;
    }
    return subscribeGroup(
      activeGroupId,
      (group) => setActiveGroup(group),
      (err) => console.error("Failed to load group:", err)
    );
  }, [activeGroupId]);

  useEffect(() => {
    if (!myUid) return;
    return subscribeBlockedUserIds(myUid, (ids) => setMyBlockedIds(new Set(ids)));
  }, [myUid]);

  useEffect(() => {
    if (!myUid) return;
    return subscribeLiveSupportConfig(
      (config) => setSupportUid(config.supportUid),
      (err) => console.error("Failed to load live support config:", err)
    );
  }, [myUid]);

  // The peer side of the bidirectional block check — only needs to track
  // whoever the active conversation is with.
  useEffect(() => {
    if (!activePeer?.uid) {
      // Clearing before (re)subscribing, not reacting to peerBlockedIds itself.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPeerBlockedIds(new Set());
      return;
    }
    return subscribeBlockedUserIds(activePeer.uid, (ids) => setPeerBlockedIds(new Set(ids)));
  }, [activePeer?.uid]);

  // Resolves and caches the other participant's live profile for every room
  // as it shows up, so the list renders a name/avatar without depending on
  // the room doc's cached sendTo/createdByName fields (which represent
  // whichever side created the room, not necessarily the current viewer).
  useEffect(() => {
    if (!myUid) return;
    const missing = rooms
      .map((room) => otherParticipant(room, myUid))
      .filter((uid): uid is string => uid !== null && !peers.has(uid));
    if (missing.length === 0) return;
    let cancelled = false;
    Promise.all(missing.map((uid) => fetchChatPeer(uid))).then((fetched) => {
      if (cancelled) return;
      setPeers((prev) => {
        const next = new Map(prev);
        fetched.forEach((peer) => next.set(peer.uid, peer));
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [rooms, myUid, peers]);

  // Toasts (top-right, distinct from the app-wide top-center default) when a
  // room's lastMessage moves forward from someone other than me, unless it's
  // the conversation currently open — that one's new message is already
  // visible in the transcript. Skipped on the very first snapshot so opening
  // the page doesn't toast for every existing conversation at once.
  const seenLastMessageAtRef = useRef<Map<string, number> | null>(null);
  // Resetting whenever a fresh rooms subscription starts (uid change or
  // remount), so a re-login doesn't reuse a stale baseline from a previous
  // session/account.
  useEffect(() => {
    seenLastMessageAtRef.current = null;
  }, [myUid]);
  useEffect(() => {
    // `rooms` starts as [] before subscribeChatRooms's first snapshot
    // resolves — waiting for `loading` to clear ensures the baseline below
    // is captured from the real initial list, not that placeholder empty
    // one (which would otherwise make every already-existing room's last
    // message look "new" the moment real data arrives).
    if (!myUid || loading) return;
    const seen = seenLastMessageAtRef.current;
    if (!seen) {
      seenLastMessageAtRef.current = new Map(rooms.map((room) => [room.id, room.lastMessageAt?.getTime() ?? 0]));
      return;
    }
    rooms.forEach((room) => {
      const current = room.lastMessageAt?.getTime() ?? 0;
      const previous = seen.get(room.id) ?? 0;
      seen.set(room.id, current);
      if (current <= previous) return;
      if (room.lastMessageSenderId === myUid) return;
      if (room.id === activeRoomId) return;
      const otherUid = otherParticipant(room, myUid);
      const peer = otherUid ? peers.get(otherUid) : undefined;
      const peerName = peer?.name || "New message";
      toast(
        <div className="flex items-center gap-2.5">
          <Avatar className="size-8 shrink-0">
            {peer?.photoUrl && <AvatarImage src={peer.photoUrl} alt={peerName} />}
            <AvatarFallback>{initials(peerName)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-medium tracking-wide text-muted uppercase">New Message</p>
              <span className="shrink-0 text-[10px] text-muted">{timeLabel(room.lastMessageAt)}</span>
            </div>
            <p className="truncate text-sm font-medium text-ink">{peerName}</p>
            <p className="truncate text-xs text-muted">{room.lastMessage}</p>
          </div>
        </div>,
        { position: "top-right" }
      );
    });
  }, [rooms, myUid, activeRoomId, peers, loading]);

  // Arriving via a "Message" link elsewhere in the site (e.g. the Favorites
  // page, ?peer=<uid>) — opens straight into that conversation the same way
  // handleSelectRoom/handleStartChat do (cache lookup, else fetchChatPeer),
  // without creating a room doc: that still only happens lazily on first
  // send (see sendDirectMessage).
  // Only ever auto-opens a given peerParam once per mount — without this
  // guard, picking a different conversation afterward (handleSelectRoom)
  // changes activePeer, which re-triggers this effect since it's a dep;
  // the stale ?peer= (never cleared from the URL) would then re-match
  // "not yet opened" and snap the view straight back to it. Most visible
  // via the Giggre Support bubble (?peer=<supportUid>): open support, then
  // click any other conversation — it used to bounce back to Support.
  const appliedPeerParamRef = useRef<string | null>(null);
  useEffect(() => {
    if (!peerParam || !myUid || peerParam === myUid) return;
    if (appliedPeerParamRef.current === peerParam) return;
    if (activePeer?.uid === peerParam) {
      appliedPeerParamRef.current = peerParam;
      return;
    }
    let cancelled = false;
    const cached = peers.get(peerParam);
    (cached ? Promise.resolve(cached) : fetchChatPeer(peerParam)).then((peer) => {
      if (!cancelled) {
        appliedPeerParamRef.current = peerParam;
        setActivePeer(peer);
        setSelectedRoomId(null);
        setActiveGroupId(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [peerParam, myUid, peers, activePeer]);

  useEffect(() => {
    // Fresh room: reset pagination state and drop any previous room's
    // history before (re)subscribing.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOlderMessages([]);
    setHasMoreOlder(true);
    if (!activeRoomId || !roomExists) {
      setLiveMessages([]);
      return;
    }
    setMessagesLoading(true);
    const unsubscribe = subscribeMessages(
      activeRoomId,
      (fetched) => {
        setLiveMessages(fetched);
        setMessagesLoading(false);
      },
      (err) => {
        console.error("Failed to load messages:", err);
        setMessagesLoading(false);
      }
    );
    return unsubscribe;
  }, [activeRoomId, roomExists]);

  const messages = useMemo(() => {
    // liveMessages first: for any id present in both (the live window and
    // the paginated history can overlap), the reactive live copy must win
    // over the older static one-time-fetched copy, or edits like delete
    // never show up until a full refetch.
    const seen = new Set<string>();
    const combined = [...liveMessages, ...olderMessages].filter((m) => {
      if (seen.has(m.id)) return false;
      seen.add(m.id);
      return true;
    });
    combined.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return combined;
  }, [olderMessages, liveMessages]);

  // Marks the peer's messages as seen whenever the thread is open and the
  // message list changes — cheap (only queries unseen docs, no-ops if none).
  useEffect(() => {
    if (!activeRoomId || !activePeer || !roomExists) return;
    markRoomMessagesSeen(activeRoomId, activePeer.uid).catch((err) =>
      console.error("Failed to mark messages seen:", err)
    );
  }, [activeRoomId, activePeer, roomExists, liveMessages]);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const olderLoadAdjustRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);

  // Scrolls to the newest message on room switch or a real-time update —
  // deliberately keyed on liveMessages (not the combined `messages`), so
  // loading older history via handleLoadOlder never yanks the view back
  // down; that case is instead handled by the layout effect below, which
  // restores the pre-load scroll position.
  useEffect(() => {
    if (olderLoadAdjustRef.current) return;
    messagesEndRef.current?.scrollIntoView({ block: "end" });
  }, [activeRoomId, liveMessages]);

  // After older messages are prepended, the container's scrollHeight grows
  // and the browser keeps scrollTop unchanged — visually that jumps the
  // view further down into what's now "older" content. Restore the user's
  // original view by shifting scrollTop by exactly how much taller the
  // content became.
  useLayoutEffect(() => {
    const adjust = olderLoadAdjustRef.current;
    const container = messagesContainerRef.current;
    if (!adjust || !container) return;
    container.scrollTop = adjust.scrollTop + (container.scrollHeight - adjust.scrollHeight);
    olderLoadAdjustRef.current = null;
  }, [olderMessages]);

  async function handleLoadOlder() {
    if (!activeRoomId || loadingOlder || !hasMoreOlder || messages.length === 0) return;
    const container = messagesContainerRef.current;
    setLoadingOlder(true);
    try {
      const oldest = messages[0].createdAt;
      const fetched = await fetchOlderMessages(activeRoomId, oldest);
      if (fetched.length === 0) {
        setHasMoreOlder(false);
        return;
      }
      if (container) {
        olderLoadAdjustRef.current = { scrollHeight: container.scrollHeight, scrollTop: container.scrollTop };
      }
      setOlderMessages((prev) => [...fetched, ...prev]);
      if (fetched.length < OLDER_MESSAGES_PAGE_SIZE) setHasMoreOlder(false);
    } catch (err) {
      console.error("Failed to load older messages:", err);
    } finally {
      setLoadingOlder(false);
    }
  }

  function handleMessagesScroll(e: React.UIEvent<HTMLDivElement>) {
    if (e.currentTarget.scrollTop <= SCROLL_TOP_THRESHOLD) handleLoadOlder();
  }

  const filteredRooms = useMemo(() => {
    if (!myUid) return mainRooms;
    const q = search.trim().toLowerCase();
    if (!q) return mainRooms;
    return mainRooms.filter((room) => {
      const otherUid = otherParticipant(room, myUid);
      const name = otherUid ? (peers.get(otherUid)?.name ?? "") : "";
      return name.toLowerCase().includes(q);
    });
  }, [mainRooms, search, peers, myUid]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((g) => g.name.toLowerCase().includes(q));
  }, [groups, search]);

  // Groups (group_chats) are listed together with the one-to-one rooms —
  // mirrors home_chat.dart's merge: concatenated then re-sorted purely by
  // lastMessageAt, true interleaving rather than grouped by type.
  type ChatListItem = { kind: "dm"; room: ChatRoom } | { kind: "group"; group: GroupChat };
  const combinedItems = useMemo(() => {
    const items: ChatListItem[] = [
      ...filteredRooms.map((room): ChatListItem => ({ kind: "dm", room })),
      ...filteredGroups.map((group): ChatListItem => ({ kind: "group", group })),
    ];
    items.sort((a, b) => {
      const at = (a.kind === "dm" ? a.room.lastMessageAt : a.group.lastMessageAt)?.getTime() ?? 0;
      const bt = (b.kind === "dm" ? b.room.lastMessageAt : b.group.lastMessageAt)?.getTime() ?? 0;
      return bt - at;
    });
    return items;
  }, [filteredRooms, filteredGroups]);

  async function handleSelectRoom(room: ChatRoom) {
    if (!myUid) return;
    const otherUid = otherParticipant(room, myUid);
    if (!otherUid) return;
    const cached = peers.get(otherUid);
    setActivePeer(cached ?? (await fetchChatPeer(otherUid)));
    setSelectedRoomId(room.id);
    setActiveGroupId(null);
  }

  function handleSelectGroup(group: GroupChat) {
    setActiveGroupId(group.id);
    setActivePeer(null);
    setSelectedRoomId(null);
  }

  // "Start a conversation" only picks from favorites, not a full user
  // search — reloaded each time the popover opens so a favorite added
  // elsewhere shows up without a page refresh.
  useEffect(() => {
    if (!newChatOpen || !myUid) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoadingFavorites(true);
    fetchFavoriteWorkers(myUid)
      .then((results) => {
        if (!cancelled) setFavoriteWorkers(results);
      })
      .catch((err) => {
        console.error("Failed to load favorites:", err);
        if (!cancelled) setFavoriteWorkers([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingFavorites(false);
      });
    return () => {
      cancelled = true;
    };
  }, [newChatOpen, myUid]);

  const newChatResults = useMemo(() => {
    const q = newChatQuery.trim().toLowerCase();
    if (!q) return favoriteWorkers;
    return favoriteWorkers.filter((u) => u.name.toLowerCase().includes(q));
  }, [favoriteWorkers, newChatQuery]);

  // Full user search (user_search_screen.dart) — runs alongside the
  // favorites list once the query is 2+ characters, debounced the same
  // 300ms as the app. Favorites already shown above don't need to repeat
  // here, so they're excluded from the results.
  useEffect(() => {
    if (!newChatOpen || !myUid || newChatQuery.trim().length < 2) {
      // Clearing stale results for a closed/too-short query, not reacting
      // to searchResults itself.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSearchResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      setSearching(true);
      const favoriteIds = new Set(favoriteWorkers.map((f) => f.uid));
      searchUsers(myUid, newChatQuery, favoriteIds)
        .then((results) => {
          if (!cancelled) setSearchResults(results);
        })
        .catch((err) => {
          console.error("Failed to search users:", err);
          if (!cancelled) setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [newChatOpen, myUid, newChatQuery, favoriteWorkers]);

  function handleStartChat(found: WorkerLookupResult) {
    const peer: ChatPeer = { uid: found.uid, name: found.name, photoUrl: found.photoUrl };
    setPeers((prev) => new Map(prev).set(peer.uid, peer));
    setActivePeer(peer);
    setSelectedRoomId(null);
    setActiveGroupId(null);
    setNewChatOpen(false);
    setNewChatQuery("");
  }

  // A search result (not already a favorite) can't be messaged by a
  // client-side room write — firestore.rules only allows that for the
  // favorite-worker path — so this goes through startDirectChat, which
  // creates the room (as an open chat or a message request, server-decided)
  // before the normal composer/send flow takes over.
  async function handleStartSearchChat(result: UserSearchResult) {
    if (!myUid || startingChatUid) return;
    setStartingChatUid(result.uid);
    try {
      const { roomId, peerName } = await startDirectChat(result.uid);
      const peer: ChatPeer = { uid: result.uid, name: peerName || result.name, photoUrl: result.photoUrl };
      setPeers((prev) => new Map(prev).set(peer.uid, peer));
      setActivePeer(peer);
      setSelectedRoomId(roomId);
      setActiveGroupId(null);
      setNewChatOpen(false);
      setNewChatQuery("");
    } catch (err) {
      console.error("Failed to start chat:", err);
      const message = (err as { message?: string })?.message || "Couldn't start that conversation. Please try again.";
      toast.error(message);
    } finally {
      setStartingChatUid(null);
    }
  }

  async function handleSelectRequestRoom(room: ChatRoom) {
    if (!myUid) return;
    const otherUid = otherParticipant(room, myUid);
    if (!otherUid) return;
    const cached = peers.get(otherUid);
    setActivePeer(cached ?? (await fetchChatPeer(otherUid)));
    setSelectedRoomId(room.id);
    setActiveGroupId(null);
    setRequestsView(false);
  }

  async function handleRespondToRequest(accept: boolean) {
    if (!activeRoomId) return;
    try {
      await respondToMessageRequest(activeRoomId, accept);
    } catch (err) {
      console.error("Failed to respond to message request:", err);
      toast.error("Couldn't do that. Please try again.");
    }
  }

  // `quickReply` bypasses the composer entirely (used by the quick-reply
  // chips below) — the composer's own draft text is left alone either way,
  // so tapping a chip never clobbers something the user was mid-typing.
  async function handleSend(quickReply?: string) {
    const text = (quickReply ?? messageText).trim();
    if (!text || !myUid || !activePeer || !activeRoomId || requestComposerDisabled) return;
    // Mirrors chat.dart's _sendMessage: checked before clearing the composer,
    // so a blocked message stays in the input for the user to revise.
    if (await containsBlockedContent(text)) {
      toast.error(CONTENT_REJECTION_MESSAGE);
      return;
    }
    setSending(true);
    if (!quickReply) setMessageText("");
    try {
      await sendDirectMessage({
        roomId: activeRoomId,
        senderId: myUid,
        senderName: myName,
        text,
        peerUid: activePeer.uid,
        peerName: activePeer.name,
      });
    } catch (err) {
      console.error("Failed to send message:", err);
      toast.error("Couldn't send that message. Please try again.");
      if (!quickReply) setMessageText(text);
    } finally {
      setSending(false);
    }
  }

  // Available to both roles — see the `location` field comment on
  // ChatMessage in chat.ts. A one-time reading, not a subscription, so
  // there's nothing to clean up afterward.
  function handleShareLocation() {
    if (!myUid || !activePeer || !activeRoomId || sharingLocation) return;
    if (!navigator.geolocation) {
      toast.error("Location isn't available on this device.");
      return;
    }
    setSharingLocation(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          await sendLocationMessage({
            roomId: activeRoomId,
            senderId: myUid,
            senderName: myName,
            peerUid: activePeer.uid,
            peerName: activePeer.name,
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          });
        } catch (err) {
          console.error("Failed to share location:", err);
          toast.error("Couldn't share your location. Please try again.");
        } finally {
          setSharingLocation(false);
        }
      },
      (err) => {
        console.error("Geolocation error:", err);
        toast.error(
          err.code === err.PERMISSION_DENIED ? "Location permission denied." : "Couldn't get your location."
        );
        setSharingLocation(false);
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  }

  // Available to both roles — see the `attachment` field comment on
  // ChatMessage in chat.ts. One file at a time; the size cap is enforced
  // again inside sendAttachmentMessage, but checking here first avoids an
  // upload attempt that's going to be rejected anyway.
  async function handleAttachmentSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !myUid || !activePeer || !activeRoomId || uploadingAttachment) return;
    const maxBytes = ATTACHMENT_MAX_BYTES[attachmentTypeForFile(file)];
    if (file.size > maxBytes) {
      toast.error(`That file is too large — the limit is ${Math.round(maxBytes / (1024 * 1024))}MB.`);
      return;
    }
    setUploadingAttachment(true);
    try {
      await sendAttachmentMessage({
        roomId: activeRoomId,
        senderId: myUid,
        senderName: myName,
        peerUid: activePeer.uid,
        peerName: activePeer.name,
        file,
      });
    } catch (err) {
      console.error("Failed to send attachment:", err);
      toast.error(err instanceof Error ? err.message : "Couldn't send that attachment. Please try again.");
    } finally {
      setUploadingAttachment(false);
    }
  }

  function closeBlockDialog(open: boolean) {
    setBlockDialogOpen(open);
    if (!open) setBlockDone(false);
  }

  // Mirrors _toggleBlockUser in chat.dart — writes only to the acting user's
  // own doc; the peer's doc is never touched either way.
  async function handleToggleBlock() {
    if (!myUid || !activePeer || blockSubmitting) return;
    setBlockSubmitting(true);
    try {
      if (isBlocked) {
        await unblockUser(myUid, activePeer.uid);
      } else {
        await blockUser(myUid, activePeer.uid);
      }
      setBlockDone(true);
    } catch (err) {
      console.error("Failed to update block status:", err);
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBlockSubmitting(false);
    }
  }

  function closeReportDialog(open: boolean) {
    setReportOpen(open);
    if (!open) {
      setReportReason(null);
      setReportDetails("");
      setReportSubmitted(false);
    }
  }

  async function handleSubmitReport() {
    if (!myUid || !activePeer || !reportReason || reportSubmitting) return;
    setReportSubmitting(true);
    try {
      await submitReport({
        contentType: "user",
        contentId: activePeer.uid,
        contentSnapshot: "",
        surface: "chat",
        reporterId: myUid,
        reportedUserId: activePeer.uid,
        reportedUserName: activePeer.name,
        reason: reportReason,
        details: reportDetails.trim(),
      });
      setReportSubmitted(true);
    } catch (err) {
      console.error("Failed to submit report:", err);
      toast.error("Couldn't submit this report. Please try again.");
    } finally {
      setReportSubmitting(false);
    }
  }

  async function handleDeleteMessage() {
    if (!activeRoomId || !deleteTarget || deletingMessage) return;
    if (!withinDeleteWindow(deleteTarget.createdAt)) {
      toast.error("You can only delete a message within 2 minutes of sending it.");
      setDeleteTarget(null);
      return;
    }
    setDeletingMessage(true);
    const deletedId = deleteTarget.id;
    try {
      await deleteMessage(activeRoomId, deletedId);
      // Optimistic local update — a message loaded via the one-time
      // fetchOlderMessages page has no listener on it, so without this it
      // wouldn't show as removed until the thread is reopened. Applied to
      // both lists since we don't know up front which one holds it.
      const markDeleted = (list: ChatMessage[]) =>
        list.map((m) => (m.id === deletedId ? { ...m, isDeleted: true } : m));
      setLiveMessages(markDeleted);
      setOlderMessages(markDeleted);
      setDeleteTarget(null);
    } catch (err) {
      console.error("Failed to delete message:", err);
      toast.error("Couldn't delete this message. Please try again.");
    } finally {
      setDeletingMessage(false);
    }
  }

  return (
    <>
    <div className="flex h-[calc(100svh-var(--header-height))] min-h-0 flex-col overflow-hidden p-4">
      <div className="mb-4 shrink-0">
        <TitlePage title="Chat" description="Message hosts and workers about your gigs" />
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-hairline">
        <div className="flex min-h-0 w-full max-w-xs shrink-0 flex-col border-r border-hairline">
          {requestsView ? (
            <div className="flex items-center gap-2 border-b border-hairline p-3">
              <Button variant="ghost" size="icon-sm" aria-label="Back to chats" onClick={() => setRequestsView(false)}>
                <ArrowLeft className="size-4" />
              </Button>
              <p className="flex-1 text-sm font-semibold text-ink">Message requests</p>
            </div>
          ) : (
            <div className="flex items-center gap-2 border-b border-hairline p-3">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" className="pl-8" />
              </div>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="New group"
                onClick={() => setCreateGroupOpen(true)}
              >
                <UsersRound className="size-4" />
              </Button>
              <Popover open={newChatOpen} onOpenChange={setNewChatOpen}>
                <PopoverTrigger render={<Button variant="outline" size="icon-sm" aria-label="New chat" />}>
                  <Plus className="size-4" />
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72">
                  <div className="space-y-2 p-2">
                    <p className="text-xs font-medium text-muted">Start a conversation</p>
                    <Input
                      autoFocus
                      value={newChatQuery}
                      onChange={(e) => setNewChatQuery(e.target.value)}
                      placeholder="Search people…"
                    />
                    <div className="max-h-80 space-y-0.5 overflow-y-auto">
                      {loadingFavorites ? (
                        <SkeletonRows count={3} />
                      ) : (
                        <>
                          {newChatResults.length > 0 && (
                            <>
                              {newChatQuery.trim() && (
                                <p className="px-1.5 pt-1 text-[10px] font-medium tracking-wide text-muted uppercase">Favorites</p>
                              )}
                              {newChatResults.map((user) => (
                                <button
                                  key={user.uid}
                                  type="button"
                                  onClick={() => handleStartChat(user)}
                                  className="flex w-full items-center gap-2 rounded-md p-1.5 text-left text-sm hover:bg-accent"
                                >
                                  <Avatar className="size-7 shrink-0">
                                    {user.photoUrl && <AvatarImage src={user.photoUrl} alt={user.name} />}
                                    <AvatarFallback>{initials(user.name)}</AvatarFallback>
                                  </Avatar>
                                  <span className="truncate">{user.name}</span>
                                </button>
                              ))}
                            </>
                          )}
                          {newChatQuery.trim().length >= 2 && (
                            <>
                              <p className="px-1.5 pt-2 text-[10px] font-medium tracking-wide text-muted uppercase">People on Giggre</p>
                              {searching ? (
                                <p className="p-2 text-center text-xs text-muted">Searching…</p>
                              ) : searchResults.length === 0 ? (
                                <p className="p-2 text-center text-xs text-muted">
                                  No one named &quot;{newChatQuery.trim()}&quot;. Check the spelling or try their first name.
                                </p>
                              ) : (
                                searchResults.map((result) => (
                                  <button
                                    key={result.uid}
                                    type="button"
                                    disabled={startingChatUid === result.uid}
                                    onClick={() => handleStartSearchChat(result)}
                                    className="flex w-full items-center gap-2 rounded-md p-1.5 text-left text-sm hover:bg-accent disabled:opacity-60"
                                  >
                                    <Avatar className="size-7 shrink-0">
                                      {result.photoUrl && <AvatarImage src={result.photoUrl} alt={result.name} />}
                                      <AvatarFallback>{initials(result.name)}</AvatarFallback>
                                    </Avatar>
                                    <span className="min-w-0 flex-1">
                                      <span className="flex items-center gap-1">
                                        <span className="truncate">{result.name}</span>
                                        {result.isVerified && <BadgeCheck className="size-3 shrink-0 text-worker" />}
                                      </span>
                                      <span className="block truncate text-[11px] text-muted">
                                        {userSearchRatingLine(result) ?? "No ratings yet"}
                                      </span>
                                    </span>
                                    {startingChatUid === result.uid && <Loader2 className="size-3.5 shrink-0 animate-spin text-muted" />}
                                  </button>
                                ))
                              )}
                            </>
                          )}
                          {newChatResults.length === 0 && newChatQuery.trim().length < 2 && (
                            <p className="p-2 text-center text-xs text-muted">No favorites yet. Type a name to find anyone on Giggre.</p>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          )}

          {!requestsView && requestRooms.length > 0 && (
            <button
              type="button"
              onClick={() => setRequestsView(true)}
              className="flex items-center gap-2.5 border-b border-hairline bg-worker-tint px-3 py-2.5 text-left transition-colors hover:bg-worker-tint/70"
            >
              <Inbox className="size-4 shrink-0 text-(--worker-text)" />
              <span className="flex-1 text-xs font-semibold text-(--worker-text)">
                {requestRooms.length === 1 ? "1 message request" : `${requestRooms.length} message requests`}
              </span>
            </button>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto">
            {requestsView ? (
              requestRooms.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                  <Inbox className="size-8 text-muted" />
                  <p className="text-sm font-medium text-ink">No message requests</p>
                  <p className="text-xs text-muted">When someone you haven&apos;t worked with messages you, it shows up here first.</p>
                </div>
              ) : (
                requestRooms.map((room) => {
                  const otherUid = myUid ? otherParticipant(room, myUid) : null;
                  return (
                    <ChatRoomRow
                      key={room.id}
                      room={room}
                      myUid={myUid ?? ""}
                      peer={otherUid ? peers.get(otherUid) : undefined}
                      active={activeRoomId === room.id}
                      onSelect={() => handleSelectRequestRoom(room)}
                    />
                  );
                })
              )
            ) : loading ? (
              <div className="space-y-2 p-3">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : error ? (
              <p className="p-4 text-center text-sm text-destructive">{error}</p>
            ) : combinedItems.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                <MessageCircle className="size-8 text-muted" />
                <p className="text-sm font-medium text-ink">No conversations yet</p>
                <p className="text-xs text-muted">Start a new chat with the + button above.</p>
              </div>
            ) : (
              combinedItems.map((item) => {
                if (item.kind === "group") {
                  return (
                    <GroupRoomRow
                      key={`group-${item.group.id}`}
                      group={item.group}
                      myUid={myUid ?? ""}
                      active={activeGroupId === item.group.id}
                      onSelect={() => handleSelectGroup(item.group)}
                    />
                  );
                }
                const room = item.room;
                const otherUid = myUid ? otherParticipant(room, myUid) : null;
                return (
                  <ChatRoomRow
                    key={room.id}
                    room={room}
                    myUid={myUid ?? ""}
                    peer={otherUid ? peers.get(otherUid) : undefined}
                    active={activeRoomId === room.id}
                    onSelect={() => handleSelectRoom(room)}
                  />
                );
              })
            )}
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col">
          {activeGroupId ? (
            <GroupChatThread
              key={activeGroupId}
              groupId={activeGroupId}
              myUid={myUid ?? ""}
              myName={myName}
              myPhotoUrl={profile?.photoUrl}
              role={role}
              onOpenInfo={() => setGroupInfoOpen(true)}
            />
          ) : !activePeer ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
              <MessageCircle className="size-10 text-muted" />
              <p className="text-sm font-medium text-ink">Select a conversation</p>
              <p className="max-w-xs text-xs text-muted">
                Choose a conversation from the list, or start a new one, to begin chatting.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3 border-b border-hairline p-3">
                <Avatar className="size-9">
                  {activePeer.photoUrl && <AvatarImage src={activePeer.photoUrl} alt={activePeer.name} />}
                  <AvatarFallback>{initials(activePeer.name)}</AvatarFallback>
                </Avatar>
                <p className="flex-1 text-sm font-semibold text-ink">{activePeer.name}</p>
                {activePeer.uid !== supportUid && (
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Conversation actions" />}>
                      <MoreVertical className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setReportOpen(true)}>
                        <Flag className="size-3.5 text-orange-500" />
                        Report user
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setBlockDialogOpen(true)}>
                        <Ban className="size-3.5 text-red-500" />
                        {isBlocked ? "Unblock user" : "Block user"}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>

              <div
                ref={messagesContainerRef}
                onScroll={handleMessagesScroll}
                className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
              >
                {messagesLoading ? (
                  <SkeletonBubbles />
                ) : messages.length === 0 ? (
                  isSupportChat ? (
                    <SupportIntro name={myName} />
                  ) : (
                    <p className="text-center text-xs text-muted">No messages yet — say hello!</p>
                  )
                ) : (
                  <>
                    {/* Always first in a support chat, even with history: older
                        pages load in below it, so it stays at the very top. */}
                    {isSupportChat && <SupportIntro name={myName} />}
                    {loadingOlder && (
                      <SkeletonBubbles count={2} />
                    )}
                    {messages.map((message, index) => {
                      const mine = message.senderId === myUid;
                      const avatarName = mine ? myName : activePeer.name;
                      const avatarPhotoUrl = mine ? profile?.photoUrl : activePeer.photoUrl;
                      const canDelete = mine && !message.isDeleted && withinDeleteWindow(message.createdAt);
                      const showDateDivider = !isSameDay(messages[index - 1]?.createdAt ?? null, message.createdAt);
                      return (
                        <Fragment key={message.id}>
                          {showDateDivider && (
                            <div className="flex justify-center py-1">
                              <span className="rounded-full bg-muted/15 px-3 py-1 text-[11px] font-medium text-muted-foreground">
                                {dayDividerLabel(message.createdAt)}
                              </span>
                            </div>
                          )}
                          <Message align={mine ? "end" : "start"}>
                          <MessageAvatar>
                            <Avatar className="size-8">
                              {avatarPhotoUrl && <AvatarImage src={avatarPhotoUrl} alt={avatarName} />}
                              <AvatarFallback>{initials(avatarName)}</AvatarFallback>
                            </Avatar>
                          </MessageAvatar>
                          <MessageContent>
                            <div
                              className={cn(
                                "group/bubble flex max-w-[75%] items-center gap-1.5",
                                mine ? "self-end flex-row-reverse" : "self-start"
                              )}
                            >
                              <div
                                className={cn(
                                  "min-w-0 rounded-2xl px-3 py-2 text-sm",
                                  message.isDeleted
                                    ? "border border-hairline bg-muted/40 text-muted"
                                    : mine
                                      ? "bg-worker text-white"
                                      : "border border-hairline bg-card text-ink"
                                )}
                              >
                                {message.isDeleted ? (
                                  <p className="text-xs italic">Message has been removed</p>
                                ) : message.location ? (
                                  <div className="w-56 space-y-1.5">
                                    <GigLocationMap location={message.location} />
                                    <p className={cn("text-xs leading-snug", mine ? "text-white/90" : "text-muted-foreground")}>
                                      {message.location.address || "Address unavailable"}
                                    </p>
                                    <a
                                      href={`https://www.google.com/maps?q=${message.location.lat},${message.location.lng}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className={cn(
                                        "flex items-center gap-1 text-xs font-medium underline underline-offset-2",
                                        mine ? "text-white" : "text-worker"
                                      )}
                                    >
                                      <MapPin className="size-3" />
                                      Open in Google Maps
                                    </a>
                                  </div>
                                ) : message.attachment?.type === "image" ? (
                                  <a href={message.attachment.url} target="_blank" rel="noopener noreferrer">
                                    {/* eslint-disable-next-line @next/next/no-img-element -- external Firebase Storage URL, not a static asset next/image can optimize */}
                                    <img
                                      src={message.attachment.url}
                                      alt={message.attachment.name || "Shared photo"}
                                      className="max-h-64 w-full rounded-lg object-cover"
                                    />
                                  </a>
                                ) : message.attachment?.type === "video" ? (
                                  <video src={message.attachment.url} controls className="max-h-64 w-56 rounded-lg" />
                                ) : message.attachment ? (
                                  <a
                                    href={message.attachment.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={cn(
                                      "flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium underline underline-offset-2",
                                      mine ? "border-white/30 text-white" : "border-hairline text-worker"
                                    )}
                                  >
                                    <FileIcon className="size-4 shrink-0" />
                                    <span className="truncate">{message.attachment.name || "Download file"}</span>
                                  </a>
                                ) : (
                                  <p className="whitespace-pre-line">{message.text}</p>
                                )}
                              </div>
                              {canDelete && (
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  className="shrink-0 text-muted opacity-0 transition-opacity group-hover/bubble:opacity-100 hover:text-destructive"
                                  aria-label="Delete message"
                                  onClick={() => setDeleteTarget(message)}
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              )}
                            </div>
                            <MessageFooter className={cn("gap-1 text-muted", mine && "justify-end")}>
                              <span>{timeLabel(message.createdAt)}</span>
                              {mine && message.hasSeenByPeer && <CheckCheck className="size-3" aria-label="Seen" />}
                            </MessageFooter>
                          </MessageContent>
                          </Message>
                        </Fragment>
                      );
                    })}
                  </>
                )}
                <div ref={messagesEndRef} />
              </div>

              {chatDisabled ? (
                <div className="flex items-center gap-2 border-t border-hairline bg-muted/50 p-3 text-sm text-muted-foreground">
                  <Ban className="size-4 shrink-0 text-red-400" />
                  {isBlocked ? (
                    <>
                      <span className="flex-1">You&apos;ve blocked this user.</span>
                      <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setBlockDialogOpen(true)}>
                        Unblock
                      </Button>
                    </>
                  ) : (
                    <span>This user has blocked you.</span>
                  )}
                </div>
              ) : showRequestBar ? (
                // chat.dart's _requestBar — replaces the composer entirely
                // while a request addressed to me is pending or declined.
                <div className="border-t border-hairline p-3">
                  {requestPending ? (
                    <>
                      <p className="mb-2 text-sm text-ink">
                        <span className="font-semibold">{activePeer.name}</span> wants to message you. Accept to reply, or decline.
                      </p>
                      <div className="flex gap-2">
                        <Button variant="outline" className="flex-1" onClick={() => handleRespondToRequest(false)}>
                          <X className="size-4" />
                          Decline
                        </Button>
                        <Button className="flex-1" onClick={() => handleRespondToRequest(true)}>
                          <Check className="size-4" />
                          Accept
                        </Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="mb-2 text-sm text-muted">You declined this message request.</p>
                      <Button className="w-full" onClick={() => handleRespondToRequest(true)}>
                        <Check className="size-4" />
                        Accept
                      </Button>
                    </>
                  )}
                </div>
              ) : askerBlockedByDecline ? (
                <div className="flex items-center gap-2 border-t border-hairline bg-muted/50 p-3 text-sm text-muted-foreground">
                  <Ban className="size-4 shrink-0 text-red-400" />
                  <span>{activePeer.name} isn&apos;t accepting messages from you.</span>
                </div>
              ) : (
                <>
                  {askerRequestPending && (
                    <p className="border-t border-hairline bg-worker-tint/40 px-3 pt-2 pb-1 text-[11px] text-(--worker-text)">
                      Message request sent. {activePeer.name} will see your messages once they accept.
                    </p>
                  )}
                  <div className={cn("flex items-center gap-2 p-3", !askerRequestPending && "border-t border-hairline")}>
                    {role && (
                      <Popover open={quickRepliesOpen} onOpenChange={setQuickRepliesOpen}>
                        <PopoverTrigger render={<Button type="button" variant="outline" size="icon" aria-label="Quick messages" />}>
                          <Zap className="size-4" />
                        </PopoverTrigger>
                        <PopoverContent align="start" className="w-72">
                          <div className="flex flex-wrap gap-1.5 p-1">
                            {QUICK_REPLIES.map((phrase) => (
                              <button
                                key={phrase}
                                type="button"
                                disabled={sending}
                                onClick={() => {
                                  handleSend(phrase);
                                  setQuickRepliesOpen(false);
                                }}
                                className="shrink-0 rounded-full border border-hairline px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-ink disabled:opacity-50"
                              >
                                {phrase}
                              </button>
                            ))}
                          </div>
                        </PopoverContent>
                      </Popover>
                    )}
                    {role && (
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        disabled={sharingLocation}
                        onClick={handleShareLocation}
                        aria-label="Share location"
                      >
                        {sharingLocation ? <Loader2 className="size-4 animate-spin" /> : <MapPin className="size-4" />}
                      </Button>
                    )}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.zip"
                      className="hidden"
                      onChange={handleAttachmentSelected}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      disabled={uploadingAttachment}
                      onClick={() => fileInputRef.current?.click()}
                      aria-label="Attach file"
                    >
                      {uploadingAttachment ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
                    </Button>
                    <Input
                      value={messageText}
                      onChange={(e) => setMessageText(e.target.value)}
                      placeholder="Send message…"
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          handleSend();
                        }
                      }}
                    />
                    <Button size="icon" disabled={sending || !messageText.trim()} onClick={() => handleSend()} aria-label="Send">
                      <Send className="size-4" />
                    </Button>
                  </div>
                </>
              )}

              {!chatDisabled && (
                <p className="px-3 pb-2 text-[11px] text-muted-foreground">
                  You can only delete a message you sent within 2 minutes of sending it — after that, it&apos;s permanent.
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>

    <CreateGroupDialog
      open={createGroupOpen}
      myUid={myUid ?? ""}
      onOpenChange={setCreateGroupOpen}
      onCreated={(groupId) => {
        setActiveGroupId(groupId);
        setActivePeer(null);
        setSelectedRoomId(null);
      }}
    />

    <GroupInfoDialog
      open={groupInfoOpen}
      onOpenChange={setGroupInfoOpen}
      group={activeGroup}
      myUid={myUid ?? ""}
      onGone={() => {
        setActiveGroupId(null);
        setGroupInfoOpen(false);
      }}
      onMessagePerson={(uid, name, photoUrl) => {
        setGroupInfoOpen(false);
        setActiveGroupId(null);
        setPeers((prev) => new Map(prev).set(uid, { uid, name, photoUrl }));
        setActivePeer({ uid, name, photoUrl });
        setSelectedRoomId(null);
      }}
    />

    <Dialog open={blockDialogOpen} onOpenChange={closeBlockDialog}>
      <DialogContent>
        {blockDone ? (
          <>
            <DialogHeader>
              <DialogTitle>{isBlocked ? "User blocked" : "User unblocked"}</DialogTitle>
              <DialogDescription>
                {isBlocked
                  ? `${activePeer?.name} has been blocked. You won't see their content anymore, and they can't message you.`
                  : `You'll be able to message ${activePeer?.name} again.`}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button onClick={() => closeBlockDialog(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{isBlocked ? `Unblock ${activePeer?.name}?` : `Block ${activePeer?.name}?`}</DialogTitle>
              <DialogDescription>
                {isBlocked
                  ? "You'll be able to message each other again."
                  : "Neither of you will be able to send messages to each other. You can undo this anytime."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => closeBlockDialog(false)} disabled={blockSubmitting}>
                Cancel
              </Button>
              <Button
                variant={isBlocked ? "default" : "destructive"}
                disabled={blockSubmitting}
                onClick={handleToggleBlock}
              >
                {blockSubmitting ? "Please wait…" : isBlocked ? "Unblock user" : "Block user"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>

    <Dialog open={reportOpen} onOpenChange={closeReportDialog}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Report {activePeer?.name}</DialogTitle>
          <DialogDescription>Tell us what&apos;s wrong. Reports are confidential.</DialogDescription>
        </DialogHeader>

        {reportSubmitted ? (
          <p className="text-sm text-ink">Report received. Our team will review and resolve this within 24 hours.</p>
        ) : (
          <>
            <div className="space-y-1.5">
              {REPORT_REASONS.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() => setReportReason(reason)}
                  className={cn(
                    "flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                    reportReason === reason ? "border-worker bg-worker-tint text-ink" : "border-hairline hover:bg-mist"
                  )}
                >
                  {reason}
                  {reportReason === reason && <Check className="size-4 text-(--worker-text)" />}
                </button>
              ))}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="chat-report-details">Additional details (optional)</Label>
              <Textarea
                id="chat-report-details"
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                rows={3}
                placeholder="Add any extra context…"
              />
            </div>
          </>
        )}

        <DialogFooter>
          {reportSubmitted ? (
            <Button onClick={() => closeReportDialog(false)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => closeReportDialog(false)} disabled={reportSubmitting}>
                Cancel
              </Button>
              <Button disabled={!reportReason || reportSubmitting} onClick={handleSubmitReport}>
                {reportSubmitting ? "Submitting…" : "Submit report"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this message?</DialogTitle>
          <DialogDescription>
            It will be replaced with &quot;Message has been removed&quot; for both of you. This can&apos;t be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={deletingMessage}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={handleDeleteMessage} disabled={deletingMessage}>
            {deletingMessage ? "Deleting…" : "Delete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}
