"use client";
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Check, CheckCircle2, ChefHat, CircleDollarSign, ClipboardList, Receipt, Star, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AreaChart, HBars } from "@/components/common/charts";
import { PageHeader, SectionTitle, StatCard } from "@/components/common/page-header";
import { ErrorState } from "@/components/common/states";
import { useRestaurant } from "@/components/restaurant/context";
import { api } from "@/lib/api";
import { cn, inr } from "@/lib/utils";

interface Analytics {
  kpis: { orders: number; completed: number; cancelled: number; revenue: number; gross_sales: number; average_order_value: number; cancellation_rate: number; avg_prep_time_min: number; rating: number; unique_customers: number };
  revenue_by_day: { date: string; value: number }[];
  top_dishes: { name: string; quantity: number; revenue: number }[];
}

const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short" });

function Counter({ href, label, n, tone }: { href: string; label: string; n: number; tone: string }) {
  return (
    <Link href={href} className={cn("group flex items-center justify-between rounded-2xl border p-4 transition hover:shadow-soft", n > 0 && tone)}>
      <div><p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</p><p className="font-display text-4xl font-semibold tabular-nums">{n}</p></div>
      <ArrowRight className="h-5 w-5 text-muted-foreground transition group-hover:translate-x-1" />
    </Link>
  );
}

