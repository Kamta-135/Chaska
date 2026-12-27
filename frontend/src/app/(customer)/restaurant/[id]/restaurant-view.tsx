"use client";
import * as React from "react";
import Link from "next/link";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { BadgePercent, Bike, Clock, MapPin, Phone, Search, Share2, ShoppingBag, Sparkles, Store, Users, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FoodArt } from "@/components/common/food-art";
import { RatingPill } from "@/components/common/marks";
import { Chip } from "@/components/common/segmented";
import { EmptyState, ErrorState, Spinner } from "@/components/common/states";
import { DishCard, DishRow, FavoriteButton } from "@/components/customer/cards";
import { Rail } from "@/components/customer/rail";
import { ReviewItem, ReviewSummary, type ReviewsSummary } from "@/components/customer/reviews";
import { api } from "@/lib/api";
import { useLocation } from "@/lib/location";
import type { Dish, OfferCard, Paged, Restaurant, Review } from "@/lib/types";
import { cn, inr } from "@/lib/utils";

export interface RestaurantPayload {
  restaurant: Restaurant;
  sections: { id: string; name: string; items: Dish[] }[];
  bestsellers: Dish[];
  recommended: Dish[];
  customizable: Dish[];
  offers: OfferCard[];
  reviews_summary: ReviewsSummary;
}

