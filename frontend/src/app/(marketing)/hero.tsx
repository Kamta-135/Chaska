"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Clock, Search, Star } from "lucide-react";
import { FoodArt } from "@/components/common/food-art";
import { api } from "@/lib/api";
import { useLocation } from "@/lib/location";
import { inr } from "@/lib/utils";
import type { Dish, Restaurant } from "@/lib/types";

interface Category { id: string; name: string; emoji: string; hue: number; image_url: string | null }
interface Home { near_you: Restaurant[]; budget_meals: Dish[]; trending: Dish[] }
const rise = { initial: { opacity: 0, y: 24 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true } };
const BANNERS = [
  { match: /thali|chaat|poha|samosa/i, title: "Budget meals", sub: "Tasty picks under ₹200", q: "meals under 200", bg: "from-orange-600 to-amber-500" },
  { match: /biryani/i, title: "Biryani time", sub: "Dum-cooked and full of flavour", q: "biryani", bg: "from-red-700 to-orange-500" },
  { match: /jamun|brownie|jalebi|cake|phirni|kulfi/i, title: "Sweet cravings", sub: "Desserts for every mood", q: "desserts", bg: "from-rose-600 to-pink-500" },
];

export function Hero() {
  const router = useRouter();
  const reduce = useReducedMotion();
  const { loc } = useLocation();
  const [q, setQ] = React.useState("");
  const [veg, setVeg] = React.useState(false);
  const [slide, setSlide] = React.useState(0);
  const home = useQuery({ queryKey: ["landing", loc.lat.toFixed(3), loc.lng.toFixed(3)], queryFn: () => api.get<Home>("/home", { lat: loc.lat, lng: loc.lng }), staleTime: 120_000 });
  const cats = useQuery({ queryKey: ["landing-categories"], queryFn: () => api.get<{ items: Category[] }>("/categories"), staleTime: 300_000 });
  React.useEffect(() => {
    if (reduce) return;
    const t = setInterval(() => setSlide((s) => (s + 1) % BANNERS.length), 4000);
    return () => clearInterval(t);
  }, [reduce]);
  const dishes = Array.from(new Map([...(home.data?.trending ?? []), ...(home.data?.budget_meals ?? [])].map((d) => [d.name, d])).values())
    .filter((d) => !veg || d.is_veg)
    .sort((a, b) => Number(!!b.image_url) - Number(!!a.image_url));
  const places = (home.data?.near_you ?? []).filter((r) => !veg || r.is_veg_only);
  const banner = BANNERS[slide];
  const art = dishes.find((d) => d.image_url && banner.match.test(d.name));
  const go = (e: React.FormEvent) => { e.preventDefault(); router.push(`/search?q=${encodeURIComponent(q.trim() || "popular")}`); };

  return (
    <div className="mx-auto grid w-full min-w-0 max-w-3xl grid-cols-1 gap-6 rounded-3xl bg-white p-4 text-zinc-900 shadow-xl sm:p-6">
      <h1 className="sr-only">Order food online with Chaska</h1>
      <div className="flex flex-wrap items-center gap-3">
        <form onSubmit={go} role="search" className="flex min-w-0 flex-1 basis-64 items-center gap-3 rounded-2xl border border-zinc-200 bg-zinc-50 px-4">
          <Search className="h-5 w-5 shrink-0 text-orange-600" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={120} aria-label="Search dishes or restaurants" placeholder="Search for food or restaurants…" className="h-13 min-w-0 flex-1 bg-transparent py-3.5 outline-none placeholder:text-zinc-500" />
        </form>
        <button type="button" role="switch" aria-checked={veg} onClick={() => setVeg(!veg)} className="flex items-center gap-2 rounded-2xl border border-zinc-200 px-4 py-3 text-sm font-bold">
          Veg only
          <span className={`flex h-6 w-11 rounded-full p-0.5 transition ${veg ? "justify-end bg-green-600" : "justify-start bg-zinc-300"}`}><motion.span layout className="h-5 w-5 rounded-full bg-white shadow" /></span>
        </button>
      </div>

      <div className="relative h-40 overflow-hidden rounded-2xl sm:h-52">
        <AnimatePresence initial={false}>
          <motion.div key={slide} initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "-100%" }} transition={{ duration: 0.6, ease: "easeInOut" }} className={`absolute inset-0 bg-gradient-to-r ${banner.bg} text-white`}>
            {art && <div className="absolute inset-y-0 right-0 w-1/2 [mask-image:linear-gradient(90deg,transparent,#000_35%)]"><FoodArt emoji={art.emoji} hue={art.brand_hue} image={art.image_url} size="xl" rounded="rounded-none" className="h-full w-full" /></div>}
            <div className="relative flex h-full max-w-[60%] flex-col items-start justify-center gap-1.5 pl-5 sm:pl-7">
              <p className="font-display text-2xl font-extrabold leading-tight sm:text-4xl">{banner.title}</p>
              <p className="text-xs font-medium sm:text-base">{banner.sub}</p>
              <Link href={`/search?q=${encodeURIComponent(banner.q)}`} className="mt-1 rounded-full bg-white px-4 py-1.5 text-xs font-bold text-orange-700 transition hover:scale-105">Order now</Link>
            </div>
          </motion.div>
        </AnimatePresence>
        <div className="absolute bottom-3 right-4 flex gap-1.5">
          {BANNERS.map((b, i) => <button key={b.title} type="button" aria-label={`Show ${b.title}`} onClick={() => setSlide(i)} className={`h-2 rounded-full bg-white transition-all ${i === slide ? "w-6" : "w-2 opacity-60"}`} />)}
        </div>
      </div>

      <motion.section {...rise} className="min-w-0" aria-labelledby="fav-h">
        <h2 id="fav-h" className="mb-3 text-xl font-extrabold">What’s your favourite food?</h2>
        <ul className="flex gap-3 overflow-x-auto pb-1 pt-2 [scrollbar-width:none]">
          {cats.data?.items.map((c) => (
            <li key={c.id} className="w-[4.5rem] shrink-0 text-center">
              <Link href={`/search?q=${encodeURIComponent(c.name)}`} className="group block">
                <span aria-hidden className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-orange-50 text-3xl ring-1 ring-orange-100 transition group-hover:-translate-y-1 group-hover:scale-110 group-hover:bg-orange-100">{c.emoji}</span>
                <span className="mt-1.5 block text-xs font-bold leading-tight">{c.name}</span>
              </Link>
            </li>
          ))}
        </ul>
      </motion.section>

      <motion.section {...rise} aria-labelledby="near-h" className="min-w-0">
        <div className="mb-3 flex items-center justify-between"><h2 id="near-h" className="text-xl font-extrabold">Fastest near you</h2><Link href="/restaurants" className="text-sm font-bold text-orange-700">See all →</Link></div>
        <ul className="grid gap-4 sm:grid-cols-2">
          {[...places].sort((a, b) => a.prep_time_min - b.prep_time_min).slice(0, 6).map((r) => (
            <li key={r.id} className="min-w-0">
              <Link href={`/restaurant/${r.slug}`} className="group block overflow-hidden rounded-2xl border border-zinc-200 shadow-sm transition hover:shadow-xl">
                <div className="h-44 overflow-hidden"><FoodArt emoji={r.emoji} hue={r.brand_hue} image={r.cover_image} size="lg" rounded="rounded-none" className="h-full w-full transition duration-500 group-hover:scale-110" /></div>
                <div className="p-3">
                  <p className="flex items-center justify-between gap-2"><span className="truncate font-bold">{r.name}</span><span className="flex shrink-0 items-center gap-1 rounded-lg bg-green-700 px-2 py-0.5 text-xs font-bold text-white">{r.rating.toFixed(1)}<Star className="h-3 w-3 fill-current" /></span></p>
                  <p className="truncate text-xs text-zinc-600">{r.cuisines.join(", ")}</p>
                  <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-zinc-700"><Clock className="h-3.5 w-3.5 text-orange-600" />{r.prep_time_min} min prep · {inr(r.price_for_two)} for two</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
        {veg && !places.length && <p className="text-sm text-zinc-600">No pure-veg restaurant nearby right now.</p>}
      </motion.section>

      <motion.section {...rise} aria-labelledby="pop-h" className="min-w-0">
        <h2 id="pop-h" className="mb-3 text-xl font-extrabold">Popular dishes</h2>
        <ul className="flex snap-x gap-3 overflow-x-auto pb-2 [scrollbar-width:none]">
          {dishes.slice(0, 8).map((d) => (
            <motion.li key={d.id} whileHover={{ y: -4 }} className="w-44 shrink-0 snap-start">
              <Link href={`/restaurant/${d.restaurant.slug}`} className="group block overflow-hidden rounded-2xl border border-zinc-200 shadow-sm hover:shadow-xl">
                <div className="h-32 overflow-hidden"><FoodArt emoji={d.emoji} hue={d.brand_hue} image={d.image_url} size="lg" rounded="rounded-none" className="h-full w-full transition duration-500 group-hover:scale-110" /></div>
                <div className="p-3"><p className="truncate font-bold">{d.name}</p><p className="truncate text-xs text-zinc-600">{d.restaurant.name}</p><p className="mt-1 flex items-center justify-between text-sm font-extrabold">{inr(d.price)}<span className={`text-xs ${d.is_veg ? "text-green-700" : "text-red-700"}`}>● {d.is_veg ? "Veg" : "Non-veg"}</span></p></div>
              </Link>
            </motion.li>
          ))}
        </ul>
      </motion.section>

    </div>
  );
}
