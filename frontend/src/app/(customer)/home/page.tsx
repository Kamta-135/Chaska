"use client";
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Bike, Sparkles, Stamp, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { ErrorState } from "@/components/common/states";
import { BudgetWidget } from "@/components/customer/budget-widget";
import { CardSkeleton, DishCard, RestaurantCard } from "@/components/customer/cards";
import { OfferTile } from "@/components/customer/offer-tile";
import { Rail } from "@/components/customer/rail";
import { SearchBox } from "@/components/customer/search-box";
import { StatusBadge } from "@/components/common/status-badge";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useLocation } from "@/lib/location";
import type { Dish, Order, OfferCard, Passport, Restaurant } from "@/lib/types";

interface HomeData {
  quick_cravings: { key: string; label: string; emoji: string; hue: number }[];
  near_you: Restaurant[];
  trending: Dish[];
  budget_meals: Dish[];
  popular_dishes: Dish[];
  new_restaurants: Restaurant[];
  top_rated: Restaurant[];
  offers: OfferCard[];
  recommended: Dish[];
  personalized: boolean;
  recently_ordered?: Dish[];
  passport?: Pick<Passport, "orders_completed" | "cuisines_explored" | "favorite_cuisine" | "spice_preference" | "level" | "cuisines"> | null;
  active_order?: Order | null;
}

