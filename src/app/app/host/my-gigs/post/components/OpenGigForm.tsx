"use client";

import { useUnverifiedLimitGuard } from "@/components/UnverifiedLimit";
import { checkCustomTaskType, OTHER_TASK_TYPE, TaskTypeSelect } from "./TaskTypeSelect";
import { GigPhotosInput } from "./GigPhotosInput";
import { uploadGigImages } from "@/lib/gig-images";
import { SkillSelect, isCustomSkill } from "./SkillSelect";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FileText, ListChecks, MapPin, UserSearch } from "lucide-react";
import { useAppSelector } from "@/store/hooks";
import { fetchSkillNames } from "@/lib/browse-gigs";
import { consumePostAgainPrefill } from "@/lib/post-again";
import {
  EXPERIENCE_LEVEL_OPTIONS,
  postOpenGig,
  updateOpenGig,
  type EditGigData,
  type ExperienceLevel,
} from "@/lib/post-gig";
import { ensureRouteRulesLoaded, isRouteSkill } from "@/lib/gig-route";
import { useCommonGigFields } from "./useCommonGigFields";
import { CommonGigDetails, CommonGigSchedule } from "./CommonGigFields";

interface OpenGigFormProps {
  editGig?: EditGigData | null;
}

export default function OpenGigForm({ editGig }: OpenGigFormProps) {
  const router = useRouter();
  const { authUser, profile } = useAppSelector((root) => root.user);
  const {
    fields,
    setField,
    setLocation,
    locating,
    captureLocation,
    setDropoffLocation,
    dropoffLocating,
    captureDropoffLocation,
    reset,
    seedFields,
    validateCommon,
    checkContent,
    getScheduledDate,
    resolvePayFields,
    resolveWorkDuration,
    currencyCode,
  } = useCommonGigFields();
  // Unverified earning limit (same check as the app before posting).
  const { guard: limitGuard, dialog: limitDialog } = useUnverifiedLimitGuard();
  const [skills, setSkills] = useState<string[]>([]);
  const [requiredSkill, setRequiredSkill] = useState(editGig?.requiredSkill ?? "");
  // GSIN task type — shown once the admin has set up task types, then required.
  const [taskTypeId, setTaskTypeId] = useState(editGig?.taskTypeId ?? (editGig?.customTaskType ? OTHER_TASK_TYPE : ""));
  const [customTaskType, setCustomTaskType] = useState(editGig?.customTaskType ?? "");
  const [hasTaskTypes, setHasTaskTypes] = useState(false);
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>(editGig?.experienceLevel ?? "entry");
  const [submitting, setSubmitting] = useState(false);
  // Gig photos (optional, up to 5) — uploaded when the gig is posted.
  const [photos, setPhotos] = useState<File[]>([]);
  const [lastGigId, setLastGigId] = useState<string | null>(null);
  // Bumped once the admin-extensible route rules (Firestore skills/task
  // types, see lib/gig-route.ts) finish loading, so isRouteSkill picks up
  // anything beyond the built-in name list without needing another
  // unrelated re-render first.
  const [, setRouteRulesVersion] = useState(0);
  const isRouteGig = isRouteSkill(requiredSkill);

  useEffect(() => {
    ensureRouteRulesLoaded().then(() => setRouteRulesVersion((v) => v + 1));
  }, []);

  // Seeds every field from the gig being edited — the parent page keys this
  // component by editGig?.gigId (same remount-on-resolve pattern post/page.tsx
  // already uses for preselectedWorker), so this instance only ever mounts
  // once editGig has its final value.
  useEffect(() => {
    if (!editGig) return;
    seedFields(editGig);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Firestore's `skills` collection requires an authenticated read
    // (isAuth() in the rules) — without this gate, the request can fire
    // before the client's auth token is attached yet, right after a fresh
    // page load, and fail with "Missing or insufficient permissions."
    if (!authUser?.uid) return;
    fetchSkillNames()
      .then(setSkills)
      .catch((err) => console.error("Failed to load skills:", err));
  }, [authUser?.uid]);

  // "Post Again" from a past gig's detail page (see post-again.ts) — seeds
  // everything except schedule/location, which stay blank for the host to
  // set fresh. Runs once on mount; harmless no-op on a dev StrictMode
  // double-invoke since the prefill is already cleared after the first run.
  useEffect(() => {
    if (editGig) return;
    const prefill = consumePostAgainPrefill("open");
    if (!prefill) return;
    setField("title", prefill.title);
    setField("description", prefill.description);
    setField("payType", prefill.payType);
    setField("budget", String(prefill.amount));
    setField("workDurationHours", prefill.workDurationHours != null ? String(prefill.workDurationHours) : "");
    setField("workerSlots", String(prefill.workerSlots));
    // Seeding one-shot prefill state on mount, not reacting to anything —
    // same justification as useCommonGigFields' own reset-before-resubscribe
    // effects elsewhere in this codebase.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (prefill.requiredSkill) setRequiredSkill(prefill.requiredSkill);
    if (prefill.experienceLevel) setExperienceLevel(prefill.experienceLevel);
    toast.info(`Prefilled from "${prefill.title}" — pick a new date and time.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubmit() {
    if (!authUser?.uid) return;
    const error = validateCommon();
    if (error) return toast.error(error);
    if (!requiredSkill.trim()) return toast.error("Choose the skill this gig needs, or type it under Other.");
    if (requiredSkill.trim().length < 2) return toast.error("Type the skill this gig needs (at least 2 letters).");
    if (!editGig && hasTaskTypes && !taskTypeId) return toast.error("Choose what kind of task this is.");
    const custom = !editGig && taskTypeId === OTHER_TASK_TYPE ? checkCustomTaskType(customTaskType) : null;
    if (custom && "error" in custom) return toast.error(custom.error);
    const customTask = custom && "value" in custom ? custom.value : undefined;
    if (isRouteGig && !fields.dropoffLocation) return toast.error("Add a drop-off point for this skill.");
    if (isRouteGig && fields.deliveryPayer === "receiver" && !fields.receiverName.trim()) {
      return toast.error("Add the receiver's name.");
    }
    const contentError = await checkContent(customTask);
    if (contentError) return toast.error(contentError);

    if (!(await limitGuard({ amount: resolvePayFields().budget * Math.max(1, Number(fields.workerSlots) || 1), currencyCode, action: "post" }))) return;
    setSubmitting(true);
    try {
      // Photos first, so a gig is never posted with some of them missing.
      let images: string[] = [];
      if (!editGig && photos.length) {
        try {
          images = await uploadGigImages(authUser.uid, photos);
        } catch (err) {
          console.error("Gig photo upload failed:", err);
          toast.error("Couldn't upload the photos. Check your connection and try again.");
          return;
        }
      }
      const input = {
        hostId: authUser.uid,
        hostName: profile?.name ?? "",
        title: fields.title.trim(),
        description: fields.description.trim(),
        ...resolvePayFields(),
        workDurationHours: resolveWorkDuration(),
        currencyCode,
        location: fields.location!,
        address: fields.address.trim(),
        place: fields.place,
        scheduledDate: getScheduledDate(),
        workerSlots: Number(fields.workerSlots),
        requiredSkill: requiredSkill.trim(),
        experienceLevel,
        customSkill: isCustomSkill(requiredSkill, skills),
        taskTypeId: taskTypeId && taskTypeId !== OTHER_TASK_TYPE ? taskTypeId : undefined,
        customTaskType: customTask,
        dropoffLocation: isRouteGig ? fields.dropoffLocation : null,
        dropoffAddress: isRouteGig ? fields.dropoffAddress.trim() : undefined,
        dropoffPlace: isRouteGig ? fields.dropoffPlace : null,
        deliveryPayer: isRouteGig ? fields.deliveryPayer : undefined,
        receiverName: isRouteGig ? fields.receiverName.trim() : undefined,
        receiverPhone: isRouteGig ? fields.receiverPhone.trim() : undefined,
      };
      if (editGig) {
        await updateOpenGig(editGig.gigId, input);
        toast.success("Gig updated!");
        router.push(`/app/host/my-gigs/open/${editGig.gigId}`);
        return;
      }
      const gigId = await postOpenGig({ ...input, images });
      toast.success("Gig Successfully Posted");
      setLastGigId(gigId);
      reset();
      setPhotos([]);
      setRequiredSkill("");
      setTaskTypeId("");
      setExperienceLevel("entry");
    } catch (err) {
      console.error(editGig ? "Failed to update open gig:" : "Failed to post open gig:", err);
      toast.error(editGig ? "Couldn't save changes. Please try again." : "Couldn't post your gig. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="lg:flex lg:items-start lg:gap-4">
      {limitDialog}

      {/* Narrow field column — same shape as DeliveryGigForm's sidebar, just
          with Open Gig's own fields in place of the delivery-specific ones. */}
      <div className="space-y-3 lg:w-[23rem] lg:shrink-0">
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <FileText className="size-4 text-muted-foreground" aria-hidden="true" />
              Gig details
            </CardTitle>
            <CardDescription>Open gigs are visible to every nearby worker with the right skill — you choose who to accept from the applicants.</CardDescription>
          </CardHeader>
          <CardContent>
            <CommonGigDetails fields={fields} setField={setField} currencyCode={currencyCode} />
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <ListChecks className="size-4 text-muted-foreground" aria-hidden="true" />
              Skill &amp; task type
            </CardTitle>
            <CardDescription>The skill this gig needs, what kind of task it is, and optional photos.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <SkillSelect value={requiredSkill} onChange={setRequiredSkill} skills={skills} />
            <TaskTypeSelect value={taskTypeId} onChange={setTaskTypeId} customValue={customTaskType} onCustomChange={setCustomTaskType} skill={requiredSkill} onAvailable={setHasTaskTypes} disabled={!!editGig} />
            {!editGig && <GigPhotosInput files={photos} onChange={setPhotos} />}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <UserSearch className="size-4 text-muted-foreground" aria-hidden="true" />
              Experience level
            </CardTitle>
            <CardDescription>The experience level a worker needs to apply.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex gap-2">
              {EXPERIENCE_LEVEL_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setExperienceLevel(opt.value)}
                  className={
                    opt.value === experienceLevel
                      ? "flex-1 rounded-lg border border-worker bg-worker-tint py-2 text-center text-xs font-bold text-(--worker-text)"
                      : "flex-1 rounded-lg border border-hairline py-2 text-center text-xs text-muted"
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        <div className="space-y-1.5">
          <Button onClick={handleSubmit} disabled={submitting} className="w-full p-6 bg-worker text-white hover:bg-(--worker-end)">
            {editGig ? (submitting ? "Saving…" : "Save Changes") : submitting ? "Posting…" : "Post Open Gig"}
          </Button>
          {!editGig && lastGigId && (
            <p className="text-center text-xs text-muted">
              Gig ID (open_gigs): <code className="font-mono">{lastGigId}</code>
            </p>
          )}
        </div>
      </div>

      {/* Wide sticky column — mirrors DeliveryGigForm's map column; here it's
          the schedule/location card (which already contains its own small map
          via CommonGigSchedule's LocationMapPicker). */}
      <div className="mt-3 lg:sticky lg:top-6 lg:mt-0 lg:min-w-0 lg:flex-1">
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <MapPin className="size-4 text-muted-foreground" aria-hidden="true" />
              Schedule &amp; location
            </CardTitle>
            <CardDescription>When this happens, and where the worker needs to be.</CardDescription>
          </CardHeader>
          <CardContent>
            <CommonGigSchedule
              fields={fields}
              setField={setField}
              setLocation={setLocation}
              locating={locating}
              captureLocation={captureLocation}
              isRouteGig={isRouteGig}
              setDropoffLocation={setDropoffLocation}
              dropoffLocating={dropoffLocating}
              captureDropoffLocation={captureDropoffLocation}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
