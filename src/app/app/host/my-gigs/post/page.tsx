"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft, Sparkles, Users, UserSearch, type LucideIcon } from "lucide-react";
import TitlePage from "@/components/TitlePage";
import JoshDiv from "@/components/DivAnimation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { fetchGigForEdit, fetchWorkerByUid, type EditGigData, type WorkerLookupResult } from "@/lib/post-gig";
import CategoryGrid from "./components/CategoryGrid";
import GsinOptionGrid, { GsinIcon } from "./components/GsinOptionGrid";
import DeliveryDashboard from "./components/DeliveryDashboard";
import DeliveryGigForm from "./components/DeliveryGigForm";
import QuickGigForm from "./components/QuickGigForm";
import OpenGigForm from "./components/OpenGigForm";
import OfferedGigForm from "./components/OfferedGigForm";
import { loadGsinSubcategories, type GigTypeKey, type GsinCategoryOption, type GsinSubcategoryOption } from "@/lib/gsin-task-types";

// The only category with a dedicated dashboard+map flow — see
// proud-honking-pnueli.md. Matched by name since GsinCategoryOption has no
// admin-assigned type/kind — a substring check rather than an exact match,
// since admins can (and did, in prod) name this category "Delivery &
// Courier" rather than the dev-seed name "Delivery Services". Every other
// category falls back to the Quick/Open/Offered tabs below, styled with the
// same sidebar+map layout.
function isDeliveryCategory(name: string | undefined): boolean {
  return !!name && name.trim().toLowerCase().includes("delivery");
}
const TAB_VALUES = new Set(["quick", "open", "offered"]);
const EDIT_GIG_TYPES = new Set(["open", "offered"]);

// Every gig type, in display order — filtered per sub-category down to
// whichever one(s) an admin allowed (GsinSubcategoryOption.allowedGigTypes,
// set in the GSIN Library; null means unrestricted, i.e. all three).
const ALL_GIG_TYPES: GigTypeKey[] = ["quick", "open", "offered"];
const GIG_TYPE_TABS: { value: GigTypeKey; label: string; icon: LucideIcon; activeClass: string }[] = [
  { value: "quick", label: "Quick", icon: Sparkles, activeClass: "data-active:bg-(--quick-start) data-active:text-white" },
  { value: "open", label: "Open", icon: Users, activeClass: "data-active:bg-worker data-active:text-white" },
  { value: "offered", label: "Offered", icon: UserSearch, activeClass: "data-active:bg-(--offered-start) data-active:text-white" },
];

