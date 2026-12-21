"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import TitlePage from "@/components/TitlePage";
import JoshDiv from "@/components/DivAnimation";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useAppSelector } from "@/store/hooks";
import { useHostLocation } from "@/hooks/use-host-location";
import { useDistanceUnits } from "@/hooks/use-distance-units";
import SkillIcon from "@/components/SkillIcon";
import { resolveGroupPeople, type GroupPerson } from "@/lib/group-chat";
import { fetchNearbyHirePosts, type NearbyHirePost } from "@/lib/hire-posts";
import HirePostCard from "../components/HirePostCard";

// Mirrors _AllHirePostsScreen in workers_for_hire_section.dart — the full
// "Workers for hire" list, with the same filters as HireFilters in
// hire_post_filters.dart (skill, distance, posted-recency, sort). No shared
// filter-bar component exists on the site yet, so this mirrors the
// chip/sheet interaction pattern already established on the worker Browse
// page rather than importing one.

type Posted = "any" | "today" | "week";
type Sort = "newest" | "nearest";

// Fixed distance bands shown in the host's own unit (miles in the US, km in
// the Philippines and elsewhere — useDistanceUnits already picks the unit,
// these are just the stop numbers within it) — null is the unbounded last
// tier ("More than 50"), same "within X / no cap" shape as RADIUS_OPTIONS
// on the worker Browse page.
const DISTANCE_STOPS: (number | null)[] = [1, 5, 10, 50, null];

function chipClass(active: boolean) {
  return cn(
    "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
    active ? "border-worker bg-worker-tint text-(--worker-text)" : "border-hairline text-muted-foreground hover:bg-accent"
  );
}

// Plain module-level helper (not inlined in the useMemo below) since
// Date.now() is an impure call the React Compiler won't allow directly in
// a hook body.
function filterAndSortHirePosts(
  posts: NearbyHirePost[],
  { skill, rangeKm, posted, sort }: { skill: string | null; rangeKm: number | null; posted: Posted; sort: Sort }
): NearbyHirePost[] {
  const now = Date.now();
  const postedCutoff = posted === "today" ? now - 86_400_000 : posted === "week" ? now - 7 * 86_400_000 : null;
  const list = posts.filter(({ post, km }) => {
    if (skill && !post.skills.includes(skill)) return false;
    if (rangeKm != null && km > rangeKm) return false;
    if (postedCutoff != null && (post.createdAt?.getTime() ?? 0) < postedCutoff) return false;
    return true;
  });
  return [...list].sort((a, b) =>
    sort === "nearest" ? a.km - b.km : (b.post.createdAt?.getTime() ?? 0) - (a.post.createdAt?.getTime() ?? 0)
  );
}

