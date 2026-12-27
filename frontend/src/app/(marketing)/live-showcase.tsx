"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { CardSkeleton, DishCard, RestaurantCard } from "@/components/customer/cards";
import { Rail } from "@/components/customer/rail";
import { api } from "@/lib/api";
import { useLocation } from "@/lib/location";
import type { Dish, Restaurant } from "@/lib/types";

interface Home { near_you: Restaurant[]; budget_meals: Dish[]; trending: Dish[] }

/** Real, live menu data so visitors see what's actually available near them. */
export function LiveShowcase() {
  const { loc } = useLocation();
  const q = useQuery({ queryKey: ["landing", loc.lat.toFixed(3), loc.lng.toFixed(3)], queryFn: () => api.get<Home>("/home", { lat: loc.lat, lng: loc.lng }), staleTime: 2 * 60_000 });
  if (q.isError) return null; // the marketing page still works without live data
  if (q.isLoading) return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <CardSkeleton key={i} variant="dish" />)}</div>;
  const d = q.data;
  if (!d) return null;
  return (
    <div className="grid gap-10">
      <Rail id="l-budget" title="Budget meals, all-in" description="Prices shown are per dish — checkout shows your exact total payable." href="/search?q=meals under 200" itemClassName="w-64 sm:w-72">
        {d.budget_meals.slice(0, 8).map((x) => <DishCard key={x.id} dish={x} />)}
      </Rail>
      <Rail id="l-trending" title="Trending right now" href="/search?q=trending" itemClassName="w-64 sm:w-72">
        {d.trending.slice(0, 8).map((x) => <DishCard key={x.id} dish={x} />)}
      </Rail>
      <Rail id="l-near" title="Restaurants near you" href="/restaurants" itemClassName="w-72 sm:w-80">
        {d.near_you.slice(0, 8).map((r) => <RestaurantCard key={r.id} r={r} />)}
      </Rail>
    </div>
  );
}
