"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Flag,
  Info,
  Loader2,
  MapPin,
  MessageCircle,
  MoreVertical,
  Paperclip,
  Send,
  Zap,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Message, MessageAvatar, MessageContent, MessageFooter } from "@/components/ui/message";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SkeletonBubbles } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import GigLocationMap from "@/app/app/host/my-gigs/components/GigLocationMap";
import { cn } from "@/lib/utils";
import { CONTENT_REJECTION_MESSAGE, containsBlockedContent } from "@/lib/content-filter";
import { REPORT_REASONS, submitReport } from "@/lib/reports";
import {
  fetchOlderGroupMessages,
  groupAvatarColor,
  groupInitials,
  markGroupRead,
  resolveGroupPeople,
  sendGroupImageMessage,
  sendGroupLocationMessage,
  sendGroupTextMessage,
  subscribeGroup,
  subscribeGroupMessages,
  OLDER_GROUP_MESSAGES_PAGE_SIZE,
  type GroupChat,
  type GroupMessage,
  type GroupPerson,
} from "@/lib/group-chat";

const SCROLL_TOP_THRESHOLD = 80;
const QUICK_REPLIES = [
  "On my way",
  "I've arrived",
  "Running a few minutes late",
  "On it!",
  "All done",
  "Thanks!",
  "Sounds good",
  "Let me know if anything changes",
];
const MARK_READ_DEBOUNCE_MS = 600;
// firestore.rules caps a group message's text at 4000 chars (not enforced
// for 1:1 chat, so this limit is group-specific) — checked client-side so a
// long paste fails with a clear message instead of a bare permission-denied.
const MAX_MESSAGE_LENGTH = 4000;

function initials(name: string) {
  return name.trim().slice(0, 2).toUpperCase() || "?";
}

