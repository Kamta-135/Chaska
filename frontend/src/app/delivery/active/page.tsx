"use client";
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Banknote, CheckCircle2, Clock, KeyRound, MapPin, Navigation, Phone, ShieldAlert, Store } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RouteMap } from "@/components/common/route-map";
import { VegMark } from "@/components/common/marks";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState, ErrorState } from "@/components/common/states";
import { useDelivery, type Assignment } from "@/components/delivery/context";
import { api, errMsg } from "@/lib/api";
import { cn, inr } from "@/lib/utils";

interface StepResp { assignment: Assignment; wallet_balance: number; today: { deliveries: number; earnings: number } | null }

const LABELS: Record<string, { cta: string; hint: string }> = {
  arrived_restaurant: { cta: "I’ve reached the restaurant", hint: "Head to the restaurant. Tap when you arrive." },
  picked_up: { cta: "Picked up the order", hint: "Check the items and the bag seal, then tap." },
  arrived_customer: { cta: "I’ve reached the customer", hint: "Ride safe. Tap when you arrive at the drop location." },
  delivered: { cta: "Complete delivery", hint: "Ask the customer for their 4-digit delivery code." },
};
const mapsLink = (lat: number, lng: number) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=two-wheeler`;

export default function ActiveDeliveryPage() {
  const { refetch } = useDelivery();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["dp", "active"], queryFn: () => api.get<{ assignment: Assignment | null }>("/delivery/active"), refetchInterval: 8_000 });
  const [otp, setOtp] = React.useState("");
  const [otpErr, setOtpErr] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<{ a: Assignment; today: StepResp["today"] } | null>(null);

  const step = useMutation({
    mutationFn: (v: { id: string; step: string; otp?: string }) => api.post<StepResp>(`/delivery/deliveries/${v.id}/step`, v.otp ? { step: v.step, otp: v.otp } : { step: v.step }),
    onSuccess: (r, v) => {
      qc.invalidateQueries({ queryKey: ["dp"] });
      refetch();
      setOtp("");
      setOtpErr(null);
      if (v.step === "delivered") { setDone({ a: r.assignment, today: r.today }); toast.success(`Delivered! You earned ${inr(r.assignment.total_earning, { always2: true })}.`); }
      else toast.success("Status updated — the customer can see your progress.");
    },
    onError: (e, v) => {
      if (v.step === "delivered") setOtpErr(errMsg(e)); else toast.error(errMsg(e));
      qc.invalidateQueries({ queryKey: ["dp", "active"] });
    },
  });

  if (done) {
    return (
      <div className="mx-auto max-w-md py-8 text-center">
        <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-success-soft text-success"><CheckCircle2 className="h-10 w-10" /></div>
        <h1 className="font-display text-3xl font-semibold">Delivered!</h1>
        <p className="mt-1 text-muted-foreground">Order #{done.a.order_number} is complete. Thanks for the smooth ride.</p>
        <div className="mx-auto mt-5 max-w-xs rounded-2xl border bg-card p-4 text-left text-sm">
          <div className="flex justify-between py-1"><span className="text-muted-foreground">Base</span><b>{inr(done.a.earning, { always2: true })}</b></div>
          {done.a.bonus > 0 && <div className="flex justify-between py-1"><span className="text-muted-foreground">Peak bonus</span><b>{inr(done.a.bonus, { always2: true })}</b></div>}
          {done.a.tip > 0 && <div className="flex justify-between py-1"><span className="text-muted-foreground">Tip</span><b>{inr(done.a.tip, { always2: true })}</b></div>}
          {done.a.incentive > 0 && <div className="flex justify-between py-1"><span className="text-muted-foreground">Incentive</span><b>{inr(done.a.incentive, { always2: true })}</b></div>}
          <div className="mt-1 flex justify-between border-t pt-2 text-base"><span className="font-semibold">Total</span><b className="text-success">{inr(done.a.total_earning, { always2: true })}</b></div>
          {done.today && <p className="mt-2 text-xs text-muted-foreground">Today: {done.today.deliveries} deliveries · {inr(Math.round(done.today.earnings))}</p>}
        </div>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button asChild size="lg"><Link href="/delivery/requests">Find next order</Link></Button>
          <Button asChild size="lg" variant="outline"><Link href="/delivery/earnings">See earnings</Link></Button>
        </div>
      </div>
    );
  }

  if (q.isLoading) return <div className="skeleton mx-auto h-96 max-w-2xl rounded-2xl" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const a = q.data?.assignment;
  if (!a) return <div className="mx-auto max-w-lg"><EmptyState emoji="🛵" title="No active delivery" description="When you accept a request it shows up here with the map, contacts and step-by-step actions." action={{ label: "See requests", href: "/delivery/requests" }} /></div>;

  const next = a.next_step ?? "arrived_restaurant";
  const info = LABELS[next];
  const toRestaurant = next === "arrived_restaurant" || next === "picked_up";
  const dest = toRestaurant ? { name: a.restaurant.name, phone: a.restaurant.phone, lat: a.restaurant.lat, lng: a.restaurant.lng, address: a.restaurant.address } : { name: a.drop.name, phone: a.drop.phone, lat: a.drop.lat, lng: a.drop.lng, address: a.drop.address };
  const waiting = next === "picked_up" && !a.order_ready;
  const exhausted = (a.otp_attempts_left ?? 5) <= 0;
  const submit = () => {
    if (next === "delivered") {
      if (!/^\d{4}$/.test(otp)) return setOtpErr("Enter the 4-digit code the customer shows you.");
      setOtpErr(null);
      return step.mutate({ id: a.id, step: next, otp });
    }
    step.mutate({ id: a.id, step: next });
  };

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title={<>Order #{a.order_number}</>} description={`${a.item_count} item${a.item_count === 1 ? "" : "s"} · ${(a.pickup_distance_km + a.drop_distance_km).toFixed(1)} km total`} actions={<Badge variant="success" className="text-sm">{inr(a.total_earning, { always2: true })}</Badge>} />

      <RouteMap restaurant={{ lat: a.restaurant.lat, lng: a.restaurant.lng, emoji: a.restaurant.emoji, name: a.restaurant.name }} customer={{ lat: a.drop.lat, lng: a.drop.lng, label: a.drop.name }} height={240} className="mb-4" />

      <ol className="mb-4 grid grid-cols-4 gap-1.5" aria-label="Delivery progress">
        {(a.steps ?? []).map((s, i) => {
          const current = s.key === next;
          return (
            <li key={s.key} className={cn("rounded-xl border p-2 text-center text-[11px] font-semibold leading-tight", s.done ? "border-success/30 bg-success-soft text-success" : current ? "border-primary bg-primary-soft text-primary" : "text-muted-foreground")} aria-current={current ? "step" : undefined}>
              <span className={cn("mx-auto mb-1 flex h-5 w-5 items-center justify-center rounded-full text-[10px]", s.done ? "bg-success text-success-foreground" : current ? "bg-primary text-primary-foreground" : "bg-muted")}>{s.done ? "✓" : i + 1}</span>
              {s.label}
            </li>
          );
        })}
      </ol>

      <section className="mb-4 rounded-2xl border bg-card p-4">
        <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">{toRestaurant ? <Store className="h-3.5 w-3.5" /> : <MapPin className="h-3.5 w-3.5" />} {toRestaurant ? "Pickup" : "Drop"}</p>
        <p className="mt-1 text-lg font-bold">{dest.name}</p>
        <p className="text-sm text-muted-foreground">{dest.address}</p>
        {!toRestaurant && a.drop.instructions && <p className="mt-2 rounded-lg bg-mango-soft p-2 text-sm font-medium text-warning">“{a.drop.instructions}”</p>}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button asChild variant="outline"><a href={mapsLink(dest.lat, dest.lng)} target="_blank" rel="noreferrer noopener"><Navigation /> Navigate</a></Button>
          <Button asChild variant="outline"><a href={`tel:${dest.phone}`}><Phone /> Call</a></Button>
        </div>
      </section>

      <section className="mb-4 rounded-2xl border bg-card p-4">
        <h2 className="mb-2 text-sm font-bold">Order items</h2>
        <ul className="grid gap-1 text-sm">{a.items.map((i, k) => <li key={k} className="flex items-center gap-2"><VegMark isVeg={i.is_veg} /> <b>{i.quantity}×</b> {i.name}</li>)}</ul>
        {a.cash_to_collect > 0 ? (
          <p className="mt-3 flex items-center gap-2 rounded-xl bg-mango-soft p-3 text-sm font-bold text-warning"><Banknote className="h-5 w-5" /> Collect {inr(a.cash_to_collect, { always2: true })} in cash from the customer</p>
        ) : (
          <p className="mt-3 text-xs font-medium text-success">Prepaid order — no cash to collect.</p>
        )}
      </section>

      <section className="rounded-2xl border-2 border-primary/30 bg-card p-4" aria-live="polite">
        <p className="mb-3 text-sm text-muted-foreground">{info.hint}</p>
        {waiting && <p className="mb-3 flex items-start gap-2 rounded-xl bg-warning-soft p-3 text-sm font-medium text-warning"><Clock className="mt-0.5 h-4 w-4 shrink-0" /> The restaurant hasn’t marked this order ready yet{a.prep_remaining_min > 0 ? ` (about ${a.prep_remaining_min} min left)` : ""}. You can pick up once it is.</p>}
        {next === "delivered" && (
          <div className="mb-3 grid gap-1.5">
            <label htmlFor="otp" className="flex items-center gap-1.5 text-sm font-semibold"><KeyRound className="h-4 w-4" /> Customer’s delivery code</label>
            <Input id="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={4} placeholder="••••" value={otp} disabled={exhausted} onChange={(e) => { setOtp(e.target.value.replace(/\D/g, "")); setOtpErr(null); }} className="h-14 text-center font-mono text-3xl tracking-[0.6em]" aria-describedby="otp-help" />
            <p id="otp-help" className={cn("text-xs", otpErr || exhausted ? "font-medium text-destructive" : "text-muted-foreground")} role={otpErr ? "alert" : undefined}>
              {exhausted ? "Too many wrong attempts. Contact support to complete this delivery." : otpErr ?? `${a.otp_attempts_left ?? 5} attempt${a.otp_attempts_left === 1 ? "" : "s"} left. Never accept a code sent by message.`}
            </p>
          </div>
        )}
        <Button size="lg" className="h-14 w-full text-base" variant={next === "delivered" ? "success" : "default"} loading={step.isPending} disabled={waiting || exhausted || (next === "delivered" && otp.length !== 4)} onClick={submit}>{info.cta}</Button>
      </section>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
        <Link href="/delivery/help?sos=1" className="inline-flex items-center gap-1.5 font-semibold text-destructive hover:underline"><ShieldAlert className="h-4 w-4" /> Emergency / SOS</Link>
        <Link href={`/delivery/help?new=1&order=${a.order_id}`} className="inline-flex items-center gap-1.5 font-semibold text-muted-foreground hover:text-foreground hover:underline"><AlertTriangle className="h-4 w-4" /> Report a problem</Link>
      </div>
    </div>
  );
}
