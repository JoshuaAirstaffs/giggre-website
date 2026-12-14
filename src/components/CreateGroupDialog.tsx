"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, Loader2, Search, X } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SkeletonRows } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { createGroup } from "@/lib/firebase-functions";
import { groupContacts, MAX_GROUP_MEMBERS, MAX_GROUP_NAME_LENGTH, type GroupPerson } from "@/lib/group-chat";

// Mirrors create_group_screen.dart: a closed member picker (people you've
// already chatted with, not a global search), a required name, and a
// minimum of 2 other members (3 total including yourself).

function initials(name: string) {
  return name.trim().slice(0, 2).toUpperCase() || "?";
}

interface CreateGroupDialogProps {
  open: boolean;
  myUid: string;
  onOpenChange: (open: boolean) => void;
  onCreated: (groupId: string) => void;
}

export default function CreateGroupDialog({ open, myUid, onOpenChange, onCreated }: CreateGroupDialogProps) {
  const [contacts, setContacts] = useState<GroupPerson[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<GroupPerson[]>([]);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!open) {
      // Resetting on close, not reacting to it — a fresh picker every time
      // it reopens, same as the dialog-reset pattern used elsewhere on this
      // page (e.g. CashPaymentDialog).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setQuery("");
      setSelected([]);
      setName("");
      return;
    }
    let cancelled = false;
    setLoadingContacts(true);
    groupContacts(myUid)
      .then((people) => {
        if (!cancelled) setContacts(people);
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
  }, [open, myUid]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((c) => c.name.toLowerCase().includes(q));
  }, [contacts, query]);

  // "You count as one of the members" — maxSelectable is one less than the
  // group cap.
  const atMax = selected.length >= MAX_GROUP_MEMBERS - 1;

  function toggle(person: GroupPerson) {
    setSelected((prev) => {
      if (prev.some((p) => p.uid === person.uid)) return prev.filter((p) => p.uid !== person.uid);
      if (atMax) return prev;
      return [...prev, person];
    });
  }

  const canCreate = name.trim().length > 0 && selected.length >= 2 && !creating;

  async function handleCreate() {
    if (!canCreate) return;
    setCreating(true);
    try {
      const { groupId } = await createGroup(
        name.trim(),
        selected.map((p) => p.uid)
      );
      onCreated(groupId);
      onOpenChange(false);
    } catch (err) {
      console.error("Failed to create group:", err);
      const message = (err as { message?: string })?.message || "Couldn't create the group. Please try again.";
      toast.error(message);
    } finally {
      setCreating(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>New group</DialogTitle>
          <DialogDescription>With people you&apos;ve already chatted with</DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <Label htmlFor="group-name">Group name</Label>
          <Input
            id="group-name"
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, MAX_GROUP_NAME_LENGTH))}
            placeholder="e.g. Weekend Crew"
          />
          <p className="text-xs text-muted">Members can see each other&apos;s names and photos. You can add a group photo later.</p>
        </div>

        {selected.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {selected.map((p) => (
              <span
                key={p.uid}
                className="flex items-center gap-1 rounded-full bg-worker-tint px-2 py-1 text-xs text-(--worker-text)"
              >
                {p.name}
                <button type="button" onClick={() => toggle(p)} aria-label={`Remove ${p.name}`}>
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your chats" className="pl-8" />
        </div>
        <p className="text-xs text-muted">
          {atMax
            ? `Groups can have up to ${MAX_GROUP_MEMBERS} people, including you. Remove someone to pick another.`
            : "Only people you've chatted with are listed."}
        </p>

        <div className="max-h-64 space-y-0.5 overflow-y-auto">
          {loadingContacts ? (
            <SkeletonRows count={4} />
          ) : filtered.length === 0 ? (
            <div className="p-4 text-center">
              <p className="text-sm font-medium text-ink">No one to add yet</p>
              <p className="mt-1 text-xs text-muted">
                Groups are made from people you&apos;ve already chatted with. Message someone first, then come back.
              </p>
            </div>
          ) : (
            filtered.map((person) => {
              const isSelected = selected.some((p) => p.uid === person.uid);
              return (
                <button
                  key={person.uid}
                  type="button"
                  disabled={!isSelected && atMax}
                  onClick={() => toggle(person)}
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
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={creating}>
            Cancel
          </Button>
          <Button disabled={!canCreate} onClick={handleCreate}>
            {creating && <Loader2 className="size-4 animate-spin" />}
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
