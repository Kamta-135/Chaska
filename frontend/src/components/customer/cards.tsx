"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { BadgePercent, Clock, Heart, MapPin, Plus, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FoodArt } from "@/components/common/food-art";
import { Price, RatingPill, SpiceMeter, VegMark, dietOf } from "@/components/common/marks";
import { QtyStepper } from "@/components/common/qty-stepper";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { useCart, useCartActions, useFavoriteIds, useToggleFavorite } from "@/lib/hooks";
import type { Dish, Restaurant } from "@/lib/types";
import { cn, inr } from "@/lib/utils";
import { errMsg as apiErr } from "@/lib/api";
import { useAddToCart, useDishSheet } from "./dish-sheet";

export function FavoriteButton({ kind, refId, className, label }: { kind: "restaurant" | "dish" | "cuisine"; refId: string; className?: string; label?: string }) {
  const ids = useFavoriteIds();
  const { user } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const toggle = useToggleFavorite();
  const on = (ids[kind] ?? []).includes(refId);
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? `Remove ${label || "item"} from favourites` : `Save ${label || "item"} to favourites`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!user) {
          toast.info("Sign in to save favourites");
          return router.push(`/login?next=${encodeURIComponent(path || "/")}`);
        }
        if (user.role !== "customer") return void toast.error("Favourites are available on customer accounts.");
        toggle.mutate({ kind, ref: refId, on: !on });
      }}
      className={cn("flex h-8 w-8 items-center justify-center rounded-full bg-card/90 shadow-soft backdrop-blur transition hover:scale-110", className)}
    >
      <Heart className={cn("h-4 w-4 transition", on ? "fill-destructive text-destructive" : "text-muted-foreground")} />
    </button>
  );
}

/** Quantity in the current cart for a dish (sum of its lines) and whether there is exactly one plain line we can step. */
export function useDishInCart(dishId: string) {
  const { data } = useCart();
  const lines = (data?.quote.lines ?? []).filter((l) => l.food_item_id === dishId);
  const qty = lines.reduce((a, l) => a + l.quantity, 0);
  const single = lines.length === 1 ? lines[0] : null;
  return { qty, single };
}

