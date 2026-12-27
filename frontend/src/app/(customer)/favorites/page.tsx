"use client";
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Heart, Utensils } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { CardSkeleton, DishCard, FavoriteButton, RestaurantCard } from "@/components/customer/cards";
import { Protected } from "@/components/customer/protected";
import { api } from "@/lib/api";
import { useUrlParams } from "@/lib/hooks";
import type { Dish, Restaurant } from "@/lib/types";

interface Favs { restaurants: Restaurant[]; dishes: Dish[]; cuisines: string[] }
type Tab = "restaurants" | "dishes" | "cuisines";

function FavoritesInner() {
  const { get, patch } = useUrlParams();
  const tab = (["restaurants", "dishes", "cuisines"].includes(get("tab")) ? get("tab") : "restaurants") as Tab;
  const q = useQuery({ queryKey: ["favorites"], queryFn: () => api.get<Favs>("/me/favorites") });
  const d = q.data;
  return (
    <div>
      <PageHeader title="Your favourites" description="Restaurants, dishes and cuisines you've saved — one tap from your next order." />
      <Segmented
        className="mb-5"
        label="Favourite type"
        value={tab}
        onChange={(v) => patch({ tab: v === "restaurants" ? "" : v })}
        options={[
          { value: "restaurants", label: "Restaurants", count: d?.restaurants.length },
          { value: "dishes", label: "Dishes", count: d?.dishes.length },
          { value: "cuisines", label: "Cuisines", count: d?.cuisines.length },
        ]}
      />
      {q.isLoading && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <CardSkeleton key={i} variant={tab === "dishes" ? "dish" : "restaurant"} />)}</div>}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {d && tab === "restaurants" &&
        (d.restaurants.length === 0 ? (
          <EmptyState emoji="🏪" title="No favourite restaurants yet" description="Tap the heart on any restaurant to keep it here." action={{ label: "Browse restaurants", href: "/restaurants" }} />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{d.restaurants.map((r) => <RestaurantCard key={r.id} r={r} />)}</div>
        ))}
      {d && tab === "dishes" &&
        (d.dishes.length === 0 ? (
          <EmptyState emoji="🍛" title="No favourite dishes yet" description="Heart the dishes you keep coming back to." action={{ label: "Explore dishes", href: "/search" }} />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{d.dishes.map((x) => <DishCard key={x.id} dish={x} />)}</div>
        ))}
      {d && tab === "cuisines" &&
        (d.cuisines.length === 0 ? (
          <EmptyState emoji="🌶️" title="No favourite cuisines yet" description="Save cuisines from the Categories page and we'll tune recommendations towards them." action={{ label: "Browse categories", href: "/categories" }} />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {d.cuisines.map((c) => (
              <li key={c} className="flex items-center justify-between gap-3 rounded-2xl border bg-card p-4 shadow-soft">
                <Link href={`/search?q=${encodeURIComponent(c)}`} className="flex min-w-0 items-center gap-3 font-bold hover:text-primary">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-soft text-primary"><Utensils className="h-5 w-5" /></span>
                  <span className="truncate">{c}</span>
                </Link>
                <FavoriteButton kind="cuisine" refId={c} label={`Remove ${c} from favourites`} />
              </li>
            ))}
          </ul>
        ))}
      <p className="mt-8 flex items-center gap-1.5 text-xs text-muted-foreground"><Heart className="h-3.5 w-3.5" /> Favourites sync across your devices.</p>
    </div>
  );
}

export default function FavoritesPage() {
  return (
    <Protected>
      <React.Suspense fallback={null}>
        <FavoritesInner />
      </React.Suspense>
    </Protected>
  );
}
