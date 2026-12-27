"use client";
import * as React from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { BadgePercent, Clock, Leaf, SlidersHorizontal, Star, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Pick } from "@/components/ui/select";
import { PageHeader } from "@/components/common/page-header";
import { Chip } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { CardSkeleton, RestaurantCard } from "@/components/customer/cards";
import { api } from "@/lib/api";
import { useCuisines, useUrlParams } from "@/lib/hooks";
import { useLocation } from "@/lib/location";
import type { Paged, Restaurant } from "@/lib/types";

const SORTS = [
  { value: "recommended", label: "Recommended" },
  { value: "rating", label: "Top rated" },
  { value: "eta", label: "Fastest delivery" },
  { value: "distance", label: "Nearest" },
  { value: "price_low", label: "Price: low to high" },
  { value: "price_high", label: "Price: high to low" },
];

function RestaurantsInner() {
  const { loc } = useLocation();
  const { get, patch, sp, clear } = useUrlParams();
  const cuisines = useCuisines();
  const selected = sp.getAll("cuisine");
  const sort = get("sort") || "recommended";
  const flags = { veg_only: get("veg") === "1", open_now: get("open") === "1", offers: get("offers") === "1", rating: get("rating") === "1", fast: get("fast") === "1" };
  const search = get("q");

  const q = useInfiniteQuery({
    queryKey: ["restaurants", loc.lat.toFixed(4), loc.lng.toFixed(4), sort, flags, selected.join("|"), search],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.get<Paged<Restaurant>>("/restaurants", {
        lat: loc.lat, lng: loc.lng, sort, page: pageParam as number, page_size: 12, q: search || undefined,
        veg_only: flags.veg_only, open_now: flags.open_now, offers: flags.offers, min_rating: flags.rating ? 4 : undefined, max_eta: flags.fast ? 30 : undefined, cuisine: selected,
      }),
    getNextPageParam: (last) => (last.has_more ? last.page + 1 : undefined),
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const total = q.data?.pages[0]?.total ?? 0;
  const activeFilters = selected.length + Object.values(flags).filter(Boolean).length + (search ? 1 : 0);

  const toggleCuisine = (c: string) => patch({ cuisine: selected.includes(c) ? selected.filter((x) => x !== c) : [...selected, c] });

  return (
    <div>
      <PageHeader
        title="Restaurants"
        description={q.isSuccess ? `${total} kitchen${total === 1 ? "" : "s"} deliver to ${loc.label}` : `Delivering to ${loc.label}`}
        actions={<Pick className="w-48" value={sort} onChange={(v) => patch({ sort: v === "recommended" ? "" : v })} options={SORTS} />}
      />
      <div className="no-scrollbar -mx-4 mb-2 flex gap-2 overflow-x-auto px-4 pb-2 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Filters">
        <Chip icon={<Leaf className="h-3.5 w-3.5" />} active={flags.veg_only} onClick={() => patch({ veg: flags.veg_only ? "" : 1 })}>Pure veg</Chip>
        <Chip icon={<Clock className="h-3.5 w-3.5" />} active={flags.open_now} onClick={() => patch({ open: flags.open_now ? "" : 1 })}>Open now</Chip>
        <Chip icon={<BadgePercent className="h-3.5 w-3.5" />} active={flags.offers} onClick={() => patch({ offers: flags.offers ? "" : 1 })}>Has offers</Chip>
        <Chip icon={<Star className="h-3.5 w-3.5" />} active={flags.rating} onClick={() => patch({ rating: flags.rating ? "" : 1 })}>Rated 4.0+</Chip>
        <Chip icon={<Clock className="h-3.5 w-3.5" />} active={flags.fast} onClick={() => patch({ fast: flags.fast ? "" : 1 })}>Under 30 min</Chip>
        {(cuisines.data ?? []).slice(0, 14).map((c) => (
          <Chip key={c} active={selected.includes(c)} onClick={() => toggleCuisine(c)}>{c}</Chip>
        ))}
      </div>
      {activeFilters > 0 && (
        <div className="mb-3 flex items-center gap-2 text-sm">
          <SlidersHorizontal className="h-4 w-4 text-muted-foreground" />
          <span className="text-muted-foreground">{activeFilters} filter{activeFilters > 1 ? "s" : ""} applied</span>
          <Button variant="link" size="sm" className="h-auto p-0" onClick={() => clear(["sort"])}>
            Clear all
          </Button>
        </div>
      )}

      {q.isLoading && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-busy>
          {Array.from({ length: 8 }).map((_, i) => <CardSkeleton key={i} />)}
        </div>
      )}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isSuccess && items.length === 0 && (
        <EmptyState icon={<Store className="h-7 w-7" />} title="No restaurants match" description="Try removing a filter or changing your delivery location." action={{ label: "Clear filters", onClick: () => clear(["sort"]) }} />
      )}
      {items.length > 0 && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {items.map((r) => <RestaurantCard key={r.id} r={r} />)}
          </div>
          {q.hasNextPage && (
            <div className="mt-8 flex justify-center">
              <Button variant="outline" size="lg" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Show more restaurants</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function RestaurantsPage() {
  return (
    <React.Suspense fallback={null}>
      <RestaurantsInner />
    </React.Suspense>
  );
}