function PostGigPageContent() {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const workerId = searchParams.get("workerId");
  const editId = searchParams.get("editId");
  const defaultTab = tabParam && TAB_VALUES.has(tabParam) ? tabParam : "quick";
  const [preselectedWorker, setPreselectedWorker] = useState<WorkerLookupResult | null>(null);
  const [editGig, setEditGig] = useState<EditGigData | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<GsinCategoryOption | null>(null);
  const [selectedSubcategory, setSelectedSubcategory] = useState<GsinSubcategoryOption | null>(null);

  // Delivery Services lands on the "My Deliveries" dashboard (active/history
  // bookings + map) first, same as the demo prototype's own entry screen for
  // this category — "+ Create new delivery gig" is what reveals the actual
  // DeliveryGigForm. Reset to false any time the subcategory selection
  // changes, so coming back to Delivery Services always starts at the
  // dashboard rather than mid-form.
  const [showDeliveryForm, setShowDeliveryForm] = useState(false);

  // "Change" on the collapsed summary chip opens this instead of resetting
  // straight back to the full category picker — swapping to a sibling
  // subcategory is the common case, so it shouldn't force re-picking the
  // category too. Loaded fresh each open rather than cached from CategoryGrid,
  // since that component unmounts once a subcategory is picked.
  const [subcategoryModalOpen, setSubcategoryModalOpen] = useState(false);
  const [siblingSubcategories, setSiblingSubcategories] = useState<GsinSubcategoryOption[] | null>(null);

  useEffect(() => {
    if (!subcategoryModalOpen || !selectedCategory) return;
    let cancelled = false;
    // Clearing stale sibling subcategories from a previous open, not reacting
    // to siblingSubcategories itself.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSiblingSubcategories(null);
    loadGsinSubcategories(selectedCategory.id).then((fetched) => {
      if (!cancelled) setSiblingSubcategories(fetched);
    });
    return () => {
      cancelled = true;
    };
  }, [subcategoryModalOpen, selectedCategory]);

  // Arriving from the Favorites page's "Quick Offer" button
  // (?tab=offered&workerId=...) — re-fetch that worker fresh rather than
  // threading their whole profile through the URL. Skips category selection
  // entirely, same as editing does below.
  useEffect(() => {
    if (!workerId) return;
    let cancelled = false;
    fetchWorkerByUid(workerId)
      .then((worker) => {
        if (!cancelled) setPreselectedWorker(worker);
      })
      .catch((err) => console.error("Failed to load preselected worker:", err));
    return () => {
      cancelled = true;
    };
  }, [workerId]);

  // Arriving from a gig's detail page "Edit" button (?tab=open|offered&editId=...)
  // — fetched here (not inside the form) so OpenGigForm/OfferedGigForm, keyed
  // by editGig?.gigId below, only ever mount once this has its final value,
  // the same resolve-then-remount pattern already used for preselectedWorker.
  useEffect(() => {
    if (!editId || !tabParam || !EDIT_GIG_TYPES.has(tabParam)) return;
    let cancelled = false;
    fetchGigForEdit(tabParam as "open" | "offered", editId)
      .then((gig) => {
        if (cancelled) return;
        if (!gig) {
          toast.error("Couldn't find that gig to edit.");
          return;
        }
        setEditGig(gig);
      })
      .catch((err) => {
        console.error("Failed to load gig for editing:", err);
        if (!cancelled) toast.error("Couldn't load that gig. Please try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [editId, tabParam]);

  // Editing, or a preselected worker from "Quick Offer" — both bypass the
  // category picker entirely and jump straight to the relevant tab, same as
  // before the GSIN category/subcategory step existed.
  const skipCategoryPicker = !!editId || !!workerId;

  // Which gig type tabs the selected sub-category's admin-set restriction
  // allows (see GIG_TYPE_TABS above) — recomputed whenever the host picks a
  // different sub-category.
  const allowedGigTypes = selectedSubcategory?.allowedGigTypes ?? ALL_GIG_TYPES;
  const subcategoryTabs = GIG_TYPE_TABS.filter((t) => allowedGigTypes.includes(t.value));
  const subcategoryDefaultTab =
    tabParam && allowedGigTypes.includes(tabParam as GigTypeKey) ? tabParam : (subcategoryTabs[0]?.value ?? "quick");

  return (
    <JoshDiv>
      <TitlePage
        title={editGig ? "Edit gig" : "Post a gig"}
        description={editGig ? `Editing "${editGig.title}"` : "Choose how you want to get this job done"}
      />

      {skipCategoryPicker ? (
        <div className="mt-6">
          <Tabs defaultValue={defaultTab}>
            <TabsList className="bg-secondary">
              <TabsTrigger value="quick" className="gap-1.5 data-active:bg-(--quick-start) data-active:text-white">
                <Sparkles className="size-3.5" />
                Quick
              </TabsTrigger>
              <TabsTrigger value="open" className="gap-1.5 data-active:bg-worker data-active:text-white">
                <Users className="size-3.5" />
                Open
              </TabsTrigger>
              <TabsTrigger value="offered" className="gap-1.5 data-active:bg-(--offered-start) data-active:text-white">
                <UserSearch className="size-3.5" />
                Offered
              </TabsTrigger>
            </TabsList>

            <TabsContent value="quick" className="mt-4">
              <QuickGigForm />
            </TabsContent>

            <TabsContent value="open" className="mt-4">
              <OpenGigForm key={editGig?.gigId ?? "none"} editGig={editGig} />
            </TabsContent>

            <TabsContent value="offered" className="mt-4">
              <OfferedGigForm
                key={editGig?.gigId ?? preselectedWorker?.uid ?? "none"}
                preselectedWorker={preselectedWorker}
                editGig={editGig}
              />
            </TabsContent>
          </Tabs>
        </div>
      ) : (
        <>
          <div className="mt-6 space-y-6">
            <AnimatePresence mode="wait" initial={true}>
              {selectedSubcategory && selectedCategory ? (
                <motion.div
                  key="chip"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2 }}
                  className="flex max-w-2xl items-center gap-2 rounded-lg border border-input bg-card p-2.5"
                >
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-host-tint text-(--host-text)">
                    <GsinIcon iconUrl={selectedSubcategory.iconUrl ?? selectedCategory.iconUrl} />
                  </div>
                  <p className="min-w-0 flex-1 truncate text-sm">
                    <span className="font-medium text-ink">{selectedSubcategory.name}</span>
                    <span className="text-muted"> · {selectedCategory.name}</span>
                  </p>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setSubcategoryModalOpen(true)}>
                    Change
                  </Button>
                </motion.div>
              ) : (
                <motion.div key="grid" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                  <CategoryGrid
                    onSelect={(category, subcategory) => {
                      setSelectedCategory(category);
                      setSelectedSubcategory(subcategory);
                      setShowDeliveryForm(false);
                    }}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <Dialog open={subcategoryModalOpen} onOpenChange={setSubcategoryModalOpen}>
            <DialogContent className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>Change subcategory</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                <GsinOptionGrid
                  options={siblingSubcategories}
                  showGigTypes
                  selectedId={selectedSubcategory?.id}
                  onSelect={(subcategory) => {
                    setSelectedSubcategory(subcategory);
                    setSubcategoryModalOpen(false);
                    setShowDeliveryForm(false);
                  }}
                  emptyMessage="No other subcategories are set up yet."
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    setSelectedCategory(null);
                    setSelectedSubcategory(null);
                    setSubcategoryModalOpen(false);
                    setShowDeliveryForm(false);
                  }}
                >
                  Pick a different category instead
                </Button>
              </div>
            </DialogContent>
          </Dialog>

          {/* Full-width, unlike the step-indicator/category column above —
              both the delivery dashboard/form and the Quick/Open/Offered tabs
              below are two-column layouts (narrow field/list sidebar + a
              large map that uses the rest of the available width), so
              centering them in a capped column would just waste space the
              map could use on large screens. */}
          {selectedSubcategory && isDeliveryCategory(selectedCategory?.name) && (
            <div className="mt-6">
              <AnimatePresence mode="wait" initial={true}>
                {showDeliveryForm ? (
                  <motion.div
                    key="form"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.25 }}
                    className="space-y-4"
                  >
                    <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => setShowDeliveryForm(false)}>
                      <ChevronLeft className="size-4" aria-hidden="true" />
                      Back to deliveries
                    </Button>
                    <DeliveryGigForm />
                  </motion.div>
                ) : (
                  <motion.div key="dashboard" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.25 }}>
                    <DeliveryDashboard onCreateNew={() => setShowDeliveryForm(true)} />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {selectedSubcategory && !isDeliveryCategory(selectedCategory?.name) && (
            <div className="mt-6">
              {/* Keyed by sub-category so switching to one with a different
                  allowed-gig-types set remounts with the right defaultValue
                  instead of keeping a now-hidden tab "selected" underneath. */}
              <Tabs key={selectedSubcategory.id} defaultValue={subcategoryDefaultTab}>
                <TabsList className="bg-secondary">
                  {subcategoryTabs.map(({ value, label, icon: Icon, activeClass }) => (
                    <TabsTrigger key={value} value={value} className={`gap-1.5 ${activeClass}`}>
                      <Icon className="size-3.5" />
                      {label}
                    </TabsTrigger>
                  ))}
                </TabsList>

                {subcategoryTabs.some((t) => t.value === "quick") && (
                  <TabsContent value="quick" className="mt-4">
                    <QuickGigForm />
                  </TabsContent>
                )}

                {subcategoryTabs.some((t) => t.value === "open") && (
                  <TabsContent value="open" className="mt-4">
                    <OpenGigForm />
                  </TabsContent>
                )}

                {subcategoryTabs.some((t) => t.value === "offered") && (
                  <TabsContent value="offered" className="mt-4">
                    <OfferedGigForm />
                  </TabsContent>
                )}
              </Tabs>
            </div>
          )}
        </>
      )}
    </JoshDiv>
  );
}

export default function PostGigPage() {
  return (
    <Suspense fallback={null}>
      <PostGigPageContent />
    </Suspense>
  );
}
