"use client";
import * as React from "react";
import Link from "next/link";
import { ArrowRight, Bell, Bike, IndianRupee, MapPin, Navigation, PackageCheck, Star, Target, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { PageHeader, StatCard } from "@/components/common/page-header";
import { useDelivery, useShareLocationPref } from "@/components/delivery/context";
import { cn, inr, num } from "@/lib/utils";

export default function DeliveryHome() {
  const { me, approved, goOnline, toggling } = useDelivery();
  const p = me.partner;
  const loc = useShareLocationPref();
  const done = me.today.deliveries;
  const target = me.today.incentive_target;
  const pct = Math.min(100, Math.round((done / Math.max(target, 1)) * 100));
  const hour = new Date().getHours();
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={`${greet}, ${p.name.split(" ")[0]}`} description="Go online to receive delivery requests near you." />

      <section aria-label="Availability" className={cn("mb-5 overflow-hidden rounded-3xl border p-5 transition-colors", p.is_online ? "border-success/30 bg-success-soft" : "bg-card")}>
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 font-display text-2xl font-semibold">
              <span className={cn("h-3 w-3 rounded-full", p.is_online ? "animate-pulse bg-success" : "bg-muted-foreground/40")} aria-hidden />
              {p.is_online ? "You’re online" : "You’re offline"}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {!approved ? "Available after your account is approved." : p.is_online ? (me.has_active ? "Finish your current delivery to receive more requests." : "Looking for orders near you…") : "Switch on to start earning."}
            </p>
          </div>
          <Switch className="h-8 w-14 [&>span]:h-6 [&>span]:w-6 [&>span]:data-[state=checked]:translate-x-6" checked={p.is_online} disabled={!approved || toggling} onCheckedChange={(v) => goOnline(v, loc.share)} aria-label="Go online" />
        </div>
        {approved && (
          <label className="mt-4 flex items-center justify-between gap-3 border-t pt-3 text-sm">
            <span>
              <span className="flex items-center gap-1.5 font-semibold"><MapPin className="h-4 w-4" /> Share live location</span>
              <span className="text-xs text-muted-foreground">
                {loc.demo ? "Demo mode: off by default, so seeded partners stay in Indore." : "Customers see your bike on the map; dispatch picks the nearest partner. Your browser will ask for permission."}
              </span>
            </span>
            <Switch checked={loc.share} onCheckedChange={loc.setShare} aria-label="Share live location" />
          </label>
        )}
      </section>

      {approved && (me.has_active || me.pending_requests > 0) && (
        <div className="mb-5 grid gap-3 sm:grid-cols-2">
          {me.has_active && (
            <Link href="/delivery/active" className="flex items-center justify-between gap-3 rounded-2xl bg-primary p-4 text-primary-foreground shadow-soft transition hover:brightness-110">
              <span className="flex items-center gap-3"><Navigation className="h-6 w-6" /><span><span className="block font-bold">Delivery in progress</span><span className="text-xs opacity-90">Tap to continue</span></span></span>
              <ArrowRight className="h-5 w-5" />
            </Link>
          )}
          {me.pending_requests > 0 && (
            <Link href="/delivery/requests" className="flex items-center justify-between gap-3 rounded-2xl bg-mango p-4 text-mango-foreground shadow-soft transition hover:brightness-105">
              <span className="flex items-center gap-3"><Bell className="h-6 w-6" /><span><span className="block font-bold">{me.pending_requests} new request{me.pending_requests === 1 ? "" : "s"}</span><span className="text-xs opacity-90">Respond before they expire</span></span></span>
              <ArrowRight className="h-5 w-5" />
            </Link>
          )}
        </div>
      )}

      <div className="mb-5 grid grid-cols-2 gap-3">
        <StatCard label="Today’s earnings" value={inr(Math.round(me.today.earnings))} icon={<IndianRupee />} tone="success" />
        <StatCard label="Deliveries today" value={done} icon={<PackageCheck />} />
        <StatCard label="Wallet balance" value={inr(Math.round(p.wallet_balance))} icon={<Wallet />} hint={<Link href="/delivery/earnings" className="font-semibold text-primary hover:underline">Withdraw</Link>} />
        <StatCard label="Rating" value={p.rating ? p.rating.toFixed(2) : "New"} icon={<Star />} tone="warning" hint={`${num(p.rating_count)} ratings`} />
      </div>

      <section className="mb-5 rounded-2xl border bg-card p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold"><Target className="h-5 w-5 text-primary" /> Daily incentive</h2>
          <span className="text-sm font-bold tabular-nums">{Math.min(done, target)}/{target}</span>
        </div>
        <Progress value={pct} aria-label="Progress to daily incentive" />
        <p className="mt-2 text-sm text-muted-foreground">
          {me.today.incentive_remaining > 0 ? <>Complete <b className="text-foreground">{me.today.incentive_remaining} more</b> deliveries today to earn a <b className="text-foreground">{inr(me.today.incentive_amount)}</b> bonus.</> : <>You’ve unlocked today’s <b className="text-foreground">{inr(me.today.incentive_amount)}</b> incentive. Nice work!</>}
        </p>
      </section>

      <section className="grid grid-cols-3 gap-3 text-center text-sm">
        {[
          { v: num(p.total_deliveries), l: "Deliveries" },
          { v: `${num(Math.round(p.total_distance_km))} km`, l: "Distance" },
          { v: p.vehicle_type === "ev" ? "EV" : p.vehicle_type[0].toUpperCase() + p.vehicle_type.slice(1), l: p.vehicle_number || "Add vehicle no." },
        ].map((x) => (
          <div key={x.l} className="rounded-xl border bg-card p-3"><p className="flex items-center justify-center gap-1 font-display text-xl font-semibold"><Bike className="hidden h-4 w-4 text-muted-foreground" />{x.v}</p><p className="truncate text-xs text-muted-foreground">{x.l}</p></div>
        ))}
      </section>
      {!approved && <div className="mt-6 text-center"><Button asChild><Link href="/delivery/profile">Complete your profile</Link></Button></div>}
    </div>
  );
}