export default function HomePage() {
  const { user } = useAuth();
  const { loc, openPicker } = useLocation();
  const q = useQuery({ queryKey: ["home", loc.lat.toFixed(4), loc.lng.toFixed(4), user?.id ?? "anon"], queryFn: () => api.get<HomeData>("/home", { lat: loc.lat, lng: loc.lng }) });
  const d = q.data;
  const first = user?.full_name?.split(" ")[0];

  return (
    <div>
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-primary to-[hsl(268_60%_22%)] p-5 text-primary-foreground sm:p-8">
        <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-mango/25 blur-3xl" />
        <div className="relative max-w-2xl">
          <p className="text-sm font-semibold opacity-80">{first ? `Hi ${first} 👋` : "Hungry? 👋"}</p>
          <h1 className="mt-1 font-display text-3xl font-semibold leading-tight text-balance sm:text-4xl">What are you craving today?</h1>
          <SearchBox size="lg" className="mt-5 text-foreground" />
          {d && (
            <div className="mt-4 flex flex-wrap gap-2" aria-label="Quick cravings">
              {d.quick_cravings.map((c) => (
                <Link key={c.key} href={`/search?q=${encodeURIComponent(c.label)}`} className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-sm font-semibold backdrop-blur transition hover:bg-white/25">
                  <span aria-hidden>{c.emoji}</span> {c.label}
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>

      {d?.active_order && (
        <Link href={`/orders/${d.active_order.id}`} className="mt-5 flex items-center gap-3 rounded-2xl border border-primary/30 bg-primary-soft p-3.5 transition hover:shadow-soft sm:p-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Bike className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-bold">
              {d.active_order.restaurant.name} · #{d.active_order.order_number}
            </span>
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              <StatusBadge status={d.active_order.status} label={d.active_order.status_label} />
              {d.active_order.eta_min != null && <span>Arriving in ~{d.active_order.eta_min} min</span>}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1 text-sm font-bold text-primary">
            Track <ArrowRight className="h-4 w-4" />
          </span>
        </Link>
      )}

      <div className="mt-6 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <BudgetWidget />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
          <Link href="/group-order" className="group flex items-center gap-3 rounded-2xl border bg-card p-4 shadow-soft transition hover:-translate-y-0.5 hover:shadow-lift">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-success-soft text-success">
              <Users className="h-5 w-5" />
            </span>
            <span>
              <span className="block font-bold">Start a group order</span>
              <span className="block text-xs text-muted-foreground">Share a link. Everyone picks. Everyone pays their share.</span>
            </span>
          </Link>
          <Link href="/ai-assistant" className="group flex items-center gap-3 rounded-2xl border bg-card p-4 shadow-soft transition hover:-translate-y-0.5 hover:shadow-lift">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
              <Sparkles className="h-5 w-5" />
            </span>
            <span>
              <span className="block font-bold">Ask the AI food assistant</span>
              <span className="block text-xs text-muted-foreground">“Veg dinner for 3 under ₹500” — real dishes, real totals.</span>
            </span>
          </Link>
        </div>
      </div>

      {q.isLoading && (
        <div className="mt-9 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true" aria-label="Loading restaurants">
          {Array.from({ length: 8 }).map((_, i) => (
            <CardSkeleton key={i} variant={i % 2 ? "dish" : "restaurant"} />
          ))}
        </div>
      )}
      {q.isError && <ErrorState className="mt-9" error={q.error} onRetry={() => q.refetch()} title="We couldn't load restaurants" />}

      {d && (
        <>
          {d.recommended.length > 0 && (
            <Rail id="rec" title={d.personalized ? "Recommended for you" : "Recommended"} description={d.personalized ? "Based on your orders and saved preferences." : "Log in for picks tuned to your taste."} href="/search">
              {d.recommended.map((x) => (
                <DishCard key={x.id} dish={x} />
              ))}
            </Rail>
          )}

          {!!d.recently_ordered?.length && (
            <Rail id="recent" title="Order it again" description="Your recent favourites.">
              {d.recently_ordered.map((x) => (
                <DishCard key={x.id} dish={x} />
              ))}
            </Rail>
          )}

          <Rail id="near" title="Near you" description={`Delivering to ${loc.label}`} href="/restaurants?sort=distance">
            {d.near_you.map((r) => (
              <RestaurantCard key={r.id} r={r} />
            ))}
          </Rail>

          <Rail id="trend" title="Trending now" description="What everyone around you is ordering." href="/search?sort=rating">
            {d.trending.map((x) => (
              <DishCard key={x.id} dish={x} />
            ))}
          </Rail>

          {d.offers.length > 0 && (
            <Rail id="offers" title="Offers you can use" description="Every offer shows exactly when it applies." href="/offers" itemClassName="w-[17.5rem] sm:w-[19rem]">
              {d.offers.map((o) => (
                <OfferTile key={o.id} offer={o} />
              ))}
            </Rail>
          )}

          <Rail id="budget" title="Budget meals" description="Great food that's easy on the wallet." href="/search?budget=200&people=1">
            {d.budget_meals.map((x) => (
              <DishCard key={x.id} dish={x} />
            ))}
          </Rail>

          {d.passport && user?.role === "customer" && (
            <section className="mt-9" aria-labelledby="passport">
              <Link href="/food-passport" className="block overflow-hidden rounded-2xl border bg-card p-4 shadow-soft transition hover:shadow-lift sm:p-5">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-mango-soft text-warning">
                    <Stamp className="h-7 w-7" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 id="passport" className="font-display text-lg font-semibold">
                      Food Passport · Level {d.passport.level.level} {d.passport.level.title}
                    </h2>
                    <p className="text-sm text-muted-foreground">
                      {d.passport.orders_completed} orders · {d.passport.cuisines_explored} cuisines explored{d.passport.favorite_cuisine ? ` · loves ${d.passport.favorite_cuisine}` : ""}
                    </p>
                    <Progress className="mt-2 h-2" value={Math.min(100, ((d.passport.level.xp - d.passport.level.xp_for_current) / Math.max(1, d.passport.level.xp_for_next - d.passport.level.xp_for_current)) * 100)} aria-label="Progress to next level" />
                    <p className="mt-1 text-xs text-muted-foreground">{Math.max(0, d.passport.level.xp_for_next - d.passport.level.xp)} XP to the next level</p>
                  </div>
                  <span className="hidden items-center gap-1 text-sm font-bold text-primary sm:flex">
                    Open passport <ArrowRight className="h-4 w-4" />
                  </span>
                </div>
              </Link>
            </section>
          )}

          {d.new_restaurants.length > 0 && (
            <Rail id="new" title="New on Chaska" description="Fresh kitchens worth trying." href="/restaurants">
              {d.new_restaurants.map((r) => (
                <RestaurantCard key={r.id} r={r} />
              ))}
            </Rail>
          )}

          <Rail id="pop" title="Popular dishes" href="/search?sort=rating">
            {d.popular_dishes.map((x) => (
              <DishCard key={x.id} dish={x} />
            ))}
          </Rail>

          <Rail id="top" title="Top rated restaurants" href="/restaurants?sort=rating">
            {d.top_rated.map((r) => (
              <RestaurantCard key={r.id} r={r} />
            ))}
          </Rail>

          {d.near_you.length === 0 && (
            <div className="mt-9 rounded-2xl border border-dashed p-8 text-center">
              <p className="font-display text-xl font-semibold">Nothing delivers to {loc.label} yet</p>
              <p className="mt-1 text-sm text-muted-foreground">Try a nearby area — we're growing quickly.</p>
              <Button className="mt-3" onClick={() => openPicker(true)}>
                Change location
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