export function AddControl({ dish, size = "md", className }: { dish: Dish; size?: "sm" | "md"; className?: string }) {
  const add = useAddToCart();
  const sheet = useDishSheet();
  const actions = useCartActions();
  const { qty, single } = useDishInCart(dish.id);
  const [busy, setBusy] = React.useState(false);
  const closed = !dish.restaurant.is_open;
  const unavailable = !dish.is_available || closed;
  if (unavailable) {
    return (
      <Button variant="secondary" size={size === "sm" ? "sm" : "default"} disabled className={className}>
        {closed ? "Closed" : "Sold out"}
      </Button>
    );
  }
  if (!dish.customizable && single) {
    return (
      <QtyStepper
        size={size}
        value={single.quantity}
        busy={busy}
        label={dish.name}
        className={className}
        onChange={async (n) => {
          setBusy(true);
          try {
            if (n <= 0) await actions.remove(single.id);
            else await actions.setQty(single.id, n);
          } catch (e) {
            toast.error(apiErr(e));
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  }
  return (
    <div className={cn("relative", className)}>
      <Button
        variant="outline"
        size={size === "sm" ? "sm" : "default"}
        className="border-2 border-primary/70 font-bold uppercase tracking-wide text-primary hover:bg-primary hover:text-primary-foreground"
        loading={busy}
        onClick={async () => {
          if (dish.customizable) return sheet.open(dish);
          setBusy(true);
          await add({ food_item_id: dish.id, quantity: 1 }, dish.name);
          setBusy(false);
        }}
        aria-label={dish.customizable ? `Customise and add ${dish.name}` : `Add ${dish.name} to cart`}
      >
        <Plus /> Add
      </Button>
      {qty > 0 && <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-mango px-1 text-[10px] font-extrabold text-mango-foreground">{qty}</span>}
      {dish.customizable && <span className="mt-0.5 block text-center text-[10px] text-muted-foreground">Customisable</span>}
    </div>
  );
}

/** Grid card – used in carousels and search results. */
export function DishCard({ dish, className, showRestaurant = true }: { dish: Dish; className?: string; showRestaurant?: boolean }) {
  return (
    <article className={cn("group card-hover flex h-full flex-col overflow-hidden rounded-2xl border bg-card", className)}>
      <div className="relative">
        <Link href={`/food/${dish.id}`} aria-label={`View ${dish.name}`}>
          <FoodArt emoji={dish.emoji} hue={dish.brand_hue} image={dish.image_url} size="lg" rounded="rounded-none" className="h-32 w-full" />
        </Link>
        <div className="absolute left-2 top-2 flex items-center gap-1.5">
          <span className="rounded bg-white p-0.5 shadow-soft">
            <VegMark diet={dietOf(dish)} />
          </span>
          {dish.is_bestseller && <Badge variant="mango" className="shadow-soft">Bestseller</Badge>}
        </div>
        <FavoriteButton kind="dish" refId={dish.id} label={dish.name} className="absolute right-2 top-2" />
        {dish.mrp && dish.mrp > dish.price && <span className="absolute bottom-2 left-2 rounded-md bg-success px-1.5 py-0.5 text-[10px] font-bold text-success-foreground">{Math.round(((dish.mrp - dish.price) / dish.mrp) * 100)}% OFF</span>}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <Link href={`/food/${dish.id}`} className="line-clamp-1 font-bold leading-tight hover:text-primary">
          {dish.name}
        </Link>
        {showRestaurant && (
          <Link href={`/restaurant/${dish.restaurant.slug}`} className="line-clamp-1 text-xs text-muted-foreground hover:text-primary">
            {dish.restaurant.name} · {dish.restaurant.area}
          </Link>
        )}
        {dish.reason && (
          <p className="flex items-start gap-1 text-[11px] font-medium text-primary">
            <Sparkles className="mt-0.5 h-3 w-3 shrink-0" /> <span className="line-clamp-2">{dish.reason}</span>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
          <RatingPill value={dish.rating} />
          <span className="inline-flex items-center gap-0.5"><Clock className="h-3 w-3" /> {dish.restaurant.eta_min} min</span>
          <SpiceMeter level={dish.spice_level} />
        </div>
        <div className="mt-auto flex items-end justify-between gap-2 pt-2">
          <Price price={dish.price} mrp={dish.mrp} />
          <AddControl dish={dish} size="sm" />
        </div>
      </div>
    </article>
  );
}

/** Horizontal row – used in restaurant menus. */
export function DishRow({ dish }: { dish: Dish }) {
  return (
    <article id={`dish-${dish.id}`} className="group flex gap-3 rounded-2xl border bg-card p-3 transition hover:shadow-soft sm:gap-4 sm:p-4">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <VegMark diet={dietOf(dish)} />
          {dish.is_bestseller && <Badge variant="mango">Bestseller</Badge>}
          {dish.is_recommended && !dish.is_bestseller && <Badge variant="soft">Chef's pick</Badge>}
        </div>
        <Link href={`/food/${dish.id}`} className="mt-1.5 block font-bold leading-snug hover:text-primary">
          {dish.name}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Price price={dish.price} mrp={dish.mrp} />
          {dish.rating > 0 && <RatingPill value={dish.rating} />}
          <SpiceMeter level={dish.spice_level} />
          {dish.serves > 1 && <span className="text-[11px] font-semibold text-muted-foreground">Serves {dish.serves}</span>}
        </div>
        <p className="mt-1.5 line-clamp-2 text-sm text-muted-foreground">{dish.description}</p>
      </div>
      <div className="flex shrink-0 flex-col items-center gap-2">
        <Link href={`/food/${dish.id}`} aria-hidden tabIndex={-1}>
          <FoodArt emoji={dish.emoji} hue={dish.brand_hue} image={dish.image_url} size="md" className="h-24 w-24 sm:h-28 sm:w-28" />
        </Link>
        <AddControl dish={dish} size="sm" />
      </div>
    </article>
  );
}

export function RestaurantCard({ r, className, compact }: { r: Restaurant; className?: string; compact?: boolean }) {
  return (
    <article className={cn("group card-hover relative flex h-full flex-col overflow-hidden rounded-2xl border bg-card", !r.is_open && "opacity-90", className)}>
      <Link href={`/restaurant/${r.slug}`} className="absolute inset-0 z-10" aria-label={`Open ${r.name}`} />
      <div className="relative">
        <FoodArt emoji={r.emoji} hue={r.brand_hue} image={r.cover_image} size="xl" rounded="rounded-none" className={cn("w-full", compact ? "h-28" : "h-36")} />
        {r.offer_text && (
          <div className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-gradient-to-t from-black/70 to-transparent px-3 pb-2 pt-6 text-xs font-bold text-white">
            <BadgePercent className="h-3.5 w-3.5 text-mango" /> {r.offer_text}
          </div>
        )}
        <div className="absolute left-2 top-2 flex gap-1.5">
          {r.is_new && <Badge variant="mango" className="shadow-soft">New</Badge>}
          {r.is_local && <Badge variant="success" className="shadow-soft">Local favourite</Badge>}
        </div>
        <FavoriteButton kind="restaurant" refId={r.id} label={r.name} className="absolute right-2 top-2 z-20" />
        {!r.is_open && (
          <div className="absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-[1px]">
            <span className="rounded-full bg-foreground px-3 py-1 text-xs font-bold text-background">{r.status_label || "Closed"}</span>
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <h3 className="line-clamp-1 text-base font-bold leading-tight group-hover:text-primary">{r.name}</h3>
          <RatingPill value={r.rating} />
        </div>
        <p className="line-clamp-1 text-xs text-muted-foreground">{r.cuisines.join(" · ")}</p>
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1 font-semibold text-foreground"><Clock className="h-3.5 w-3.5" /> {r.eta_min} min</span>
          {r.distance_km != null && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {r.distance_km.toFixed(1)} km</span>}
          <span>{inr(r.price_for_two)} for two</span>
          {r.delivery_fee === 0 && <span className="font-bold text-success">Free delivery</span>}
        </div>
        {!r.in_range && <p className="text-[11px] font-semibold text-warning">Too far for delivery to your location</p>}
      </div>
    </article>
  );
}

export function CardSkeleton({ variant = "restaurant" }: { variant?: "restaurant" | "dish" }) {
  return (
    <div className="overflow-hidden rounded-2xl border bg-card" aria-hidden>
      <div className={cn("skeleton rounded-none", variant === "dish" ? "h-32" : "h-36")} />
      <div className="grid gap-2 p-3.5">
        <div className="skeleton h-4 w-3/4" />
        <div className="skeleton h-3 w-1/2" />
        <div className="skeleton h-3 w-2/3" />
      </div>
    </div>
  );
}
