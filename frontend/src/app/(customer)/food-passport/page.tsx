"use client";
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Award, Compass, Flame, MessageSquare, Receipt, Store, Users, Wallet } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { BarChart, HBars } from "@/components/common/charts";
import { PageHeader, SectionTitle, StatCard } from "@/components/common/page-header";
import { ErrorState } from "@/components/common/states";
import { Protected } from "@/components/customer/protected";
import { api } from "@/lib/api";
import type { Challenge, Passport } from "@/lib/types";
import { cn, inr, plural } from "@/lib/utils";

const STAMP_EMOJI: Record<string, string> = { "North Indian": "🍛", "South Indian": "🥞", Chinese: "🥡", Italian: "🍕", Mughlai: "🍗", Biryani: "🍚", Desserts: "🍰", Beverages: "🥤", "Street Food": "🌮", Healthy: "🥗", Burgers: "🍔", Rolls: "🌯", Snacks: "🍿", "Fast Food": "🍟", Continental: "🍝", Thai: "🍜", Japanese: "🍣", Mexican: "🌮", Bakery: "🥐", "Malwa": "🌽", "Indori": "🌽", Gujarati: "🍲", Rajasthani: "🥘", Punjabi: "🧈" };
const spiceLabel = (s: number) => (s < 0.5 ? "Mild" : s < 1.5 ? "Medium-mild" : s < 2.5 ? "Medium" : s < 3.5 ? "Hot" : "Fire-eater");

function LevelCard({ p }: { p: Passport }) {
  const { level, title, xp, xp_for_current, xp_for_next } = p.level;
  const span = Math.max(1, xp_for_next - xp_for_current);
  const pct = Math.min(100, Math.round(((xp - xp_for_current) / span) * 100));
  return (
    <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="relative overflow-hidden rounded-3xl border bg-[linear-gradient(135deg,hsl(var(--primary)/.14),hsl(var(--mango)/.18))] p-5 shadow-soft sm:p-7" aria-label="Your passport level">
      <div aria-hidden className="pointer-events-none absolute -right-8 -top-10 select-none text-[9rem] opacity-[.12]">🧭</div>
      <p className="text-xs font-bold uppercase tracking-widest text-primary">Chaska Food Passport</p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-3xl font-semibold sm:text-4xl">Level {level} · {title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{xp} XP · {Math.max(0, xp_for_next - xp)} XP to level {level + 1}</p>
        </div>
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary text-2xl font-black text-primary-foreground shadow-lift" aria-hidden>{level}</div>
      </div>
      <Progress className="mt-4 h-3" value={pct} aria-label={`${pct}% to next level`} />
      <p className="mt-2 text-xs text-muted-foreground">Earn XP with every delivered order, new cuisine, review and group order.</p>
    </motion.section>
  );
}

function ChallengeCard({ c }: { c: Challenge }) {
  const pct = Math.min(100, Math.round((c.progress / Math.max(1, c.target)) * 100));
  const rewards = [c.reward?.coins ? `${c.reward.coins} FoodCoins` : null, c.reward?.badge ? `“${c.reward.badge}” badge` : null, c.reward?.coupon ? "A coupon" : null].filter(Boolean).join(" + ");
  return (
    <article className={cn("rounded-2xl border bg-card p-4", c.completed && "border-success/40 bg-success-soft/40")}>
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-2xl" aria-hidden>{c.icon}</span>
        <div className="min-w-0 flex-1">
          <h3 className="font-bold leading-tight">{c.title}</h3>
          <p className="text-xs text-muted-foreground">{c.description}</p>
        </div>
        {c.completed && <span className="rounded-full bg-success px-2 py-0.5 text-[10px] font-bold uppercase text-success-foreground">Done</span>}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Progress value={pct} className="h-2" indicatorClassName={c.completed ? "bg-success" : undefined} aria-label={`${c.title} progress`} />
        <span className="shrink-0 text-xs font-bold tabular-nums">{Math.min(c.progress, c.target)}/{c.target}</span>
      </div>
      {rewards && <p className="mt-2 text-xs text-muted-foreground">Reward: <span className="font-semibold text-foreground">{rewards}</span></p>}
    </article>
  );
}

