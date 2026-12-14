"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Eye, MoreVertical, Pause, Pencil, Play, Plus, Trash2 } from "lucide-react";
import TitlePage from "@/components/TitlePage";
import JoshDiv from "@/components/DivAnimation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useAppSelector } from "@/store/hooks";
import SkillIcon from "@/components/SkillIcon";
import HirePostComposerDialog from "@/components/HirePostComposerDialog";
import { formatPostedAge } from "@/lib/gig-format";
import {
  deleteHirePost,
  isHirePostExpired,
  liveHirePostCount,
  nextHirePostSlot,
  setHirePostStatus,
  subscribeMyHirePosts,
  HIRE_MAX_LIVE,
  HIRE_POST_SLOTS,
  type HirePost,
} from "@/lib/hire-posts";

function statusMeta(post: HirePost): { label: string; className: string } {
  if (isHirePostExpired(post)) return { label: "Expired", className: "bg-muted/15 text-muted-foreground" };
  if (post.status === "paused") return { label: "Paused", className: "bg-amber-500/10 text-amber-600" };
  return { label: "Live", className: "bg-(--success-tint) text-(--success-text)" };
}

export default function HirePostsPage() {
  const uid = useAppSelector((root) => root.user.authUser?.uid);
  const authUser = useAppSelector((root) => root.user.authUser);
  const profile = useAppSelector((root) => root.user.profile);
  const myName = profile?.name || authUser?.displayName || "Me";
  const myPhotoUrl = profile?.photoUrl ?? "";

  const [posts, setPosts] = useState<HirePost[] | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingPost, setEditingPost] = useState<HirePost | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<HirePost | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!uid) return;
    return subscribeMyHirePosts(
      uid,
      (fetched) => setPosts(fetched),
      (err) => {
        console.error("Failed to load your hire posts:", err);
        setPosts([]);
      }
    );
  }, [uid]);

  const slot = posts ? nextHirePostSlot(posts) : null;
  const liveCount = posts ? liveHirePostCount(posts) : 0;

  function openNew() {
    setEditingPost(null);
    setComposerOpen(true);
  }

  function openEdit(post: HirePost) {
    setEditingPost(post);
    setComposerOpen(true);
  }

  async function handleToggleStatus(post: HirePost) {
    const resuming = post.status === "paused" || isHirePostExpired(post);
    if (resuming && liveCount >= HIRE_MAX_LIVE) {
      toast.error(`You can have ${HIRE_MAX_LIVE} live posts at a time. Pause or delete one first.`);
      return;
    }
    setBusyId(post.id);
    try {
      await setHirePostStatus(post.id, post.status === "active" ? "paused" : "active");
    } catch (err) {
      console.error("Failed to update post status:", err);
      toast.error("Couldn't update that post. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteHirePost(deleteTarget.id);
      setDeleteTarget(null);
    } catch (err) {
      console.error("Failed to delete post:", err);
      toast.error("Couldn't delete that post. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <JoshDiv>
      <TitlePage title="Post to Hire" description="Tell nearby hosts you're available — they can offer you a gig or message you." />

      <div className="mt-6 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted">
            {posts == null ? "Loading…" : `${posts.length}/${HIRE_POST_SLOTS} posts saved · ${liveCount}/${HIRE_MAX_LIVE} live`}
          </p>
          <Button
            size="sm"
            disabled={posts == null || slot == null}
            onClick={openNew}
          >
            <Plus className="size-4" />
            New post
          </Button>
        </div>
        {posts != null && slot == null && (
          <p className="text-xs text-muted">
            You have {HIRE_POST_SLOTS} posts saved. Delete an old one to write a new one.
          </p>
        )}

        {posts == null ? (
          <div className="space-y-3">
            <Skeleton className="h-28 w-full rounded-2xl" />
            <Skeleton className="h-28 w-full rounded-2xl" />
          </div>
        ) : posts.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
              <p className="text-sm font-medium text-ink">No posts yet</p>
              <p className="max-w-xs text-xs text-muted">
                Post a short message and hosts nearby can offer you a gig or message you directly.
              </p>
            </CardContent>
          </Card>
        ) : (
          posts.map((post) => {
            const meta = statusMeta(post);
            const expired = isHirePostExpired(post);
            return (
              <Card key={post.id}>
                <CardContent className="space-y-2 py-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge className={cn("text-[11px]", meta.className)}>{meta.label}</Badge>
                      {post.expiresAt && !expired && (
                        <span className="text-xs text-muted">until {post.expiresAt.toLocaleDateString()}</span>
                      )}
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Post actions" />}>
                        <MoreVertical className="size-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => openEdit(post)}>
                          <Pencil className="size-3.5" />
                          Edit
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={busyId === post.id} onClick={() => handleToggleStatus(post)}>
                          {post.status === "active" && !expired ? (
                            <>
                              <Pause className="size-3.5" />
                              Hide from hosts
                            </>
                          ) : (
                            <>
                              <Play className="size-3.5" />
                              Show to hosts
                            </>
                          )}
                        </DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onClick={() => setDeleteTarget(post)}>
                          <Trash2 className="size-3.5" />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  <p className="text-sm whitespace-pre-line text-ink">{post.message}</p>

                  {post.skills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {post.skills.map((skill) => (
                        <span
                          key={skill}
                          className="flex items-center gap-1 rounded-full border border-hairline px-2 py-0.5 text-xs text-muted-foreground"
                        >
                          <SkillIcon skillName={skill} size={12} />
                          {skill}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-3 text-xs text-muted">
                    {post.createdAt && <span>Posted {formatPostedAge(post.createdAt)}</span>}
                    <span className="flex items-center gap-1">
                      <Eye className="size-3.5" />
                      {post.viewCount} {post.viewCount === 1 ? "view" : "views"}
                    </span>
                  </div>
                </CardContent>
              </Card>
            );
          })
        )}
      </div>

      {uid && (
        <HirePostComposerDialog
          open={composerOpen}
          onOpenChange={setComposerOpen}
          myUid={uid}
          myName={myName}
          myPhotoUrl={myPhotoUrl}
          slot={editingPost ? editingPost.slot : slot}
          editingPost={editingPost}
        />
      )}

      <AlertDialog open={deleteTarget !== null} onOpenChange={(o) => !o && !deleting && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this post?</AlertDialogTitle>
            <AlertDialogDescription>Hosts won&apos;t be able to see it anymore. This can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <Button variant="destructive" disabled={deleting} onClick={handleDelete}>
              {deleting ? "Deleting…" : "Delete"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </JoshDiv>
  );
}
