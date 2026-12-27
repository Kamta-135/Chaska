"use client";
import * as React from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { BadgePercent, Flame, Leaf, ShieldAlert, Sparkles, Star, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Pick } from "@/components/ui/select";
import { Chip, Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { CardSkeleton, DishCard, RestaurantCard } from "@/components/customer/cards";
import { MealOptionCard } from "@/components/customer/meal-option";
import { SearchBox } from "@/components/customer/search-box";
import { api } from "@/lib/api";
import { DISCLAIMER } from "@/lib/config";
import { useUrlParams } from "@/lib/hooks";
import { useLocation } from "@/lib/location";
import type { BudgetResult, SearchResult } from "@/lib/types";
import { inr } from "@/lib/utils";

const SORTS = [
  { value: "recommended", label: "Relevance" },
  { value: "rating", label: "Rating" },
  { value: "eta", label: "Delivery time" },
  { value: "distance", label: "Distance" },
  { value: "price_low", label: "Price: low to high" },
  { value: "price_high", label: "Price: high to low" },
];
const DIETS = [
  { value: "", label: "Any" },
  { value: "veg", label: "🟢 Veg" },
  { value: "non_veg", label: "🔴 Non-veg" },
  { value: "vegan", label: "🌱 Vegan" },
  { value: "egg", label: "🥚 Egg" },
  { value: "jain", label: "Jain" },
];

function SearchInner() {
  const { loc } = useLocation();
  const { get, patch, clear } = useUrlParams();
  const q = get("q");
  const type = (get("type") || "all") as "all" | "dishes" | "restaurants";
  const sort = get("sort") || "recommended";
  const diet = get("diet");
  const f = { spicy: get("spicy") === "1", healthy: get("healthy") === "1", offers: get("offers") === "1", rating: get("rating") === "1", fast: get("fast") === "1" };
  const maxp = get("maxp");
  const budgetParam = Number(get("budget")) || null;
  const peopleParam = Number(get("people")) || null;

  const params = { q: q || undefined, type, sort, diet: diet || undefined, spicy: f.spicy, healthy: f.healthy, offers: f.offers, min_rating: f.rating ? 4 : undefined, max_eta: f.fast ? 30 : undefined, max_price: maxp ? Number(maxp) : undefined, lat: loc.lat, lng: loc.lng };
  const res = useInfiniteQuery({
    queryKey: ["search", params],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.get<SearchResult>("/search", { ...params, page: pageParam as number, page_size: 12 }),
    getNextPageParam: (l) => {
      const p = type === "dishes" ? l.dishes : type === "restaurants" ? l.restaurants : null;
      return p?.has_more ? p.page + 1 : undefined;
    },
  });
  const first = res.data?.pages[0];
  const dishes = res.data?.pages.flatMap((p) => p.dishes?.items ?? []) ?? [];
  const restaurants = res.data?.pages.flatMap((p) => p.restaurants?.items ?? []) ?? [];
  const budget = budgetParam ?? first?.parsed.budget_max ?? null;
  const people = peopleParam ?? first?.parsed.people ?? 1;

  const meals = useQuery({
    queryKey: ["budget", budget, people, diet, q, loc.lat.toFixed(3), loc.lng.toFixed(3)],
    queryFn: () => api.post<BudgetResult>("/budget/suggest", { budget, people, diet: diet && diet !== "jain" ? diet : undefined, query: q || undefined, spicy: f.spicy || undefined, lat: loc.lat, lng: loc.lng }),
    enabled: !!budget && budget >= 50,
  });

  const activeCount = [diet, maxp, ...Object.values(f)].filter(Boolean).length;
  const total = (first?.dishes?.total ?? 0) + (first?.restaurants?.total ?? 0);
  const nothing = res.isSuccess && dishes.length === 0 && restaurants.length === 0 && !meals.data?.options.length;

  return (
    <div>
      <h1 className="sr-only">Search</h1>
      <SearchBox size="lg" initial={q} className="mx-auto max-w-3xl" />
      <p className="mx-auto mt-2 max-w-3xl text-center text-xs text-muted-foreground">
        Try “<button className="font-semibold text-primary hover:underline" onClick={() => patch({ q: "spicy paneer under 300 for 2" })}>spicy paneer under 300 for 2</button>”, “<button className="font-semibold text-primary hover:underline" onClick={() => patch({ q: "sweet under 150" })}>sweet under 150</button>” or “<button className="font-semibold text-primary hover:underline" onClick={() => patch({ q: "healthy dinner" })}>healthy dinner</button>”.
      </p>

      {first && first.understood.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-xs" aria-label="What we understood">
          <span className="font-semibold text-muted-foreground">We understood:</span>
          {first.understood.map((c) => (
            <span key={c.key + c.label} className="rounded-full bg-primary-soft px-2.5 py-1 font-semibold text-primary">{c.label}</span>
          ))}
        </div>
      )}
      {(first?.safety_notice || first?.verify_notice) && (
        <div role="note" className="mx-auto mt-4 flex max-w-3xl items-start gap-2.5 rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm text-warning">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div>{first.safety_notice && <p>{first.safety_notice}</p>}<p className="font-semibold">{first.verify_notice || DISCLAIMER}</p></div>
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
        <Segmented size="sm" label="Diet" value={diet} onChange={(v) => patch({ diet: v })} options={DIETS} />
        <Chip icon={<Flame className="h-3.5 w-3.5" />} active={f.spicy} onClick={() => patch({ spicy: f.spicy ? "" : 1 })}>Spicy</Chip>
        <Chip icon={<Leaf className="h-3.5 w-3.5" />} active={f.healthy} onClick={() => patch({ healthy: f.healthy ? "" : 1 })}>Healthy</Chip>
        <Chip icon={<BadgePercent className="h-3.5 w-3.5" />} active={f.offers} onClick={() => patch({ offers: f.offers ? "" : 1 })}>Offers</Chip>
        <Chip icon={<Star className="h-3.5 w-3.5" />} active={f.rating} onClick={() => patch({ rating: f.rating ? "" : 1 })}>4.0+</Chip>
        <Chip icon={<Timer className="h-3.5 w-3.5" />} active={f.fast} onClick={() => patch({ fast: f.fast ? "" : 1 })}>Under 30 min</Chip>
        {[150, 300, 500].map((p) => <Chip key={p} active={maxp === String(p)} onClick={() => patch({ maxp: maxp === String(p) ? "" : p })}>Under {inr(p)}</Chip>)}
        <div className="ml-auto flex items-center gap-2">
          {activeCount > 0 && <Button variant="ghost" size="sm" onClick={() => clear(["q", "type", "budget", "people"])}>Clear filters</Button>}
          <Pick className="w-44" value={sort} onChange={(v) => patch({ sort: v === "recommended" ? "" : v })} options={SORTS} />
        </div>
      </div>

      {/* Smart budget meals */}
      {budget && budget >= 50 && (
        <section className="mt-8" aria-labelledby="budget-h">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="budget-h" className="flex items-center gap-2 font-display text-xl font-semibold sm:text-2xl"><Sparkles className="h-5 w-5 text-primary" /> Meals under {inr(budget)} for {people} {people === 1 ? "person" : "people"}</h2>
              <p className="text-sm text-muted-foreground">{meals.data?.message ?? "Every price is the TOTAL payable — food + delivery + taxes − discounts."}</p>
            </div>
            {!!meals.data?.used_preferences.length && <p className="text-xs text-muted-foreground">Used from your preferences: {meals.data.used_preferences.join(", ")}</p>}
          </div>
          {meals.isLoading && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <CardSkeleton key={i} />)}</div>}
          {meals.isError && <ErrorState error={meals.error} onRetry={() => meals.refetch()} title="Couldn't build meal options" />}
          {meals.data && meals.data.options.length > 0 && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{meals.data.options.map((o, i) => <MealOptionCard key={o.restaurant.id} o={o} budget={budget} rank={i} />)}</div>}
          {meals.data && meals.data.options.length === 0 && (
            <div className="rounded-2xl border border-dashed bg-card/60 p-5">
              <p className="font-semibold">Nothing fits {inr(budget)} exactly{meals.data.near_misses.length ? " — here are the closest options:" : "."}</p>
              {meals.data.near_misses.length > 0 ? (
                <div className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{meals.data.near_misses.map((o) => <MealOptionCard key={o.restaurant.id} o={o} budget={budget} nearMiss />)}</div>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">Try a higher budget, fewer people, or remove the diet filter. Delivery and taxes are included in every total.</p>
              )}
            </div>
          )}
        </section>
      )}

      <div className="mt-8">
        <Segmented className="mb-5" label="Result type" value={type} onChange={(v) => patch({ type: v === "all" ? "" : v })} options={[{ value: "all", label: "All" }, { value: "dishes", label: "Dishes", count: first?.dishes?.total }, { value: "restaurants", label: "Restaurants", count: first?.restaurants?.total }]} />
        {res.isLoading && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <CardSkeleton key={i} variant="dish" />)}</div>}
        {res.isError && <ErrorState error={res.error} onRetry={() => res.refetch()} title="Search isn't working right now" />}
        {nothing && (
          <EmptyState emoji="🔍" title={q ? `No matches for “${q}”` : "No results"} description="Check the spelling, try a broader word like “biryani”, or remove some filters." action={{ label: "Clear filters", onClick: () => clear(["q"]) }} />
        )}
        {dishes.length > 0 && (type === "all" || type === "dishes") && (
          <section aria-labelledby="dishes-h">
            <h2 id="dishes-h" className="mb-3 font-display text-xl font-semibold">Dishes {first?.dishes && <span className="text-sm font-normal text-muted-foreground">({first.dishes.total})</span>}</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{dishes.map((d) => <DishCard key={d.id} dish={d} />)}</div>
            {type === "all" && first?.dishes?.has_more && <div className="mt-4 text-center"><Button variant="outline" onClick={() => patch({ type: "dishes" })}>See all {first.dishes.total} dishes</Button></div>}
          </section>
        )}
        {restaurants.length > 0 && (type === "all" || type === "restaurants") && (
          <section className="mt-9" aria-labelledby="rest-h">
            <h2 id="rest-h" className="mb-3 font-display text-xl font-semibold">Restaurants {first?.restaurants && <span className="text-sm font-normal text-muted-foreground">({first.restaurants.total})</span>}</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {restaurants.map((r) => (
                <div key={r.id} className="flex flex-col">
                  <RestaurantCard r={r} />
                  {r.matched_dishes && r.matched_dishes.length > 0 && <p className="mt-1.5 px-1 text-xs text-muted-foreground">Matches: {r.matched_dishes.join(", ")}</p>}
                </div>
              ))}
            </div>
            {type === "all" && first?.restaurants?.has_more && <div className="mt-4 text-center"><Button variant="outline" onClick={() => patch({ type: "restaurants" })}>See all {first.restaurants.total} restaurants</Button></div>}
          </section>
        )}
        {type !== "all" && res.hasNextPage && <div className="mt-8 flex justify-center"><Button variant="outline" size="lg" loading={res.isFetchingNextPage} onClick={() => res.fetchNextPage()}>Load more</Button></div>}
        {res.isSuccess && total > 0 && <p className="mt-8 text-center text-xs text-muted-foreground">{DISCLAIMER}</p>}
      </div>
    </div>
  );
}

export default function SearchPage() {
  return (
    <React.Suspense fallback={null}>
      <SearchInner />
    </React.Suspense>
  );
}