export default function WorkersForHirePage() {
  const uid = useAppSelector((root) => root.user.authUser?.uid);
  const myLocation = useHostLocation();
  const units = useDistanceUnits();

  const [posts, setPosts] = useState<NearbyHirePost[] | null>(null);
  const [people, setPeople] = useState<Map<string, GroupPerson>>(new Map());

  const [skill, setSkill] = useState<string | null>(null);
  const [skillPickerOpen, setSkillPickerOpen] = useState(false);
  const [skillQuery, setSkillQuery] = useState("");
  const [distance, setDistance] = useState<number | null>(10);
  const [posted, setPosted] = useState<Posted>("any");
  const [sort, setSort] = useState<Sort>("newest");

  useEffect(() => {
    if (!uid || !myLocation) return;
    let cancelled = false;
    fetchNearbyHirePosts(myLocation, uid)
      .then((fetched) => {
        if (cancelled) return;
        setPosts(fetched);
        resolveGroupPeople(fetched.map((f) => f.post.workerId)).then((map) => {
          if (!cancelled) setPeople(map);
        });
      })
      .catch((err) => {
        console.error("Failed to load workers for hire:", err);
        if (!cancelled) setPosts([]);
      });
    return () => {
      cancelled = true;
    };
    // myLocation is a fresh object each render — depending on its lat/lng
    // instead avoids refetching on every identity change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, myLocation?.lat, myLocation?.lng]);

  const availableSkills = useMemo(() => {
    const set = new Set<string>();
    for (const { post } of posts ?? []) for (const s of post.skills) set.add(s);
    if (skill) set.add(skill);
    return [...set].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  }, [posts, skill]);

  const filteredSkillOptions = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    return q ? availableSkills.filter((s) => s.toLowerCase().includes(q)) : availableSkills;
  }, [availableSkills, skillQuery]);

  const rangeKm = distance == null ? null : units.toKm(distance);
  const filtered = useMemo(
    () => filterAndSortHirePosts(posts ?? [], { skill, rangeKm, posted, sort }),
    [posts, skill, rangeKm, posted, sort]
  );

  return (
    <JoshDiv>
      <TitlePage title="Workers for hire" description="Workers nearby who are available right now." />

      {!myLocation ? (
        <p className="mt-6 text-sm text-muted">Allow location access to see workers near you.</p>
      ) : (
        <div className="mx-auto mt-6 max-w-xl space-y-4">
          <Card>
            <CardContent className="py-4">
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-1.5">
                  <Label className="text-xs text-muted">Skill</Label>
                  <Popover
                    open={skillPickerOpen}
                    onOpenChange={(open) => {
                      setSkillPickerOpen(open);
                      if (!open) setSkillQuery("");
                    }}
                  >
                    <PopoverTrigger
                      render={<button type="button" />}
                      className="flex h-8 min-w-36 items-center gap-1.5 rounded-full border border-hairline bg-transparent px-3 text-xs font-medium text-muted-foreground hover:bg-accent data-[state=open]:border-worker data-[state=open]:bg-worker-tint data-[state=open]:text-(--worker-text)"
                    >
                      {skill && <SkillIcon skillName={skill} size={12} />}
                      <span className="flex-1 truncate text-left">{skill ?? "Any skill"}</span>
                      <ChevronsUpDown className="size-3 shrink-0" />
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-64 p-0">
                      <div className="p-2">
                        <Input autoFocus value={skillQuery} onChange={(e) => setSkillQuery(e.target.value)} placeholder="Search skills" />
                      </div>
                      <div className="max-h-64 overflow-y-auto border-t border-border">
                        <button
                          type="button"
                          onClick={() => {
                            setSkill(null);
                            setSkillPickerOpen(false);
                          }}
                          className={cn("flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent", skill === null && "bg-worker-tint")}
                        >
                          <span className="flex-1">Any skill</span>
                          {skill === null && <Check className="size-4 shrink-0 text-(--worker-text)" />}
                        </button>
                        {filteredSkillOptions.length > 0 ? (
                          filteredSkillOptions.map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => {
                                setSkill(skill === s ? null : s);
                                setSkillPickerOpen(false);
                              }}
                              className={cn("flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent", skill === s && "bg-worker-tint")}
                            >
                              <SkillIcon skillName={s} size={14} />
                              <span className="flex-1 truncate">{s}</span>
                              {skill === s && <Check className="size-4 shrink-0 text-(--worker-text)" />}
                            </button>
                          ))
                        ) : (
                          <p className="p-3 text-center text-xs text-muted">No skills match.</p>
                        )}
                      </div>
                    </PopoverContent>
                  </Popover>
                </div>

                <div className="flex items-center gap-1.5">
                  <Label className="text-xs text-muted">Distance</Label>
                  {DISTANCE_STOPS.map((stop) => (
                    <button
                      key={stop ?? "unbounded"}
                      type="button"
                      className={chipClass(distance === stop)}
                      onClick={() => setDistance(stop)}
                    >
                      {stop == null ? `More than 50 ${units.unit}` : `${stop} ${units.unit}`}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <Label className="text-xs text-muted">Posted</Label>
                  {(["any", "today", "week"] as Posted[]).map((p) => (
                    <button key={p} type="button" className={chipClass(posted === p)} onClick={() => setPosted(p)}>
                      {p === "any" ? "Any time" : p === "today" ? "Today" : "This week"}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <Label className="text-xs text-muted">Sort</Label>
                  {(["newest", "nearest"] as Sort[]).map((s) => (
                    <button key={s} type="button" className={chipClass(sort === s)} onClick={() => setSort(s)}>
                      {s === "newest" ? "Newest" : "Nearest"}
                    </button>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          {posts == null ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-40 w-full rounded-2xl" />
              <Skeleton className="h-40 w-full rounded-2xl" />
              <Skeleton className="h-40 w-full rounded-2xl" />
              <Skeleton className="h-40 w-full rounded-2xl" />
            </div>
          ) : filtered.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted">No workers match these filters.</CardContent>
            </Card>
          ) : (
            <div className="flex flex-col gap-3">
              {filtered.map(({ post, km }) => (
                <HirePostCard key={post.id} post={post} km={km} person={people.get(post.workerId)} />
              ))}
            </div>
          )}
        </div>
      )}
    </JoshDiv>
  );
}