export function RestaurantView({ idOrSlug, initial }: { idOrSlug: string; initial: RestaurantPayload }) {
  const { loc } = useLocation();
  const q = useQuery({
    queryKey: ["restaurant", idOrSlug, loc.lat.toFixed(4), loc.lng.toFixed(4)],
    queryFn: () => api.get<RestaurantPayload>(`/restaurants/${encodeURIComponent(idOrSlug)}`, { lat: loc.lat, lng: loc.lng }),
    // Server data has no user location; show it immediately but refetch with the delivery location.
    placeholderData: initial,
    staleTime: 30_000,
  });
  const data = q.data ?? initial;
  const r = data.restaurant;

  const [vegOnly, setVegOnly] = React.useState(false);
  const [term, setTerm] = React.useState("");
  const [tab, setTab] = React.useState("menu");
  const [activeSec, setActiveSec] = React.useState<string>("");

  const match = (d: Dish) => (!vegOnly || d.diet === "veg" || d.diet === "vegan") && (!term.trim() || `${d.name} ${d.description} ${d.cuisine}`.toLowerCase().includes(term.trim().toLowerCase()));
  const sections = data.sections.map((s) => ({ ...s, items: s.items.filter(match) })).filter((s) => s.items.length > 0);
  const best = data.bestsellers.filter(match);
  const filtering = vegOnly || term.trim().length > 0;

  // Highlight the section currently in view
  React.useEffect(() => {
    if (tab !== "menu") return;
    const els = sections.map((s) => document.getElementById(`sec-${s.id}`)).filter(Boolean) as HTMLElement[];
    if (!els.length) return;
    const io = new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && setActiveSec(e.target.id.replace("sec-", ""))), { rootMargin: "-120px 0px -70% 0px" });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [sections.map((s) => s.id).join(","), tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: r.name, url });
      else {
        await navigator.clipboard.writeText(url);
        toast.success("Link copied");
      }
    } catch {
      /* user dismissed the share sheet */
    }
  };

  return (
    <div>
      {/* Hero */}
      <section className="overflow-hidden rounded-3xl border bg-card">
        <div className="relative">
          <FoodArt emoji={r.emoji} hue={r.brand_hue} image={r.cover_image} size="xl" rounded="rounded-none" className="h-40 w-full sm:h-56" />
          <div className="absolute right-3 top-3 flex gap-2">
            <FavoriteButton kind="restaurant" refId={r.id} label={r.name} className="h-9 w-9" />
            <button onClick={share} aria-label="Share restaurant" className="flex h-9 w-9 items-center justify-center rounded-full bg-card/90 shadow-soft backdrop-blur transition hover:scale-110">
              <Share2 className="h-4 w-4" />
            </button>
          </div>
          {!r.is_open && <div className="absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-[1px]"><Badge className="bg-foreground px-4 py-1.5 text-sm text-background">{r.status_label || "Closed"}</Badge></div>}
        </div>
        <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-[1fr_auto]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-2xl font-semibold sm:text-4xl">{r.name}</h1>
              <RatingPill value={r.rating} count={r.rating_count} className="text-xs" />
              {r.is_veg_only && <Badge variant="success">Pure veg</Badge>}
              {r.is_local && <Badge variant="mango">Local favourite</Badge>}
              {r.is_new && <Badge variant="soft">New</Badge>}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{r.cuisines.join(" · ")}</p>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
              <MapPin className="h-3.5 w-3.5" /> {r.area}, {r.city}
              <span aria-hidden>·</span>
              <span className={cn("font-semibold", r.is_open ? "text-success" : "text-destructive")}>{r.status_label}</span>
            </p>
            <p className="mt-2 max-w-2xl text-sm">{r.description}</p>
          </div>
          <dl className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4 lg:grid-cols-2">
            {[
              [<Clock key="a" className="h-4 w-4" />, `${r.eta_min} min`, "Delivery time"],
              [<Bike key="b" className="h-4 w-4" />, r.delivery_fee == null ? "—" : r.delivery_fee === 0 ? "Free" : inr(r.delivery_fee), r.distance_km != null ? `${r.distance_km.toFixed(1)} km away` : "Delivery fee"],
              [<Wallet key="c" className="h-4 w-4" />, inr(r.price_for_two), "For two"],
              [<ShoppingBag key="d" className="h-4 w-4" />, inr(r.min_order), "Min order"],
            ].map(([icon, v, l], i) => (
              <div key={i} className="rounded-xl bg-muted/60 px-3 py-2">
                <dt className="flex items-center justify-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{icon}{l}</dt>
                <dd className="text-base font-bold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        {!r.in_range && <p role="alert" className="border-t bg-warning-soft px-4 py-2.5 text-sm font-medium text-warning">This restaurant is outside its delivery radius ({r.delivery_radius_km} km) for {loc.label}. Choose a closer address to order.</p>}
        {data.offers.length > 0 && (
          <ul className="no-scrollbar flex gap-2.5 overflow-x-auto border-t p-3 sm:px-6" aria-label="Offers">
            {data.offers.map((o) => (
              <li key={o.id} className="flex shrink-0 items-center gap-2 rounded-xl border border-dashed border-primary/40 bg-primary-soft px-3 py-2 text-sm">
                <BadgePercent className="h-4 w-4 text-primary" />
                <span>
                  <span className="block font-bold leading-tight text-primary">{o.headline}</span>
                  <span className="block text-[11px] text-muted-foreground">{o.terms[0] || o.title}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button asChild variant="soft" size="sm">
          <Link href={`/group-order?restaurant=${r.slug}`}>
            <Users /> Start a group order here
          </Link>
        </Button>
        <Button asChild variant="soft" size="sm">
          <Link href={`/ai-assistant?q=${encodeURIComponent(`something good from ${r.name} under 400`)}`}>
            <Sparkles /> Ask AI what to order
          </Link>
        </Button>
      </div>

      <Tabs value={tab} onValueChange={setTab} className="mt-5">
        <TabsList>
          <TabsTrigger value="menu">Menu</TabsTrigger>
          <TabsTrigger value="reviews">Reviews ({data.reviews_summary.count})</TabsTrigger>
          <TabsTrigger value="info">Info</TabsTrigger>
        </TabsList>

        <TabsContent value="menu">
          <div className="sticky top-14 z-20 -mx-4 border-b glass px-4 py-2.5 sm:top-16 sm:mx-0 sm:rounded-b-xl sm:border sm:px-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-40 flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder={`Search in ${r.name}`} className="h-9 rounded-full pl-9" aria-label="Search this menu" />
              </div>
              <Chip active={vegOnly} onClick={() => setVegOnly((v) => !v)}>🟢 Veg only</Chip>
            </div>
            <nav aria-label="Menu sections" className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto">
              {sections.map((s) => (
                <button key={s.id} onClick={() => document.getElementById(`sec-${s.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })} className={cn("shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition", activeSec === s.id ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-accent")}>
                  {s.name} <span className="opacity-60">{s.items.length}</span>
                </button>
              ))}
            </nav>
          </div>

          {!filtering && data.customizable.length > 0 && (
            <Rail id="build" title={<span className="inline-flex items-center gap-2"><Sparkles className="h-5 w-5 text-primary" /> Build your meal</span>} description="Pick size, add-ons and spice — the price updates live.">
              {data.customizable.slice(0, 8).map((d) => (
                <DishCard key={d.id} dish={d} showRestaurant={false} />
              ))}
            </Rail>
          )}

          {!filtering && best.length > 0 && (
            <section className="mt-8" aria-labelledby="best">
              <h2 id="best" className="mb-3 font-display text-xl font-semibold">Bestsellers</h2>
              <div className="grid gap-3 lg:grid-cols-2">{best.map((d) => <DishRow key={d.id} dish={d} />)}</div>
            </section>
          )}

          {sections.map((s) => (
            <section key={s.id} id={`sec-${s.id}`} className="mt-8 scroll-mt-40" aria-labelledby={`h-${s.id}`}>
              <h2 id={`h-${s.id}`} className="mb-3 font-display text-xl font-semibold">{s.name} <span className="text-sm font-normal text-muted-foreground">({s.items.length})</span></h2>
              <div className="grid gap-3 lg:grid-cols-2">{s.items.map((d) => <DishRow key={d.id} dish={d} />)}</div>
            </section>
          ))}
          {sections.length === 0 && <EmptyState className="mt-8" icon={<Search className="h-7 w-7" />} title="No dishes match" description="Try a different word or turn off the veg filter." action={{ label: "Reset", onClick: () => { setTerm(""); setVegOnly(false); } }} />}
        </TabsContent>

        <TabsContent value="reviews">
          <ReviewsPanel idOrSlug={idOrSlug} summary={data.reviews_summary} />
        </TabsContent>

        <TabsContent value="info">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border bg-card p-5">
              <h2 className="mb-3 flex items-center gap-2 font-bold"><Store className="h-4 w-4 text-primary" /> About</h2>
              <p className="text-sm text-muted-foreground">{r.description}</p>
              <dl className="mt-4 grid gap-2 text-sm">
                <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Address</dt><dd className="text-right font-medium">{r.address_line}, {r.area}, {r.city} {r.pincode}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Hours</dt><dd className="font-medium">{r.opens_at} – {r.closes_at}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Avg. prep time</dt><dd className="font-medium">{r.prep_time_min} min</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Delivery radius</dt><dd className="font-medium">{r.delivery_radius_km} km</dd></div>
                {(r.packaging_charge ?? 0) > 0 && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Packaging</dt><dd className="font-medium">{inr(r.packaging_charge)}</dd></div>}
              </dl>
            </div>
            <div className="rounded-2xl border bg-card p-5">
              <h2 className="mb-3 flex items-center gap-2 font-bold"><Phone className="h-4 w-4 text-primary" /> Good to know</h2>
              <ul className="grid gap-2 text-sm text-muted-foreground">
                <li>• Prices are exactly what you'll see at checkout — delivery, packaging and taxes are itemised before you pay.</li>
                <li>• Allergens shown are provided by the restaurant. <strong className="text-foreground">Always verify ingredients with the restaurant.</strong></li>
                <li>• You can cancel free of charge until the restaurant accepts your order.</li>
                {r.tags.length > 0 && <li>• Tags: {r.tags.map((t) => t.replace(/_/g, " ")).join(", ")}</li>}
              </ul>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ReviewsPanel({ idOrSlug, summary }: { idOrSlug: string; summary: ReviewsSummary }) {
  const q = useInfiniteQuery({
    queryKey: ["restaurant-reviews", idOrSlug],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.get<Paged<Review>>(`/restaurants/${encodeURIComponent(idOrSlug)}/reviews`, { page: pageParam as number, page_size: 10 }),
    getNextPageParam: (l) => (l.has_more ? l.page + 1 : undefined),
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="grid gap-4">
      <ReviewSummary summary={summary} />
      {q.isLoading && <div className="flex justify-center py-8"><Spinner /></div>}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isSuccess && items.length === 0 && <EmptyState emoji="⭐" title="No reviews yet" description="Be the first to order and share how it went." />}
      {items.map((r) => <ReviewItem key={r.id} r={r} />)}
      {q.hasNextPage && <Button variant="outline" className="mx-auto" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load more reviews</Button>}
    </div>
  );
}
