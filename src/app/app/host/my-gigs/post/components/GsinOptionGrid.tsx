"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { LayoutGrid } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { GigTypeKey } from "@/lib/gsin-task-types";
import { GIG_TYPE_BADGE_CLASSES } from "@/lib/earnings";

// Labels for the badge row below — shown on subcategory cards only
// (showGigTypes): the gig types an admin allowed in the GSIN Library, or all
// three when unrestricted. Category cards never render one. Spelled out in full
// rather than abbreviated ("O" for Open read as a zero at a glance). Colors
// reuse the site's existing quick/open/offered color coding (see
// GIG_TYPE_BADGE_CLASSES) instead of inventing new ones.
const GIG_TYPE_LABEL: Record<GigTypeKey, string> = { quick: "Quick", open: "Open", offered: "Offered" };

interface GsinOption {
  id: string;
  name: string;
  iconUrl: string | null;
  // Which gig type(s) an admin restricted this one to (GSIN Library) — only
  // ever present on subcategories. null/absent means unrestricted (all three).
  allowedGigTypes?: GigTypeKey[] | null;
}

export function GsinIcon({ iconUrl, size = 20 }: { iconUrl: string | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (iconUrl && !failed) {
    return (
      // Iconify's /svg endpoint renders in solid black with no color param,
      // and `<img>` can't pick that up via currentColor the way an inlined
      // SVG would — invert in dark mode so the icon doesn't vanish against a
      // dark tile background.
      // eslint-disable-next-line @next/next/no-img-element -- external Iconify SVG, not a static asset next/image can optimize
      <img src={iconUrl} width={size} height={size} alt="" onError={() => setFailed(true)} className="dark:invert" />
    );
  }
  return <LayoutGrid size={size} />;
}

interface GsinOptionGridProps<T extends GsinOption> {
  options: T[] | null;
  selectedId?: string | null;
  onSelect: (option: T) => void;
  emptyMessage: string;
  /** Subcategory cards: show which gig types can be posted (all three when unrestricted). */
  showGigTypes?: boolean;
}

const ALL_GIG_TYPES: GigTypeKey[] = ["quick", "open", "offered"];

// Shared presentational grid for the category and subcategory steps of the
// new posting flow — a flex-wrap row of icon+name cards, host-tinted when
// selected. Pure rendering only; each step's own component owns fetching.
export default function GsinOptionGrid<T extends GsinOption>({ options, selectedId, onSelect, emptyMessage, showGigTypes = false }: GsinOptionGridProps<T>) {
  if (options == null) {
    return (
      <div className="flex flex-wrap gap-3">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className={cn("w-[10.5rem] shrink-0 rounded-xl", showGigTypes ? "h-36" : "h-28")} />
        ))}
      </div>
    );
  }

  if (options.length === 0) {
    return <p className="text-sm text-muted">{emptyMessage}</p>;
  }

  return (
    // Fixed-width cards that wrap; cards in a row stretch to the same height.
    // Inside: icon on top, the name in a fixed two-line slot, gig-type badges
    // on one row pinned to the bottom — so cards line up whatever the name.
    <div className="flex flex-wrap gap-3">
      {options.map((option, index) => {
        const selected = option.id === selectedId;
        const allowed = option.allowedGigTypes && option.allowedGigTypes.length > 0 ? option.allowedGigTypes : ALL_GIG_TYPES;
        const restricted = showGigTypes ? allowed : null;
        return (
          <motion.div
            key={option.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, delay: Math.min(index * 0.04, 0.4) }}
            className="w-[10.5rem] shrink-0"
          >
            <Card
              role="button"
              tabIndex={0}
              aria-pressed={selected}
              onClick={() => onSelect(option)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(option);
                }
              }}
              className={cn(
                "flex h-full cursor-pointer flex-col items-center gap-2 border-2 px-3 text-center transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                // Room for the badge row only on cards that have one (subcategories).
                showGigTypes ? "min-h-36 pt-4 pb-3" : "py-4",
                selected ? "border-host bg-host-tint" : "border-transparent"
              )}
            >
              <div
                className={cn(
                  "flex size-10 shrink-0 items-center justify-center rounded-xl",
                  selected ? "bg-host text-on-host" : "bg-muted/15 text-muted-foreground"
                )}
              >
                <GsinIcon iconUrl={option.iconUrl} />
              </div>
              <div className="flex min-h-[2.8em] items-center justify-center text-xs leading-[1.4]">
                <p className={cn("line-clamp-2 font-medium", selected ? "text-(--host-text)" : "text-ink")}>{option.name}</p>
              </div>
              {restricted && (
                <div className="mt-auto flex flex-nowrap items-center justify-center gap-1" title={`Can be posted as: ${restricted.map((t) => GIG_TYPE_LABEL[t]).join(", ")}`}>
                  {restricted.map((t) => (
                    <Badge key={t} className={cn("h-4 px-1.5 text-[10px] font-medium", GIG_TYPE_BADGE_CLASSES[t])}>
                      {GIG_TYPE_LABEL[t]}
                    </Badge>
                  ))}
                </div>
              )}
            </Card>
          </motion.div>
        );
      })}
    </div>
  );
}