function PassportInner() {
  const q = useQuery({ queryKey: ["passport"], queryFn: () => api.get<Passport>("/me/passport") });
  const ch = useQuery({ queryKey: ["challenges"], queryFn: () => api.get<{ items: Challenge[] }>("/me/challenges") });
  const p = q.data;
  const monthly = (p?.monthly ?? []).map((m) => ({ label: new Date(`${m.month}-01T00:00:00`).toLocaleString("en-IN", { month: "short" }), value: m.orders }));
  return (
    <div>
      <PageHeader title="Food Passport" description="Your taste story — cuisines explored, favourites, and challenges that earn FoodCoins." actions={<Button asChild variant="soft"><Link href="/foodcoins"><Wallet /> FoodCoins</Link></Button>} />
      {q.isLoading && <div className="skeleton h-44 rounded-3xl" />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {p && (
        <div className="grid gap-8">
          <LevelCard p={p} />

          <section aria-label="Your numbers" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Orders" value={p.orders_completed} icon={<Receipt />} hint={`Avg ${inr(Math.round(p.average_order_value))} per order`} />
            <StatCard label="Total spent" value={inr(Math.round(p.total_spent))} icon={<Wallet />} tone="success" />
            <StatCard label="Cuisines tried" value={p.cuisines_explored} icon={<Compass />} tone="warning" hint={plural(p.restaurants_explored, "restaurant") + " explored"} />
            <StatCard label="Reviews" value={p.reviews_written} icon={<MessageSquare />} tone="default" hint={plural(p.group_orders, "group order")} />
          </section>

          <section aria-label="Your favourites" className="grid gap-3 sm:grid-cols-3">
            {[
              { l: "Favourite cuisine", v: p.favorite_cuisine, i: <Award className="h-4 w-4" /> },
              { l: "Go-to restaurant", v: p.favorite_restaurant, i: <Store className="h-4 w-4" /> },
              { l: "Most ordered dish", v: p.most_ordered_dish, i: <Flame className="h-4 w-4" /> },
            ].map((x) => (
              <div key={x.l} className="rounded-2xl border bg-card p-4">
                <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">{x.i} {x.l}</p>
                <p className="mt-1 truncate font-display text-xl font-semibold">{x.v || "Not yet — order to find out"}</p>
              </div>
            ))}
          </section>

          <section aria-labelledby="stamps">
            <SectionTitle title={<span id="stamps">Cuisine stamps</span>} description={p.cuisines.length ? `${plural(p.cuisines_explored, "cuisine")} collected. Order from a new one to earn another stamp.` : "Order from different cuisines to collect stamps."} />
            {p.cuisines.length === 0 ? (
              <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">No stamps yet. <Link href="/categories" className="font-semibold text-primary hover:underline">Explore cuisines</Link></p>
            ) : (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {p.cuisines.map((c, i) => (
                  <motion.li key={c.name} initial={{ opacity: 0, scale: 0.9, rotate: -3 }} animate={{ opacity: 1, scale: 1, rotate: i % 2 ? 1.5 : -1.5 }} transition={{ delay: Math.min(i, 10) * 0.04 }} className="rounded-2xl border-2 border-dashed border-primary/40 bg-card p-3 text-center">
                    <div className="text-3xl" aria-hidden>{STAMP_EMOJI[c.name] ?? "🍽️"}</div>
                    <p className="mt-1 truncate text-sm font-bold">{c.name}</p>
                    <p className="text-xs text-muted-foreground">{plural(c.count, "order")}</p>
                  </motion.li>
                ))}
              </ul>
            )}
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <section aria-labelledby="tops" className="rounded-2xl border bg-card p-5">
              <SectionTitle title={<span id="tops">Your top dishes</span>} />
              {p.top_dishes.length ? <HBars data={p.top_dishes.map((d) => ({ label: d.name, value: d.count }))} format={(n) => `${n}×`} /> : <p className="text-sm text-muted-foreground">Order a few meals and your favourites will show up here.</p>}
            </section>
            <section aria-labelledby="month" className="rounded-2xl border bg-card p-5">
              <SectionTitle title={<span id="month">Orders by month</span>} />
              {monthly.length ? <BarChart data={monthly} height={180} format={(n) => String(Math.round(n))} unit=" orders" /> : <p className="text-sm text-muted-foreground">Your monthly activity will appear here.</p>}
            </section>
          </div>

          <section aria-label="Spice preference" className="rounded-2xl border bg-card p-5">
            <SectionTitle title="Spice meter" description={`Based on your orders you're a “${spiceLabel(p.spice_preference)}” eater.`} />
            <div className="flex items-center gap-1" role="img" aria-label={`Spice level ${p.spice_preference.toFixed(1)} of 4`}>
              {[0, 1, 2, 3].map((i) => <Flame key={i} className={cn("h-7 w-7", p.spice_preference > i ? "fill-destructive text-destructive" : p.spice_preference > i - 0.5 ? "fill-destructive/40 text-destructive/60" : "text-muted-foreground/40")} />)}
            </div>
          </section>

          <section aria-labelledby="badges">
            <SectionTitle title={<span id="badges">Badges</span>} />
            {p.badges.length === 0 ? (
              <p className="rounded-2xl border border-dashed p-5 text-sm text-muted-foreground">No badges yet — complete a challenge below to earn your first one.</p>
            ) : (
              <ul className="flex flex-wrap gap-3">
                {p.badges.map((b, i) => (
                  <li key={(b.key ?? b.title) + i} className="flex items-center gap-2 rounded-full border bg-card px-4 py-2 text-sm font-semibold shadow-soft"><span aria-hidden>{b.icon ?? "🏅"}</span> {b.title}</li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      <section aria-labelledby="challenges" className="mt-8">
        <SectionTitle title={<span id="challenges" className="inline-flex items-center gap-2"><Users className="h-5 w-5 text-primary" /> Challenges</span>} description="Finish challenges to earn FoodCoins and badges. Progress updates automatically as you order." />
        {ch.isLoading && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-28 rounded-2xl" />)}</div>}
        {ch.isError && <ErrorState error={ch.error} onRetry={() => ch.refetch()} />}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{ch.data?.items.map((c) => <ChallengeCard key={c.id} c={c} />)}</div>
      </section>
    </div>
  );
}

export default function FoodPassportPage() {
  return (
    <Protected>
      <PassportInner />
    </Protected>
  );
}
