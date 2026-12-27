"use client";
import * as React from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Pick } from "@/components/ui/select";
import { PageHeader } from "@/components/common/page-header";
import { Chip } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { CardSkeleton, DishCard } from "@/components/customer/cards";
import { api } from "@/lib/api";
import { useUrlParams } from "@/lib/hooks";
import { useLocation } from "@/lib/location";
import type { Category, Dish, Paged } from "@/lib/types";
import { cn } from "@/lib/utils";

function CategoriesInner() {
  const { loc } = useLocation();
  const { get, patch } = useUrlParams();
  const slug = get("c");
  const diet = get("diet");
  const sort = get("sort") || "recommended";
  const cats = useQuery({ queryKey: ["categories"], queryFn: () => api.get<{ items: Category[] }>("/categories"), staleTime: 10 * 60_000 });
  const active = cats.data?.items.find((c) => c.slug === slug);

  const dishes = useInfiniteQuery({
    queryKey: ["category-dishes", slug, diet, sort, loc.lat.toFixed(3), loc.lng.toFixed(3)],
    enabled: !!slug,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.get<Paged<Dish>>("/food", { category: slug, diet: diet || undefined, sort, lat: loc.lat, lng: loc.lng, page: pageParam as number, page_size: 12 }),
    getNextPageParam: (l) => (l.has_more ? l.page + 1 : undefined),
  });
  const items = dishes.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div>
      <PageHeader title="Categories" description="Browse by what you feel like eating." />
      {cats.isLoading && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">{Array.from({ length: 12 }).map((_, i) => <div key={i} className="skeleton h-28 rounded-2xl" />)}</div>}
      {cats.isError && <ErrorState error={cats.error} onRetry={() => cats.refetch()} />}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" role="group" aria-label="Food categories">
        {cats.data?.items.map((c) => (
          <button key={c.id} type="button" aria-pressed={slug === c.slug} onClick={() => patch({ c: slug === c.slug ? "" : c.slug })} style={{ ["--h" as any]: c.hue }} className={cn("group flex flex-col items-center gap-1.5 rounded-2xl border p-4 text-center transition hover:-translate-y-0.5 hover:shadow-lift", "bg-[linear-gradient(135deg,hsl(var(--h)_85%_94%),hsl(calc(var(--h)+30)_80%_88%))] dark:bg-[linear-gradient(135deg,hsl(var(--h)_35%_20%),hsl(calc(var(--h)+30)_35%_14%))]", slug === c.slug && "ring-2 ring-primary")}>
            <span className="text-4xl transition group-hover:scale-110" aria-hidden>{c.emoji}</span>
            <span className="text-sm font-bold">{c.name}</span>
            <span className="text-[11px] text-muted-foreground">{c.dish_count} dishes</span>
          </button>
        ))}
      </div>

      {slug && (
        <section className="mt-8" aria-live="polite">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-2xl font-semibold">{active ? `${active.emoji} ${active.name}` : "Dishes"}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <Chip active={diet === "veg"} onClick={() => patch({ diet: diet === "veg" ? "" : "veg" })}>🟢 Veg</Chip>
              <Pick className="w-44" value={sort} onChange={(v) => patch({ sort: v === "recommended" ? "" : v })} options={[{ value: "recommended", label: "Recommended" }, { value: "rating", label: "Rating" }, { value: "eta", label: "Delivery time" }, { value: "price_low", label: "Price: low to high" }, { value: "price_high", label: "Price: high to low" }]} />
            </div>
          </div>
          {dishes.isLoading && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <CardSkeleton key={i} variant="dish" />)}</div>}
          {dishes.isError && <ErrorState error={dishes.error} onRetry={() => dishes.refetch()} />}
          {dishes.isSuccess && items.length === 0 && <EmptyState emoji="🍽️" title="Nothing here for your filters" description="Try another category or remove the veg filter." />}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{items.map((d) => <DishCard key={d.id} dish={d} />)}</div>
          {dishes.hasNextPage && <div className="mt-8 flex justify-center"><Button variant="outline" size="lg" loading={dishes.isFetchingNextPage} onClick={() => dishes.fetchNextPage()}>Load more</Button></div>}
        </section>
      )}
    </div>
  );
}

export default function CategoriesPage() {
  return (
    <React.Suspense fallback={null}>
      <CategoriesInner />
    </React.Suspense>
  );
}