function timeLabel(date: Date) {
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function calendarDiffDays(date: Date): number {
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
}

function dayDividerLabel(date: Date): string {
  const diffDays = calendarDiffDays(date);
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function isSameDay(a: Date | null, b: Date | null): boolean {
  if (!a || !b) return false;
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

interface GroupChatThreadProps {
  groupId: string;
  myUid: string;
  myName: string;
  myPhotoUrl?: string;
  role?: "host" | "worker";
  onOpenInfo: () => void;
}

// Group counterpart to the 1:1 thread in ChatPage.tsx — kept as its own
// component since the rendering differs enough (sender name/avatar shown
// once per run rather than on every bubble, system-message pills for
// membership/rename/etc. events, image-only attachments, no per-message
// delete) that reusing the 1:1 JSX directly would need more branching than
// just building it separately. Mirrors group_chat_screen.dart.
export default function GroupChatThread({ groupId, myUid, myName, myPhotoUrl, role, onOpenInfo }: GroupChatThreadProps) {
  const [group, setGroup] = useState<GroupChat | null | undefined>(undefined);
  const [people, setPeople] = useState<Map<string, GroupPerson>>(new Map());

  const [liveMessages, setLiveMessages] = useState<GroupMessage[]>([]);
  const [olderMessages, setOlderMessages] = useState<GroupMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMoreOlder, setHasMoreOlder] = useState(true);

  const [messageText, setMessageText] = useState("");
  const [sending, setSending] = useState(false);
  const [sharingLocation, setSharingLocation] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [quickRepliesOpen, setQuickRepliesOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [reportTarget, setReportTarget] = useState<GroupMessage | null>(null);
  const [reportReason, setReportReason] = useState<string | null>(null);
  const [reportDetails, setReportDetails] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportSubmitted, setReportSubmitted] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGroup(undefined);
    return subscribeGroup(
      groupId,
      (g) => setGroup(g),
      (err) => {
        console.error("Failed to load group:", err);
        setGroup(null);
      }
    );
  }, [groupId]);

  const iAmMember = !!group && group.participants.includes(myUid);

  useEffect(() => {
    if (!group) return;
    let cancelled = false;
    resolveGroupPeople(group.participants).then((map) => {
      if (!cancelled) setPeople(map);
    });
    return () => {
      cancelled = true;
    };
  }, [group]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOlderMessages([]);
    setHasMoreOlder(true);
    setMessagesLoading(true);
    return subscribeGroupMessages(
      groupId,
      (fetched) => {
        setLiveMessages(fetched);
        setMessagesLoading(false);
      },
      (err) => {
        console.error("Failed to load group messages:", err);
        setMessagesLoading(false);
      }
    );
  }, [groupId]);

  const messages = useMemo(() => {
    const seen = new Set<string>();
    const combined = [...liveMessages, ...olderMessages].filter((m) => {
      if (seen.has(m.id)) return false;
      seen.add(m.id);
      return true;
    });
    combined.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return combined;
  }, [liveMessages, olderMessages]);

  // Debounced the same 600ms as the app — marks my own lastRead entry once
  // the thread settles on a new message, not on every intermediate render.
  useEffect(() => {
    if (!iAmMember || liveMessages.length === 0) return;
    const timer = setTimeout(() => {
      markGroupRead(groupId, myUid).catch((err) => console.error("Failed to mark group read:", err));
    }, MARK_READ_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [groupId, myUid, iAmMember, liveMessages]);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const olderLoadAdjustRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);

  useEffect(() => {
    if (olderLoadAdjustRef.current) return;
    messagesEndRef.current?.scrollIntoView({ block: "end" });
  }, [groupId, liveMessages]);

  useLayoutEffect(() => {
    const adjust = olderLoadAdjustRef.current;
    const container = messagesContainerRef.current;
    if (!adjust || !container) return;
    container.scrollTop = adjust.scrollTop + (container.scrollHeight - adjust.scrollHeight);
    olderLoadAdjustRef.current = null;
  }, [olderMessages]);

  async function handleLoadOlder() {
    if (loadingOlder || !hasMoreOlder || messages.length === 0) return;
    const container = messagesContainerRef.current;
    setLoadingOlder(true);
    try {
      const oldest = messages[0].createdAt;
      const fetched = await fetchOlderGroupMessages(groupId, oldest);
      if (fetched.length === 0) {
        setHasMoreOlder(false);
        return;
      }
      if (container) {
        olderLoadAdjustRef.current = { scrollHeight: container.scrollHeight, scrollTop: container.scrollTop };
      }
      setOlderMessages((prev) => [...fetched, ...prev]);
      if (fetched.length < OLDER_GROUP_MESSAGES_PAGE_SIZE) setHasMoreOlder(false);
    } catch (err) {
      console.error("Failed to load older group messages:", err);
    } finally {
      setLoadingOlder(false);
    }
  }

  function handleMessagesScroll(e: React.UIEvent<HTMLDivElement>) {
    if (e.currentTarget.scrollTop <= SCROLL_TOP_THRESHOLD) handleLoadOlder();
  }

  async function handleSend(quickReply?: string) {
    const text = (quickReply ?? messageText).trim();
    if (!text || sending) return;
    if (text.length > MAX_MESSAGE_LENGTH) {
      toast.error(`That message is too long — please keep it under ${MAX_MESSAGE_LENGTH.toLocaleString()} characters.`);
      return;
    }
    if (await containsBlockedContent(text)) {
      toast.error(CONTENT_REJECTION_MESSAGE);
      return;
    }
    setSending(true);
    if (!quickReply) setMessageText("");
    try {
      await sendGroupTextMessage(groupId, myUid, myName, text);
    } catch (err) {
      console.error("Failed to send group message:", err);
      toast.error("Couldn't send that message. Please try again.");
      if (!quickReply) setMessageText(text);
    } finally {
      setSending(false);
    }
  }

  function handleShareLocation() {
    if (sharingLocation) return;
    if (!navigator.geolocation) {
      toast.error("Location isn't available on this device.");
      return;
    }
    setSharingLocation(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          await sendGroupLocationMessage(groupId, myUid, myName, position.coords.latitude, position.coords.longitude);
        } catch (err) {
          console.error("Failed to share location:", err);
          toast.error("Couldn't share your location. Please try again.");
        } finally {
          setSharingLocation(false);
        }
      },
      (err) => {
        console.error("Geolocation error:", err);
        toast.error(err.code === err.PERMISSION_DENIED ? "Location permission denied." : "Couldn't get your location.");
        setSharingLocation(false);
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  }

  // Image-only — group chat has no video/file attachment type (firestore.rules
  // restricts a group message's `type` to text|image|location).
  async function handlePhotoSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || uploadingPhoto) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Group chat only supports photo attachments.");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      toast.error("That photo is too large — the limit is 15MB.");
      return;
    }
    setUploadingPhoto(true);
    try {
      await sendGroupImageMessage(groupId, myUid, myName, file);
    } catch (err) {
      console.error("Failed to send group photo:", err);
      toast.error("Couldn't send that photo. Please try again.");
    } finally {
      setUploadingPhoto(false);
    }
  }

  function closeReportDialog(open: boolean) {
    if (!open) {
      setReportTarget(null);
      setReportReason(null);
      setReportDetails("");
      setReportSubmitted(false);
    }
  }

  async function handleSubmitReport() {
    if (!reportTarget || !reportReason || reportSubmitting) return;
    setReportSubmitting(true);
    try {
      await submitReport({
        contentType: "message",
        contentId: reportTarget.id,
        contentSnapshot: reportTarget.text,
        surface: "group_chat",
        reporterId: myUid,
        reportedUserId: reportTarget.senderId,
        reportedUserName: reportTarget.senderName,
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

  function handleCopyText(text: string) {
    navigator.clipboard?.writeText(text).then(
      () => toast.success("Copied"),
      () => toast.error("Couldn't copy that.")
    );
  }

  if (group === undefined || messagesLoading) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="border-b border-hairline p-3">
          <div className="h-9 w-40 animate-pulse rounded bg-muted/15" />
        </div>
        <div className="min-h-0 flex-1 p-4">
          <SkeletonBubbles />
        </div>
      </div>
    );
  }

  if (!group || !iAmMember) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <MessageCircle className="size-10 text-muted" />
        <p className="text-sm font-medium text-ink">You&apos;re no longer in this group.</p>
        <p className="max-w-xs text-xs text-muted">You left, were removed, or the group was deleted.</p>
      </div>
    );
  }

  const avatarColor = groupAvatarColor(group.id);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <button
        type="button"
        onClick={onOpenInfo}
        className="flex items-center gap-3 border-b border-hairline p-3 text-left hover:bg-accent"
      >
        <Avatar className="size-9">
          {group.photoUrl ? (
            <AvatarImage src={group.photoUrl} alt={group.name} />
          ) : (
            <AvatarFallback style={{ backgroundColor: avatarColor, color: "white" }}>
              {groupInitials(group.name)}
            </AvatarFallback>
          )}
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink">{group.name}</p>
          <p className="text-xs text-muted">{group.participants.length} members</p>
        </div>
        <Info className="size-4 shrink-0 text-muted" />
      </button>

      <div
        ref={messagesContainerRef}
        onScroll={handleMessagesScroll}
        className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-4"
      >
        {messages.length === 0 ? (
          <p className="text-center text-xs text-muted">No messages yet — say hello!</p>
        ) : (
          <>
            {loadingOlder && <SkeletonBubbles count={2} />}
            {messages.map((message, index) => {
              const prev = messages[index - 1] ?? null;
              const next = messages[index + 1] ?? null;
              const isMe = message.senderId === myUid;
              const isSystem = message.type === "system";
              const showDateDivider = !isSameDay(prev?.createdAt ?? null, message.createdAt);
              const sameSenderPrev = !!prev && prev.senderId === message.senderId && prev.type !== "system" && !isSystem && !showDateDivider;
              const sameSenderNext =
                !!next && next.senderId === message.senderId && next.type !== "system" && !isSystem && isSameDay(next.createdAt, message.createdAt);
              const firstInRun = !sameSenderPrev;
              const lastInRun = !sameSenderNext;
              const sender = people.get(message.senderId);
              const senderName = sender?.name || message.senderName || "Unknown";
              const senderPhotoUrl = isMe ? myPhotoUrl : sender?.photoUrl;

              if (isSystem) {
                return (
                  <Fragment key={message.id}>
                    {showDateDivider && (
                      <div className="flex justify-center py-1">
                        <span className="rounded-full bg-muted/15 px-3 py-1 text-[11px] font-medium text-muted-foreground">
                          {dayDividerLabel(message.createdAt)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-center py-1">
                      <span className="rounded-full bg-muted/15 px-3 py-1 text-center text-[11px] text-muted-foreground">
                        {message.text}
                      </span>
                    </div>
                  </Fragment>
                );
              }

              return (
                <Fragment key={message.id}>
                  {showDateDivider && (
                    <div className="flex justify-center py-1">
                      <span className="rounded-full bg-muted/15 px-3 py-1 text-[11px] font-medium text-muted-foreground">
                        {dayDividerLabel(message.createdAt)}
                      </span>
                    </div>
                  )}
                  <Message align={isMe ? "end" : "start"}>
                    <MessageAvatar className={cn(!lastInRun && "invisible")}>
                      {!isMe && (
                        <Avatar className="size-8">
                          {senderPhotoUrl && <AvatarImage src={senderPhotoUrl} alt={senderName} />}
                          <AvatarFallback>{initials(senderName)}</AvatarFallback>
                        </Avatar>
                      )}
                    </MessageAvatar>
                    <MessageContent>
                      {!isMe && firstInRun && (
                        <p className="px-3 text-[11px] font-medium text-muted">{senderName}</p>
                      )}
                      <div
                        className={cn(
                          "group/bubble flex max-w-[75%] items-center gap-1.5",
                          isMe ? "self-end flex-row-reverse" : "self-start"
                        )}
                      >
                        <div
                          className={cn(
                            "min-w-0 rounded-2xl px-3 py-2 text-sm",
                            isMe ? "bg-worker text-white" : "border border-hairline bg-card text-ink"
                          )}
                        >
                          {message.type === "location" && message.location ? (
                            <div className="w-56 space-y-1.5">
                              <GigLocationMap location={message.location} />
                              <p className={cn("text-xs leading-snug", isMe ? "text-white/90" : "text-muted-foreground")}>
                                {message.location.address || "Address unavailable"}
                              </p>
                              <a
                                href={`https://www.google.com/maps?q=${message.location.lat},${message.location.lng}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={cn(
                                  "flex items-center gap-1 text-xs font-medium underline underline-offset-2",
                                  isMe ? "text-white" : "text-worker"
                                )}
                              >
                                <MapPin className="size-3" />
                                Open in Google Maps
                              </a>
                            </div>
                          ) : message.type === "image" && message.imageUrl ? (
                            <a href={message.imageUrl} target="_blank" rel="noopener noreferrer">
                              {/* eslint-disable-next-line @next/next/no-img-element -- external Firebase Storage URL */}
                              <img
                                src={message.imageUrl}
                                alt="Shared photo"
                                className="max-h-64 w-full rounded-lg object-cover"
                              />
                            </a>
                          ) : (
                            <p className="whitespace-pre-line">{message.text}</p>
                          )}
                        </div>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="shrink-0 text-muted opacity-0 transition-opacity group-hover/bubble:opacity-100"
                                aria-label="Message actions"
                              />
                            }
                          >
                            <MoreVertical className="size-3.5" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align={isMe ? "end" : "start"}>
                            {message.type === "text" && (
                              <DropdownMenuItem onClick={() => handleCopyText(message.text)}>Copy text</DropdownMenuItem>
                            )}
                            {!isMe && (
                              <DropdownMenuItem onClick={() => setReportTarget(message)}>
                                <Flag className="size-3.5 text-orange-500" />
                                Report message
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                      <MessageFooter className={cn("gap-1 text-muted", isMe && "justify-end")}>
                        <span>{timeLabel(message.createdAt)}</span>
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

      <div className="flex items-center gap-2 border-t border-hairline p-3">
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
        <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handlePhotoSelected} />
        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={uploadingPhoto}
          onClick={() => fileInputRef.current?.click()}
          aria-label="Attach photo"
        >
          {uploadingPhoto ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
        </Button>
        <Input
          value={messageText}
          onChange={(e) => setMessageText(e.target.value)}
          maxLength={MAX_MESSAGE_LENGTH}
          placeholder="Message the group"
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

      <Dialog open={reportTarget !== null} onOpenChange={closeReportDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Report message</DialogTitle>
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
                  </button>
                ))}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="group-report-details">Additional details (optional)</Label>
                <Textarea
                  id="group-report-details"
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
    </div>
  );
}
