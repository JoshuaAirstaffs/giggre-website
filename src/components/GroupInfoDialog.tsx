"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, Check, Loader2, MoreVertical, Pencil, Search, Trash2, UserPlus, X } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  addGroupMembers,
  deleteGroup,
  leaveGroup,
  makeGroupAdmin,
  removeGroupMember,
  updateGroup,
} from "@/lib/firebase-functions";
import {
  groupAvatarColor,
  groupContacts,
  groupInitials,
  resolveGroupPeople,
  setGroupMuted,
  uploadGroupPhoto,
  MAX_GROUP_MEMBERS,
  MAX_GROUP_NAME_LENGTH,
  type GroupChat,
  type GroupPerson,
} from "@/lib/group-chat";

function initials(name: string) {
  return name.trim().slice(0, 2).toUpperCase() || "?";
}

function ratingLine(person: GroupPerson): string | null {
  const parts: string[] = [];
  if (person.workerRating != null) parts.push(`★ ${person.workerRating.toFixed(1)} as Gig Worker`);
  if (person.hostRating != null) parts.push(`★ ${person.hostRating.toFixed(1)} as Gig Host`);
  return parts.length ? parts.join(" · ") : null;
}

type View = "info" | "add-members";

interface GroupInfoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group: GroupChat | null;
  myUid: string;
  // Called once the current user is no longer part of the group (left,
  // removed, or the group was deleted) — lets the caller clear its
  // activeGroupId and fall back to the empty-state pane.
  onGone: () => void;
  // Starts/opens a 1:1 chat with a member — group_info_screen.dart's "View
  // profile" button leads to the same action (message them); this site has
  // no standalone public-profile viewer yet, so this is the direct
  // equivalent rather than a separate profile screen.
  onMessagePerson: (uid: string, name: string, photoUrl: string) => void;
}

