"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { SkeletonRows } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { CONTENT_REJECTION_MESSAGE, containsBlockedContent } from "@/lib/content-filter";
import { fetchWorkerByUid } from "@/lib/post-gig";
import SkillIcon from "@/components/SkillIcon";
import {
  createHirePost,
  updateHirePost,
  HIRE_MAX_SKILLS,
  HIRE_MESSAGE_MAX_LENGTH,
  HIRE_MESSAGE_MIN_LENGTH,
  type HirePost,
} from "@/lib/hire-posts";

// Mirrors hire_me_post_screen.dart — a short composer, not a full page (the
// form is just a message + a skill picker, the same complexity tier as
// CreateGroupDialog). Location is captured fresh from the browser on
// submit, not typed in — a live "I'm near you now" signal, not a fixed
// address, same as the app.

interface HirePostComposerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  myUid: string;
  myName: string;
  myPhotoUrl: string;
  // The slot to create into (lowest unused 1..HIRE_POST_SLOTS) — ignored
  // when editingPost is set, since that post already has a slot.
  slot: number | null;
  editingPost: HirePost | null;
}

export default function HirePostComposerDialog({
  open,
  onOpenChange,
  myUid,
  myName,
  myPhotoUrl,
  slot,
  editingPost,
}: HirePostComposerDialogProps) {
  const [mySkills, setMySkills] = useState<string[]>([]);
  const [loadingSkills, setLoadingSkills] = useState(false);
  const [message, setMessage] = useState("");
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMessage(editingPost?.message ?? "");
    setSelectedSkills(editingPost?.skills ?? []);
    setLoadingSkills(true);
    let cancelled = false;
    fetchWorkerByUid(myUid)
      .then((worker) => {
        if (!cancelled) setMySkills(worker?.skills ?? []);
      })
      .catch((err) => {
        console.error("Failed to load your skills:", err);
        if (!cancelled) setMySkills([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSkills(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, myUid, editingPost]);

  function toggleSkill(skill: string) {
    setSelectedSkills((prev) => {
      if (prev.includes(skill)) return prev.filter((s) => s !== skill);
      if (prev.length >= HIRE_MAX_SKILLS) return prev;
      return [...prev, skill];
    });
  }

  function getLocation(): Promise<{ lat: number; lng: number }> {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("Location isn't available on this device."));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
        (err) =>
          reject(
            new Error(
              err.code === err.PERMISSION_DENIED
                ? "Turn on location so hosts near you can see your post."
                : "Couldn't get your location. Please try again."
            )
          ),
        { enableHighAccuracy: true, timeout: 10_000 }
      );
    });
  }

  const trimmed = message.trim();
  const tooShort = trimmed.length > 0 && trimmed.length < HIRE_MESSAGE_MIN_LENGTH;
  const canSave = trimmed.length >= HIRE_MESSAGE_MIN_LENGTH && trimmed.length <= HIRE_MESSAGE_MAX_LENGTH && !saving;

  async function handleSave() {
    if (!canSave) return;
    if (await containsBlockedContent(trimmed)) {
      toast.error(CONTENT_REJECTION_MESSAGE);
      return;
    }
    setSaving(true);
    try {
      const location = await getLocation();
      const draft = { name: myName, photoUrl: myPhotoUrl, message: trimmed, skills: selectedSkills, location };
      if (editingPost) {
        await updateHirePost(editingPost.id, draft);
      } else {
        if (slot == null) {
          toast.error("You've used all your post slots. Delete one to write a new one.");
          return;
        }
        await createHirePost(myUid, slot, draft);
      }
      onOpenChange(false);
    } catch (err) {
      console.error("Failed to save hire post:", err);
      toast.error(err instanceof Error ? err.message : "Couldn't save your post. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{editingPost ? "Edit post" : "Post to hire"}</DialogTitle>
          <DialogDescription>
            Hosts nearby see this for 14 days and can offer you a gig or message you. Keep phone numbers, emails, and
            social handles out of it.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <Textarea
            autoFocus
            rows={4}
            value={message}
            maxLength={HIRE_MESSAGE_MAX_LENGTH}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="I'm available for cleaning and delivery gigs this week…"
          />
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-muted", tooShort && "text-destructive")}>
              {tooShort ? `At least ${HIRE_MESSAGE_MIN_LENGTH} characters` : " "}
            </span>
            <span className="text-muted">
              {trimmed.length}/{HIRE_MESSAGE_MAX_LENGTH}
            </span>
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-sm font-medium text-ink">Skills (optional)</p>
          {loadingSkills ? (
            <SkeletonRows count={2} />
          ) : mySkills.length === 0 ? (
            <p className="text-xs text-muted">Add skills in Profile → My Toolchest first.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {mySkills.map((skill) => {
                const isSelected = selectedSkills.includes(skill);
                const disabled = !isSelected && selectedSkills.length >= HIRE_MAX_SKILLS;
                return (
                  <button
                    key={skill}
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleSkill(skill)}
                    className={cn(
                      "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors disabled:opacity-50",
                      isSelected ? "border-worker bg-worker-tint text-(--worker-text)" : "border-hairline hover:bg-accent"
                    )}
                  >
                    <SkillIcon skillName={skill} size={14} />
                    {skill}
                    {isSelected && <Check className="size-3" />}
                  </button>
                );
              })}
            </div>
          )}
          <p className="text-xs text-muted">Up to {HIRE_MAX_SKILLS} skills.</p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button disabled={!canSave} onClick={handleSave}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            {editingPost ? "Save" : "Post"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
