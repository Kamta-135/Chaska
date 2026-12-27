"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Clock, Sparkles, Star, Target } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FoodArt } from "@/components/common/food-art";
import { VegMark } from "@/components/common/marks";
import { errMsg } from "@/lib/api";
import { useCartActions } from "@/lib/hooks";
import type { MealOption } from "@/lib/types";
import { cn, inr } from "@/lib/utils";
import { useAddToCart } from "./dish-sheet";

/** Adds every line of a suggested meal to the cart (first line goes through the restaurant-conflict flow). */
export function useAddMeal() {
  const add = useAddToCart();
  const actions = useCartActions();
  const router = useRouter();
  return React.useCallback(
    async (o: MealOption) => {
      const [first, ...rest] = o.cart;
      if (!first) return false;
      const ok = await add({ food_item_id: first.food_item_id, quantity: first.quantity, variant_id: first.variant_id, spice_level: first.spice_level }, o.lines[0]?.name);
      if (!ok) return false;
      try {
        for (const l of rest) await actions.add({ food_item_id: l.food_item_id, quantity: l.quantity, variant_id: l.variant_id, spice_level: l.spice_level });
      } catch (e) {
        toast.error(`Some items couldn't be added: ${errMsg(e)}`);
      }
      router.push("/cart");
      return true;
    },
    [add, actions, router],
  );
}

export function PriceBreakdown({ p, budget }: { p: MealOption["pricing"]; budget?: number | null }) {
  const rows: [string, number, string?][] = [
    ["Food", p.food_price],
    ...(p.offer_discount > 0 ? ([[p.offer_title ? `Offer · ${p.offer_title}` : "Offer discount", -p.offer_discount, "text-success"]] as [string, number, string][]) : []),
    ["Delivery", p.delivery_fee],
    ["Packaging", p.packaging_fee],
    ["Platform fee", p.platform_fee],
    ["Taxes", p.taxes],
  ];
  return (
    <dl className="grid gap-1 text-sm">
      {rows.map(([l, v, c]) => (
        <div key={l} className="flex justify-between gap-3">
          <dt className="text-muted-foreground">{l}</dt>
          <dd className={cn("font-medium tabular-nums", c)}>{v < 0 ? `− ${inr(-v)}` : v === 0 && l === "Delivery" ? "FREE" : inr(v)}</dd>
        </div>
      ))}
      <div className="mt-1 flex items-baseline justify-between gap-3 border-t pt-2">
        <dt className="font-bold">Total payable</dt>
        <dd className="font-display text-xl font-semibold tabular-nums">{inr(p.total)}</dd>
      </div>
      {budget ? <p className={cn("text-right text-xs font-semibold", p.total <= budget ? "text-success" : "text-destructive")}>{p.total <= budget ? `${inr(budget - p.total)} under your ${inr(budget)} budget` : `${inr(p.total - budget)} over your ${inr(budget)} budget`}</p> : null}
    </dl>
  );
}

export function MealOptionCard({ o, budget, rank, nearMiss, className }: { o: MealOption; budget?: number | null; rank?: number; nearMiss?: boolean; className?: string }) {
  const addMeal = useAddMeal();
  const [busy, setBusy] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const r = o.restaurant;
  return (
    <article className={cn("flex flex-col overflow-hidden rounded-2xl border bg-card shadow-soft", nearMiss ? "border-warning/40" : rank === 0 && "border-primary/50 ring-1 ring-primary/20", className)}>
      <header className="flex items-start gap-3 border-b bg-muted/40 p-3.5">
        <FoodArt emoji={r.emoji} hue={r.brand_hue} size="sm" className="h-12 w-12 rounded-xl" />
        <div className="min-w-0 flex-1">
          {rank === 0 && !nearMiss && <span className="mb-0.5 inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary-foreground"><Sparkles className="h-3 w-3" /> Best fit</span>}
          {nearMiss && <span className="mb-0.5 inline-flex rounded-full bg-warning-soft px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-warning">Slightly over budget</span>}
          <Link href={`/restaurant/${r.slug}`} className="block truncate font-bold leading-tight hover:text-primary">{r.name}</Link>
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-0.5"><Star className="h-3 w-3 fill-mango text-mango" /> {o.rating.toFixed(1)}</span>
            <span className="inline-flex items-center gap-0.5"><Clock className="h-3 w-3" /> {o.eta_min} min</span>
            <span>{o.distance_km} km</span>
            <span>Serves {o.serves}</span>
          </p>
        </div>
        <div className="text-right">
          <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Total payable</p>
          <p className="font-display text-2xl font-semibold leading-none tabular-nums">{inr(o.pricing.total)}</p>
        </div>
      </header>
      <ul className="grid gap-2 p-3.5">
        {o.lines.map((l) => (
          <li key={l.food_item_id + (l.variant_id ?? "")} className="flex items-center gap-2.5 text-sm">
            <VegMark diet={l.is_veg ? "veg" : "non_veg"} />
            <span className="min-w-0 flex-1 truncate">
              <span className="font-semibold">{l.quantity}×</span> {l.name}
              {l.spice_label && l.spice_level ? <span className="ml-1 text-xs text-destructive">· {l.spice_label}</span> : null}
            </span>
            <span className="tabular-nums text-muted-foreground">{inr(l.line_total)}</span>
          </li>
        ))}
      </ul>
      <ul className="flex flex-wrap gap-1.5 px-3.5 pb-3" aria-label="Why this meal">
        {o.why.map((w) => (
          <li key={w} className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary"><Check className="h-3 w-3" /> {w}</li>
        ))}
      </ul>
      <div className="mt-auto border-t p-3.5">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="mb-2 flex w-full items-center justify-between text-sm font-semibold text-primary">
          <span className="inline-flex items-center gap-1.5"><Target className="h-4 w-4" /> Full price breakdown</span>
          <ChevronDown className={cn("h-4 w-4 transition", open && "rotate-180")} />
        </button>
        {open && <div className="mb-3"><PriceBreakdown p={o.pricing} budget={budget} /></div>}
        <Button className="w-full" variant={nearMiss ? "outline" : "default"} loading={busy} onClick={async () => { setBusy(true); await addMeal(o); setBusy(false); }}>
          Add this meal · {inr(o.pricing.total)}
        </Button>
      </div>
    </article>
  );
}
