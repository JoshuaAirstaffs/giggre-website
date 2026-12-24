"use client";

import { useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import GsinOptionGrid from "./GsinOptionGrid";
import {
  loadGsinCategories,
  loadGsinSubcategories,
  type GsinCategoryOption,
  type GsinSubcategoryOption,
} from "@/lib/gsin-task-types";

interface CategoryGridProps {
  onSelect: (category: GsinCategoryOption, subcategory: GsinSubcategoryOption) => void;
}

// First two steps of the new posting flow: pick a GSIN category, then one of
// its subcategories — categories have no icon of their own in Firestore
// (loadGsinCategories borrows one from a subcategory), subcategories do.
export default function CategoryGrid({ onSelect }: CategoryGridProps) {
  const [categories, setCategories] = useState<GsinCategoryOption[] | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<GsinCategoryOption | null>(null);
  const [subcategories, setSubcategories] = useState<GsinSubcategoryOption[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadGsinCategories().then((fetched) => {
      if (!cancelled) setCategories(fetched);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedCategory) {
      // Clearing stale subcategories on "back", not reacting to subcategories itself.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSubcategories(null);
      return;
    }
    let cancelled = false;
    loadGsinSubcategories(selectedCategory.id).then((fetched) => {
      if (!cancelled) setSubcategories(fetched);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedCategory]);

  if (selectedCategory) {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon-sm" aria-label="Back to categories" onClick={() => setSelectedCategory(null)}>
            <ChevronLeft className="size-4" />
          </Button>
          <p className="text-sm font-medium text-ink">
            Select subcategory <span className="text-muted">· {selectedCategory.name}</span>
          </p>
        </div>
        <GsinOptionGrid
          options={subcategories}
          showGigTypes
          onSelect={(subcategory) => onSelect(selectedCategory, subcategory)}
          emptyMessage="No subcategories are set up yet."
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm font-medium text-ink">Select category</p>
      <GsinOptionGrid options={categories} onSelect={setSelectedCategory} emptyMessage="No categories are set up yet." />
    </div>
  );
}
