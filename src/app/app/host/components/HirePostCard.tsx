"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Flag, MessageCircle, Sparkles } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useAppSelector } from "@/store/hooks";
import { useDistanceUnits } from "@/hooks/use-distance-units";
import SkillIcon from "@/components/SkillIcon";
import { formatPostedAge } from "@/lib/gig-format";
import { REPORT_REASONS, submitReport } from "@/lib/reports";
import { recordHirePostView, type HirePost } from "@/lib/hire-posts";
import { type GroupPerson } from "@/lib/group-chat";

// Mirrors _HirePostCard in workers_for_hire_section.dart — Message / Offer
// gig / Report, plus view tracking once the card has been visible for a
// beat (onHirePostViewed, functions/src/hirePosts.ts, aggregates the
// `views` subcollection this writes into into the post's viewCount).

function initials(name: string) {
  return name.trim().slice(0, 1).toUpperCase() || "?";
}

interface HirePostCardProps {
  post: HirePost;
  km: number | null;
  person?: GroupPerson;
}

export default function HirePostCard({ post, km, person }: HirePostCardProps) {
  const router = useRouter();
  const hostUid = useAppSelector((root) => root.user.authUser?.uid);
  const units = useDistanceUnits();

  const name = person?.name || post.name || "Giggre worker";
  const photoUrl = person?.photoUrl || post.photoUrl;

  const cardRef = useRef<HTMLDivElement>(null);
  const viewedRef = useRef(false);
  useEffect(() => {
    if (!hostUid || !cardRef.current) return;
    const el = cardRef.current;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          if (viewedRef.current || timer) return;
          timer = setTimeout(() => {
            viewedRef.current = true;
            recordHirePostView(post.id, hostUid).catch((err) => console.error("Failed to record hire post view:", err));
          }, 1000);
        } else if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      },
      { threshold: 0.5 }
    );
    observer.observe(el);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, [post.id, hostUid]);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<string | null>(null);
  const [reportDetails, setReportDetails] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportSubmitted, setReportSubmitted] = useState(false);

  function closeReportDialog(open: boolean) {
    setReportOpen(open);
    if (!open) {
      setReportReason(null);
      setReportDetails("");
      setReportSubmitted(false);
    }
  }

  async function handleSubmitReport() {
    if (!hostUid || !reportReason || reportSubmitting) return;
    setReportSubmitting(true);
    try {
      await submitReport({
        contentType: "hire_post",
        contentId: post.id,
        contentSnapshot: post.message,
        surface: "workers_for_hire",
        reporterId: hostUid,
        reportedUserId: post.workerId,
        reportedUserName: name,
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

  return (
    <Card ref={cardRef} size="sm">
      <CardContent className="space-y-2 py-3">
        <div className="flex items-start gap-2">
          <Avatar className="size-8 shrink-0">
            {photoUrl && <AvatarImage src={photoUrl} alt={name} />}
            <AvatarFallback>{initials(name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-xs font-semibold text-ink">{name}</p>
              {km != null && <span className="shrink-0 text-[11px] font-medium text-muted">{units.format(km * 1000)}</span>}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-muted">
              {post.createdAt && <span>Posted {formatPostedAge(post.createdAt)}</span>}
            </div>
          </div>
        </div>

        <p className="text-xs whitespace-pre-line text-ink">{post.message}</p>

        {post.skills.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {post.skills.map((skill) => (
              <span
                key={skill}
                className="flex items-center gap-1 rounded-full border border-hairline px-1.5 py-0.5 text-[11px] text-muted-foreground"
              >
                <SkillIcon skillName={skill} size={10} />
                {skill}
              </span>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1.5 pt-1">
          <Button size="xs" variant="outline" className="gap-1" onClick={() => router.push(`/app/host/chat?peer=${post.workerId}`)}>
            <MessageCircle className="size-3" />
            Message
          </Button>
          <Button
            size="xs"
            className="gap-1"
            onClick={() => router.push(`/app/host/my-gigs/post?tab=offered&workerId=${post.workerId}`)}
          >
            <Sparkles className="size-3" />
            Offer gig
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            className="ml-auto text-muted"
            aria-label="Report post"
            onClick={() => setReportOpen(true)}
          >
            <Flag className="size-3" />
          </Button>
        </div>
      </CardContent>

      <Dialog open={reportOpen} onOpenChange={closeReportDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Report this post</DialogTitle>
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
                <Label htmlFor="hire-post-report-details">Additional details (optional)</Label>
                <Textarea
                  id="hire-post-report-details"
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
    </Card>
  );
}
