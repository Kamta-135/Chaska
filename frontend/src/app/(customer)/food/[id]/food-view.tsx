"use client";
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Clock, Flame, Info, ShieldAlert, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FoodArt } from "@/components/common/food-art";
import { Price, RatingPill, SpiceMeter, VegMark, dietOf } from "@/components/common/marks";
import { AddControl, DishCard, FavoriteButton } from "@/components/customer/cards";
import { useDishSheet } from "@/components/customer/dish-sheet";
import { Rail } from "@/components/customer/rail";
import { api } from "@/lib/api";
import { DISCLAIMER } from "@/lib/config";
import { useLocation } from "@/lib/location";
import { inr } from "@/lib/utils";
import type { FoodPayload } from "@/lib/types";

export function FoodView({ id, initial }: { id: string; initial: FoodPayload }) {
  const { loc } = useLocation();
  const sheet = useDishSheet();
  const q = useQuery({ queryKey: ["food", id, loc.lat.toFixed(3), loc.lng.toFixed(3)], queryFn: () => api.get<FoodPayload>(`/food/${id}`, { lat: loc.lat, lng: loc.lng }), placeholderData: initial });
  const { item, restaurant: r, more_from_restaurant, similar } = q.data ?? initial;
  const closed = !r.is_open;

  return (
    <div>
      <nav aria-label="Breadcrumb" className="mb-4 flex items-center gap-1 text-sm text-muted-foreground">
        <Link href="/restaurants" className="hover:text-primary">Restaurants</Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <Link href={`/restaurant/${r.slug}`} className="hover:text-primary">{r.name}</Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="truncate font-semibold text-foreground">{item.name}</span>
      </nav>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="relative">
          <FoodArt emoji={item.emoji} hue={item.brand_hue} image={item.image_url} size="xl" className="h-64 w-full sm:h-96" rounded="rounded-3xl" label={item.name} />
          <FavoriteButton kind="dish" refId={item.id} label={item.name} className="absolute right-3 top-3 h-10 w-10" />
          {item.is_bestseller && <Badge variant="mango" className="absolute left-3 top-3 shadow-soft">Bestseller</Badge>}
        </div>

        <div>
          <div className="flex items-start gap-2.5">
            <VegMark diet={dietOf(item)} className="mt-2 h-5 w-5" />
            <h1 className="font-display text-3xl font-semibold leading-tight sm:text-4xl">{item.name}</h1>
          </div>
          <Link href={`/restaurant/${r.slug}`} className="mt-1 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">
            {r.name} · {r.area} <ChevronRight className="h-3.5 w-3.5" />
          </Link>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <RatingPill value={item.rating} />
            <SpiceMeter level={item.spice_level} />
            <span className="inline-flex items-center gap-1 text-sm text-muted-foreground"><Clock className="h-4 w-4" /> {item.prep_time_min} min prep · {r.eta_min} min delivery</span>
          </div>
          <Price price={item.price} mrp={item.mrp} size="lg" className="mt-4" />
          {item.mrp && item.mrp > item.price && <Badge variant="success" className="ml-2 align-middle">Save {inr(item.mrp - item.price)}</Badge>}
          <p className="mt-4 leading-relaxed text-muted-foreground">{item.description}</p>

          <ul className="mt-4 flex flex-wrap gap-2 text-sm">
            <li className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1"><Users className="h-3.5 w-3.5" /> Serves {item.serves}</li>
            {item.calories != null && <li className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1"><Flame className="h-3.5 w-3.5" /> {item.calories} kcal</li>}
            {item.jain_available && <li className="rounded-full bg-success-soft px-3 py-1 font-semibold text-success">Jain option</li>}
            <li className="rounded-full bg-muted px-3 py-1">{item.cuisine}</li>
            {item.tags.map((t) => <li key={t} className="rounded-full bg-primary-soft px-3 py-1 text-primary">{t.replace(/_/g, " ")}</li>)}
          </ul>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            {item.customizable ? (
              <Button size="lg" disabled={!item.is_available || closed} onClick={() => sheet.open(item)}>Customise & add · from {inr(item.price)}</Button>
            ) : (
              <AddControl dish={item} />
            )}
            {item.customizable && (item.variants.length > 0 || item.addon_groups.length > 0 || item.spice_customizable) && (
              <span className="text-xs text-muted-foreground">
                {[item.variants.length ? "sizes" : "", item.addon_groups.length ? "add-ons" : "", item.spice_customizable ? "spice level" : ""].filter(Boolean).join(" · ")} available
              </span>
            )}
          </div>
          {!item.is_available && <p role="alert" className="mt-3 rounded-lg bg-destructive/10 p-3 text-sm font-medium text-destructive">This dish is sold out for now.</p>}
          {closed && <p role="alert" className="mt-3 rounded-lg bg-warning-soft p-3 text-sm font-medium text-warning">{r.name} is closed right now ({r.status_label}).</p>}

          {(item.nutrition.protein_g != null || item.allergens.length > 0) && (
            <div className="mt-6 grid gap-3 rounded-2xl border bg-card p-4">
              {item.nutrition.calories != null && (
                <div>
                  <h2 className="mb-2 text-sm font-bold">Nutrition (approx. per serving)</h2>
                  <dl className="grid grid-cols-4 gap-2 text-center text-sm">
                    {[["Calories", item.nutrition.calories, "kcal"], ["Protein", item.nutrition.protein_g, "g"], ["Carbs", item.nutrition.carbs_g, "g"], ["Fat", item.nutrition.fat_g, "g"]].map(([l, v, u]) => (
                      <div key={String(l)} className="rounded-lg bg-muted/60 py-2"><dt className="text-[11px] text-muted-foreground">{l}</dt><dd className="font-bold tabular-nums">{v ?? "—"}<span className="text-[11px] font-normal text-muted-foreground"> {v != null ? u : ""}</span></dd></div>
                    ))}
                  </dl>
                </div>
              )}
              {item.allergens.length > 0 && (
                <p className="flex items-start gap-2 text-sm"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" /><span><strong>Restaurant lists:</strong> {item.allergens.map((a) => a.replace(/_/g, " ")).join(", ")}</span></p>
              )}
            </div>
          )}
          <p className="mt-3 flex items-start gap-2 text-xs text-muted-foreground"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {item.disclaimer || DISCLAIMER}</p>
        </div>
      </div>

      <div className="mt-10">
        <Rail id="more" title={`More from ${r.name}`} href={`/restaurant/${r.slug}`} hrefLabel="Full menu">
          {more_from_restaurant.filter((d) => d.id !== item.id).map((d) => <DishCard key={d.id} dish={d} showRestaurant={false} />)}
        </Rail>
        <Rail id="similar" title="You might also like" description="Similar dishes from nearby kitchens.">
          {similar.map((d) => <DishCard key={d.id} dish={d} />)}
        </Rail>
      </div>
    </div>
  );
}