export default function RestaurantOverview() {
  const { me, can } = useRestaurant();
  const r = me.restaurant;
  const today = useQuery({ queryKey: ["rp-analytics", "today"], queryFn: () => api.get<Analytics>("/restaurant-portal/analytics", { range: "today" }), enabled: can.manage && can.orders, refetchInterval: 60_000 });
  const week = useQuery({ queryKey: ["rp-analytics", "7d"], queryFn: () => api.get<Analytics>("/restaurant-portal/analytics", { range: "7d" }), enabled: can.manage && can.orders });
  const inv = useQuery({ queryKey: ["rp-inventory", "summary"], queryFn: () => api.get<{ summary: { low: number; out: number } }>("/restaurant-portal/inventory"), enabled: can.orders });
  const ob = me.onboarding;
  const steps = [
    { done: ob.profile_complete, label: "Complete your restaurant profile", href: "/restaurant/dashboard/profile" },
    { done: ob.documents_uploaded, label: "Upload FSSAI, GST and bank documents", href: "/restaurant/dashboard/profile#documents" },
    { done: ob.menu_ready, label: "Add at least 5 dishes to your menu", href: "/restaurant/dashboard/menu" },
    { done: r.status === "approved", label: "Get approved by the Chaska team", href: "/restaurant/dashboard/profile" },
  ];
  const setupDone = steps.every((s) => s.done);
  const k = today.data?.kpis;

  return (
    <div>
      <PageHeader eyebrow={r.name} title={`Welcome back, ${me.user.full_name.split(" ")[0]}`} description={r.is_paused ? `Orders are paused${r.pause_reason ? ` — ${r.pause_reason}` : ""}.` : r.status === "approved" ? "Here's what's cooking today." : "Let's get your restaurant ready to go live."} />

      {!setupDone && (
        <section aria-label="Getting started" className="mb-6 rounded-2xl border bg-card p-5">
          <h2 className="font-bold">Getting started</h2>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {steps.map((s) => (
              <li key={s.label}>
                <Link href={s.href} className="flex items-center gap-3 rounded-xl border p-3 text-sm font-semibold transition hover:bg-accent/50">
                  <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full", s.done ? "bg-success text-success-foreground" : "border-2 border-dashed text-transparent")}><Check className="h-3.5 w-3.5" /></span>
                  <span className={s.done ? "text-muted-foreground line-through" : ""}>{s.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {can.orders && (
        <>
          <section aria-label="Live orders" className="grid gap-3 sm:grid-cols-3">
            <Counter href="/restaurant/dashboard/orders" label="New — accept now" n={me.counts.new} tone="border-destructive/40 bg-destructive/5" />
            <Counter href="/restaurant/dashboard/orders" label="Preparing" n={me.counts.preparing} tone="border-mango/50 bg-mango-soft/60" />
            <Counter href="/restaurant/dashboard/orders" label="Ready for pickup" n={me.counts.ready} tone="border-success/40 bg-success-soft/60" />
          </section>

          {inv.data && (inv.data.summary.low > 0 || inv.data.summary.out > 0) && (
            <Link href="/restaurant/dashboard/inventory" className="mt-4 flex items-center gap-3 rounded-xl border border-warning/40 bg-warning-soft p-3.5 text-sm font-semibold text-warning">
              <AlertTriangle className="h-4 w-4 shrink-0" /> {inv.data.summary.out > 0 ? `${inv.data.summary.out} dish${inv.data.summary.out > 1 ? "es are" : " is"} out of stock` : ""}{inv.data.summary.out > 0 && inv.data.summary.low > 0 ? " · " : ""}{inv.data.summary.low > 0 ? `${inv.data.summary.low} running low` : ""}. Review inventory <ArrowRight className="ml-auto h-4 w-4" />
            </Link>
          )}

          {can.manage && (
            <>
              <section aria-label="Today" className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Orders today" value={k ? k.orders : "—"} icon={<Receipt />} hint={k ? `${k.completed} delivered · ${k.cancelled} cancelled` : undefined} />
                <StatCard label="Revenue today" value={k ? inr(Math.round(k.revenue)) : "—"} icon={<CircleDollarSign />} tone="success" hint="After commission" />
                <StatCard label="Avg order value" value={k ? inr(Math.round(k.average_order_value)) : "—"} icon={<ClipboardList />} tone="warning" />
                <StatCard label="Rating" value={k?.rating ? k.rating.toFixed(1) : r.rating ? r.rating.toFixed(1) : "—"} icon={<Star />} hint={`${r.rating_count} reviews`} />
              </section>
              {today.isError && <div className="mt-4"><ErrorState error={today.error} onRetry={() => today.refetch()} /></div>}
              <div className="mt-6 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
                <section className="rounded-2xl border bg-card p-5" aria-labelledby="rev7">
                  <SectionTitle title={<span id="rev7">Revenue · last 7 days</span>} action={<Button asChild variant="ghost" size="sm"><Link href="/restaurant/dashboard/analytics">Full analytics <ArrowRight /></Link></Button>} />
                  {week.data ? <AreaChart data={week.data.revenue_by_day.map((d) => ({ label: dayLabel(d.date), value: d.value }))} height={200} format={(n) => inr(Math.round(n))} /> : <div className="skeleton h-[200px] rounded-xl" />}
                </section>
                <section className="rounded-2xl border bg-card p-5" aria-labelledby="top7">
                  <SectionTitle title={<span id="top7">Best sellers this week</span>} />
                  {week.data ? (week.data.top_dishes.length ? <HBars data={week.data.top_dishes.slice(0, 5).map((d) => ({ label: d.name, value: d.quantity }))} format={(n) => `${n} sold`} /> : <p className="text-sm text-muted-foreground">No orders yet this week.</p>) : <div className="skeleton h-40 rounded-xl" />}
                </section>
              </div>
            </>
          )}
        </>
      )}

      {can.orders && (
        <section className="mt-6 grid gap-3 sm:grid-cols-3" aria-label="Shortcuts">
          {[
            { href: "/restaurant/dashboard/menu", label: "Edit menu", icon: ChefHat },
            { href: "/restaurant/dashboard/reviews", label: "Reply to reviews", icon: Star },
            { href: "/restaurant/dashboard/settings", label: `Prep time: ${r.prep_time_min} min`, icon: Timer },
          ].map((s) => (
            <Link key={s.label} href={s.href} className="flex items-center gap-3 rounded-2xl border bg-card p-4 text-sm font-bold transition hover:shadow-soft"><s.icon className="h-5 w-5 text-primary" /> {s.label}<ArrowRight className="ml-auto h-4 w-4 text-muted-foreground" /></Link>
          ))}
        </section>
      )}
      {setupDone && !can.orders && <p className="mt-6 flex items-center gap-2 text-sm text-success"><CheckCircle2 className="h-4 w-4" /> Setup complete.</p>}
    </div>
  );
}