export default function GroupInfoDialog({ open, onOpenChange, group, myUid, onGone, onMessagePerson }: GroupInfoDialogProps) {
  const [view, setView] = useState<View>("info");
  const [people, setPeople] = useState<Map<string, GroupPerson>>(new Map());

  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [savingName, setSavingName] = useState(false);

  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const [mutedDraft, setMutedDraft] = useState(false);
  const [savingMute, setSavingMute] = useState(false);

  const [removeTarget, setRemoveTarget] = useState<GroupPerson | null>(null);
  const [removing, setRemoving] = useState(false);
  const [promotingUid, setPromotingUid] = useState<string | null>(null);

  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [contacts, setContacts] = useState<GroupPerson[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const [addSelected, setAddSelected] = useState<GroupPerson[]>([]);
  const [addingMembers, setAddingMembers] = useState(false);

  const iAmAdmin = !!group && group.admins.includes(myUid);
  const iAmSoleAdmin = !!group && iAmAdmin && group.admins.length === 1;

  useEffect(() => {
    if (!open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setView("info");
      setRenaming(false);
      return;
    }
  }, [open]);

  useEffect(() => {
    if (!group) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNameDraft(group.name);
    setMutedDraft(group.mutedBy[myUid] === true);
    let cancelled = false;
    resolveGroupPeople(group.participants).then((map) => {
      if (!cancelled) setPeople(map);
    });
    return () => {
      cancelled = true;
    };
  }, [group, myUid]);

  useEffect(() => {
    if (view !== "add-members" || !group) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoadingContacts(true);
    setAddSelected([]);
    setAddQuery("");
    groupContacts(myUid, new Set(group.participants))
      .then((results) => {
        if (!cancelled) setContacts(results);
      })
      .catch((err) => {
        console.error("Failed to load contacts:", err);
        if (!cancelled) setContacts([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingContacts(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view, group, myUid]);

  const orderedMembers = useMemo(() => {
    if (!group) return [];
    const resolved = group.participants.map((uid) => people.get(uid)).filter((p): p is GroupPerson => !!p);
    const rank = (uid: string) => {
      if (uid === myUid) return 0;
      if (uid === group.createdBy) return 1;
      if (group.admins.includes(uid)) return 2;
      return 3;
    };
    return resolved.sort((a, b) => {
      const ra = rank(a.uid);
      const rb = rank(b.uid);
      return ra !== rb ? ra - rb : a.name.localeCompare(b.name);
    });
  }, [group, people, myUid]);

  const filteredContacts = useMemo(() => {
    const q = addQuery.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((c) => c.name.toLowerCase().includes(q));
  }, [contacts, addQuery]);

  if (!group) return null;
  const atMax = group.participants.length >= MAX_GROUP_MEMBERS;
  const addAtMax = group.participants.length + addSelected.length >= MAX_GROUP_MEMBERS;

  async function handleSaveName() {
    if (!group) return;
    const trimmed = nameDraft.trim();
    if (!trimmed) return;
    setSavingName(true);
    try {
      await updateGroup({ groupId: group.id, name: trimmed });
      setRenaming(false);
    } catch (err) {
      console.error("Failed to rename group:", err);
      toast.error((err as { message?: string })?.message || "Couldn't rename the group. Please try again.");
    } finally {
      setSavingName(false);
    }
  }

  async function handlePhotoSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !group || uploadingPhoto) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please choose an image file.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("That photo is too large — the limit is 5MB.");
      return;
    }
    setUploadingPhoto(true);
    try {
      const photoUrl = await uploadGroupPhoto(group.id, file);
      await updateGroup({ groupId: group.id, photoUrl });
    } catch (err) {
      console.error("Failed to update group photo:", err);
      toast.error((err as { message?: string })?.message || "Couldn't update the group photo. Please try again.");
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleRemovePhoto() {
    if (!group || uploadingPhoto) return;
    setUploadingPhoto(true);
    try {
      await updateGroup({ groupId: group.id, photoUrl: null });
    } catch (err) {
      console.error("Failed to remove group photo:", err);
      toast.error((err as { message?: string })?.message || "Couldn't remove the group photo. Please try again.");
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleToggleMuted(muted: boolean) {
    if (!group || savingMute) return;
    setMutedDraft(muted);
    setSavingMute(true);
    try {
      await setGroupMuted(group.id, myUid, muted);
    } catch (err) {
      console.error("Failed to update mute setting:", err);
      setMutedDraft(!muted);
      toast.error("Couldn't update that. Please try again.");
    } finally {
      setSavingMute(false);
    }
  }

  async function handlePromote(person: GroupPerson) {
    if (!group || promotingUid) return;
    setPromotingUid(person.uid);
    try {
      await makeGroupAdmin(group.id, person.uid);
      toast.success(`${person.name} is now a group admin.`);
    } catch (err) {
      console.error("Failed to promote member:", err);
      toast.error((err as { message?: string })?.message || "Couldn't do that. Please try again.");
    } finally {
      setPromotingUid(null);
    }
  }

  async function handleRemoveMember() {
    if (!group || !removeTarget || removing) return;
    setRemoving(true);
    try {
      await removeGroupMember(group.id, removeTarget.uid);
      setRemoveTarget(null);
    } catch (err) {
      console.error("Failed to remove member:", err);
      toast.error((err as { message?: string })?.message || "Couldn't remove this member. Please try again.");
    } finally {
      setRemoving(false);
    }
  }

  async function handleLeave() {
    if (!group || leaving) return;
    setLeaving(true);
    try {
      await leaveGroup(group.id);
      setConfirmLeaveOpen(false);
      onOpenChange(false);
      onGone();
    } catch (err) {
      console.error("Failed to leave group:", err);
      toast.error((err as { message?: string })?.message || "Couldn't leave the group. Please try again.");
    } finally {
      setLeaving(false);
    }
  }

  async function handleDelete() {
    if (!group || deleting) return;
    setDeleting(true);
    try {
      await deleteGroup(group.id);
      setConfirmDeleteOpen(false);
      onOpenChange(false);
      onGone();
    } catch (err) {
      console.error("Failed to delete group:", err);
      toast.error((err as { message?: string })?.message || "Couldn't delete the group. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  function toggleAddSelected(person: GroupPerson) {
    setAddSelected((prev) => {
      if (prev.some((p) => p.uid === person.uid)) return prev.filter((p) => p.uid !== person.uid);
      if (addAtMax) return prev;
      return [...prev, person];
    });
  }

  async function handleAddMembers() {
    if (!group || addSelected.length === 0 || addingMembers) return;
    setAddingMembers(true);
    try {
      await addGroupMembers(
        group.id,
        addSelected.map((p) => p.uid)
      );
      setView("info");
    } catch (err) {
      console.error("Failed to add members:", err);
      toast.error((err as { message?: string })?.message || "Couldn't add those people. Please try again.");
    } finally {
      setAddingMembers(false);
    }
  }

  const avatarColor = groupAvatarColor(group.id);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-sm">
          {view === "add-members" ? (
            <>
              <DialogHeader>
                <DialogTitle>Add people</DialogTitle>
                <DialogDescription>Only people you&apos;ve chatted with are listed.</DialogDescription>
              </DialogHeader>
              {addSelected.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {addSelected.map((p) => (
                    <span
                      key={p.uid}
                      className="flex items-center gap-1 rounded-full bg-worker-tint px-2 py-1 text-xs text-(--worker-text)"
                    >
                      {p.name}
                      <button type="button" onClick={() => toggleAddSelected(p)} aria-label={`Remove ${p.name}`}>
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input value={addQuery} onChange={(e) => setAddQuery(e.target.value)} placeholder="Search your chats" className="pl-8" />
              </div>
              <div className="max-h-64 space-y-0.5 overflow-y-auto">
                {loadingContacts ? (
                  <SkeletonRows count={4} />
                ) : filteredContacts.length === 0 ? (
                  <p className="p-4 text-center text-xs text-muted">No one else to add right now.</p>
                ) : (
                  filteredContacts.map((person) => {
                    const isSelected = addSelected.some((p) => p.uid === person.uid);
                    return (
                      <button
                        key={person.uid}
                        type="button"
                        disabled={!isSelected && addAtMax}
                        onClick={() => toggleAddSelected(person)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-md p-1.5 text-left text-sm hover:bg-accent disabled:opacity-50",
                          isSelected && "bg-worker-tint"
                        )}
                      >
                        <Avatar className="size-7 shrink-0">
                          {person.photoUrl && <AvatarImage src={person.photoUrl} alt={person.name} />}
                          <AvatarFallback>{initials(person.name)}</AvatarFallback>
                        </Avatar>
                        <span className="min-w-0 flex-1 truncate">{person.name}</span>
                        {isSelected && <Check className="size-4 shrink-0 text-(--worker-text)" />}
                      </button>
                    );
                  })
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setView("info")} disabled={addingMembers}>
                  Cancel
                </Button>
                <Button disabled={addSelected.length === 0 || addingMembers} onClick={handleAddMembers}>
                  {addingMembers && <Loader2 className="size-4 animate-spin" />}
                  Add
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Group info</DialogTitle>
              </DialogHeader>

              <div className="flex flex-col items-center gap-2">
                <div className="relative">
                  <Avatar className="size-16">
                    {group.photoUrl ? (
                      <AvatarImage src={group.photoUrl} alt={group.name} />
                    ) : (
                      <AvatarFallback style={{ backgroundColor: avatarColor, color: "white" }} className="text-lg">
                        {groupInitials(group.name)}
                      </AvatarFallback>
                    )}
                  </Avatar>
                  {iAmAdmin && (
                    <button
                      type="button"
                      aria-label="Change group photo"
                      onClick={() => photoInputRef.current?.click()}
                      disabled={uploadingPhoto}
                      className="absolute -right-1 -bottom-1 flex size-6 items-center justify-center rounded-full bg-worker text-white shadow"
                    >
                      {uploadingPhoto ? <Loader2 className="size-3 animate-spin" /> : <Camera className="size-3" />}
                    </button>
                  )}
                  <input ref={photoInputRef} type="file" accept="image/*" className="hidden" onChange={handlePhotoSelected} />
                </div>
                {iAmAdmin && group.photoUrl && (
                  <button type="button" onClick={handleRemovePhoto} disabled={uploadingPhoto} className="text-xs text-muted hover:text-destructive">
                    Remove photo
                  </button>
                )}

                {renaming ? (
                  <div className="flex w-full items-center gap-1.5">
                    <Input
                      autoFocus
                      value={nameDraft}
                      maxLength={MAX_GROUP_NAME_LENGTH}
                      onChange={(e) => setNameDraft(e.target.value)}
                      className="text-center"
                    />
                    <Button size="icon-sm" aria-label="Save name" disabled={savingName} onClick={handleSaveName}>
                      <Check className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Cancel rename"
                      onClick={() => {
                        setNameDraft(group.name);
                        setRenaming(false);
                      }}
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <p className="text-base font-semibold text-ink">{group.name}</p>
                    {iAmAdmin && (
                      <button type="button" aria-label="Rename group" onClick={() => setRenaming(true)}>
                        <Pencil className="size-3.5 text-muted hover:text-ink" />
                      </button>
                    )}
                  </div>
                )}
                <p className="text-xs text-muted">{group.participants.length} members</p>
              </div>

              <div className="flex items-center justify-between rounded-lg border border-hairline px-3 py-2">
                <Label htmlFor="group-mute" className="text-sm">
                  Mute notifications
                </Label>
                <Switch id="group-mute" checked={mutedDraft} disabled={savingMute} onCheckedChange={handleToggleMuted} />
              </div>

              {iAmAdmin && !atMax && (
                <Button variant="outline" className="justify-start gap-2" onClick={() => setView("add-members")}>
                  <UserPlus className="size-4" />
                  Add people
                </Button>
              )}

              <div className="max-h-56 space-y-0.5 overflow-y-auto">
                {orderedMembers.map((person) => {
                  const isSelf = person.uid === myUid;
                  const isCreator = person.uid === group.createdBy;
                  const isAdmin = group.admins.includes(person.uid);
                  return (
                    <div key={person.uid} className="flex items-center gap-2 rounded-md p-1.5 text-sm">
                      <Avatar className="size-8 shrink-0">
                        {person.photoUrl && <AvatarImage src={person.photoUrl} alt={person.name} />}
                        <AvatarFallback>{initials(person.name)}</AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-ink">
                          {isSelf ? "You" : person.name}
                        </p>
                        {ratingLine(person) && <p className="truncate text-[11px] text-muted">{ratingLine(person)}</p>}
                      </div>
                      {isCreator ? (
                        <Badge variant="secondary" className="shrink-0 text-[10px]">
                          Creator
                        </Badge>
                      ) : isAdmin ? (
                        <Badge variant="secondary" className="shrink-0 text-[10px]">
                          Admin
                        </Badge>
                      ) : null}
                      {!isSelf && (
                        <DropdownMenu>
                          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${person.name} actions`} />}>
                            <MoreVertical className="size-3.5" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => onMessagePerson(person.uid, person.name, person.photoUrl)}>
                              Message
                            </DropdownMenuItem>
                            {iAmAdmin && !isAdmin && (
                              <DropdownMenuItem disabled={promotingUid === person.uid} onClick={() => handlePromote(person)}>
                                Make group admin
                              </DropdownMenuItem>
                            )}
                            {iAmAdmin && (
                              <DropdownMenuItem variant="destructive" onClick={() => setRemoveTarget(person)}>
                                Remove from group
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  );
                })}
              </div>

              <p className="text-[11px] text-muted">
                To report someone, message them and open their profile. To report a message, use its menu in the thread.
              </p>

              <DialogFooter className="flex-col gap-2 sm:flex-col">
                <Button variant="outline" className="w-full justify-center text-destructive" onClick={() => setConfirmLeaveOpen(true)}>
                  Leave group
                </Button>
                {iAmAdmin && (
                  <Button
                    variant="outline"
                    className="w-full justify-center gap-2 text-destructive"
                    onClick={() => setConfirmDeleteOpen(true)}
                  >
                    <Trash2 className="size-4" />
                    Delete group
                  </Button>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={removeTarget !== null} onOpenChange={(o) => !o && !removing && setRemoveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removeTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>They&apos;ll stop getting messages and won&apos;t see the chat anymore.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Cancel</AlertDialogCancel>
            <Button variant="destructive" disabled={removing} onClick={handleRemoveMember}>
              {removing ? "Removing…" : "Remove"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmLeaveOpen} onOpenChange={(o) => !leaving && setConfirmLeaveOpen(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave this group?</AlertDialogTitle>
            <AlertDialogDescription>
              {iAmSoleAdmin
                ? "You won't see this chat anymore. You're the only admin, so the longest-standing member will become admin."
                : "You won't see this chat or get its messages anymore."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={leaving}>Cancel</AlertDialogCancel>
            <Button variant="destructive" disabled={leaving} onClick={handleLeave}>
              {leaving ? "Leaving…" : "Leave group"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmDeleteOpen} onOpenChange={(o) => !deleting && setConfirmDeleteOpen(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this group?</AlertDialogTitle>
            <AlertDialogDescription>
              The group and all its messages and photos will be deleted for everyone. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <Button variant="destructive" disabled={deleting} onClick={handleDelete}>
              {deleting ? "Deleting…" : "Delete group"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
