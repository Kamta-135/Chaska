"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, Clock, Link2, Search, Users, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FoodArt } from "@/components/common/food-art";
import { Field, PageHeader, SectionTitle } from "@/components/common/page-header";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { Protected } from "@/components/customer/protected";
import { api, errMsg } from "@/lib/api";
import { useDebounced, useUrlParams } from "@/lib/hooks";
import { useLocation } from "@/lib/location";
import type { Group, Paged, Restaurant } from "@/lib/types";
import { cn, inr, plural } from "@/lib/utils";

const DEADLINES = [
  { value: "15", label: "15 min" },
  { value: "30", label: "30 min" },
  { value: "60", label: "1 hour" },
  { value: "120", label: "2 hours" },
] as const;

const STEPS = [
  { icon: Link2, t: "Start & share", d: "Pick a restaurant and send the invite link on WhatsApp or anywhere." },
  { icon: Users, t: "Everyone adds their own", d: "Friends join with one tap and choose what they like — you see it live." },
  { icon: Wallet, t: "Split fairly", d: "Delivery, taxes and discounts are shared in proportion. Pay all, or everyone pays their share." },
  { icon: Clock, t: "One delivery", d: "The organiser places it once. Track it together." },
];

function RestaurantPicker({ value, onChange }: { value: Restaurant | null; onChange: (r: Restaurant | null) => void }) {
  const { q: locQ } = useLocation();
  const [term, setTerm] = React.useState("");
  const dq = useDebounced(term.trim(), 250);
  const list = useQuery({ queryKey: ["gr-restaurants", dq, locQ.lat.toFixed(3), locQ.lng.toFixed(3)], queryFn: () => api.get<Paged<Restaurant>>("/restaurants", { q: dq || undefined, ...locQ, page_size: 8, open_now: dq ? undefined : true }), enabled: !value });
  if (value) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-primary/40 bg-primary-soft p-3">
        <FoodArt emoji={value.emoji} hue={value.brand_hue} size="sm" className="h-12 w-12" />
        <div className="min-w-0 flex-1"><p className="truncate font-bold">{value.name}</p><p className="truncate text-xs text-muted-foreground">{value.cuisines.slice(0, 3).join(" · ")} · {value.area}</p></div>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Choose a different restaurant" onClick={() => onChange(null)}><X /></Button>
      </div>
    );
  }
  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search restaurants or cuisines" className="pl-9" aria-label="Search restaurants" />
      </div>
      {list.isError && <p role="alert" className="mt-2 text-xs text-destructive">{errMsg(list.error)}</p>}
      <ul className="mt-2 grid max-h-72 gap-1.5 overflow-y-auto pr-1">
        {list.isLoading && [0, 1, 2].map((i) => <li key={i} className="skeleton h-14 rounded-xl" />)}
        {list.data?.items.length === 0 && <li className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">No restaurants match “{dq}”.</li>}
        {list.data?.items.map((r) => (
          <li key={r.id}>
            <button type="button" disabled={!r.is_open} onClick={() => onChange(r)} className="flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition hover:bg-accent/60 disabled:cursor-not-allowed disabled:opacity-55">
              <FoodArt emoji={r.emoji} hue={r.brand_hue} size="xs" className="h-11 w-11" />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{r.name}</span><span className="block truncate text-xs text-muted-foreground">{r.cuisines.slice(0, 2).join(" · ")} · {r.eta_min} min{!r.is_open ? " · Closed now" : ""}</span></span>
              <ArrowRight className="h-4 w-4 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StartForm({ presetSlug }: { presetSlug: string }) {
  const router = useRouter();
  const [rest, setRest] = React.useState<Restaurant | null>(null);
  const [title, setTitle] = React.useState("");
  const [deadline, setDeadline] = React.useState<string>("30");
  const [budget, setBudget] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  const { q: locQ } = useLocation();
  const preset = useQuery({ queryKey: ["gr-preset", presetSlug], enabled: !!presetSlug, queryFn: () => api.get<{ restaurant: Restaurant }>(`/restaurants/${encodeURIComponent(presetSlug)}`, locQ) });
  React.useEffect(() => { if (preset.data && !rest) setRest(preset.data.restaurant); }, [preset.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = useMutation({
    mutationFn: () => {
      const b = budget.trim() ? Number(budget) : null;
      return api.post<{ group: Group }>("/group-orders", { restaurant_id: rest!.id, deadline_minutes: Number(deadline), per_person_budget: b, title: title.trim() || undefined });
    },
    onSuccess: (r) => { toast.success("Group order created — share the link!"); router.push(`/group-order/${r.group.code}`); },
    onError: (e) => setErr(errMsg(e)),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!rest) return setErr("Choose a restaurant first.");
    if (budget.trim() && (!(Number(budget) > 0) || Number(budget) > 10000)) return setErr("Budget must be between ₹1 and ₹10,000 — or leave it blank.");
    create.mutate();
  };
  return (
    <form onSubmit={submit} className="grid gap-5 rounded-2xl border bg-card p-5 shadow-soft" aria-label="Start a group order">
      <h2 className="font-display text-xl font-semibold">Start a group order</h2>
      <Field label="Restaurant" required><RestaurantPicker value={rest} onChange={setRest} /></Field>
      <Field label="Name it" htmlFor="g-title" hint="Optional — e.g. “Friday pizza night”.">
        <Input id="g-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="Team lunch" />
      </Field>
      <Field label="Ordering closes in" hint="After this, dishes can't be added and the organiser places the order.">
        <Segmented label="Deadline" value={deadline as (typeof DEADLINES)[number]["value"]} onChange={setDeadline} options={DEADLINES.map((d) => ({ value: d.value, label: d.label }))} />
      </Field>
      <Field label="Per-person budget" htmlFor="g-budget" hint="Optional — we'll flag anyone who goes over it.">
        <div className="flex items-center gap-2"><span className="flex h-10 items-center rounded-lg border bg-muted px-3 text-sm font-semibold">₹</span><Input id="g-budget" inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^\d]/g, "").slice(0, 5))} placeholder="No limit" /></div>
        <div className="mt-1 flex flex-wrap gap-1.5">{[150, 250, 400, 600].map((b) => <button key={b} type="button" onClick={() => setBudget(String(b))} className={cn("rounded-full border px-3 py-1 text-xs font-semibold hover:bg-accent", budget === String(b) && "border-primary bg-primary-soft text-primary")}>{inr(b)}</button>)}</div>
      </Field>
      {err && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{err}</p>}
      <Button type="submit" size="lg" loading={create.isPending}><Users /> Create group order</Button>
    </form>
  );
}

function JoinByCode() {
  const router = useRouter();
  const [code, setCode] = React.useState("");
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const c = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (c.length < 4) return void toast.error("Enter the code from your friend's invite link.");
    router.push(`/group-order/${c}`);
  };
  return (
    <form onSubmit={go} className="flex gap-2" aria-label="Join a group order">
      <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Invite code, e.g. PIZZA1" className="uppercase" aria-label="Invite code" maxLength={12} />
      <Button type="submit" variant="outline">Join</Button>
    </form>
  );
}

function Inner() {
  const { get } = useUrlParams();
  const mine = useQuery({ queryKey: ["groups"], queryFn: () => api.get<{ items: Group[] }>("/group-orders"), refetchInterval: 30_000 });
  return (
    <div>
      <PageHeader title="Group orders" description="One cart, many people. Everyone picks their own dishes; the bill is split fairly." />
      <ol className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="How group ordering works">
        {STEPS.map((s, i) => (
          <li key={s.t} className="flex gap-3 rounded-2xl border bg-card p-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary"><s.icon className="h-5 w-5" /></span>
            <div><p className="text-sm font-bold"><span className="text-muted-foreground">{i + 1}.</span> {s.t}</p><p className="text-xs text-muted-foreground">{s.d}</p></div>
          </li>
        ))}
      </ol>
      <div className="grid gap-8 lg:grid-cols-[1.1fr_1fr] lg:items-start">
        <StartForm presetSlug={get("restaurant")} />
        <div className="grid gap-6">
          <section aria-labelledby="join-h" className="rounded-2xl border bg-card p-5">
            <h2 id="join-h" className="mb-1 font-bold">Have an invite code?</h2>
            <p className="mb-3 text-sm text-muted-foreground">Or just open the link your friend sent you.</p>
            <JoinByCode />
          </section>
          <section aria-labelledby="mine-h">
            <SectionTitle title={<span id="mine-h">Your group orders</span>} />
            {mine.isLoading && <div className="skeleton h-24 rounded-2xl" />}
            {mine.isError && <ErrorState error={mine.error} onRetry={() => mine.refetch()} />}
            {mine.data && mine.data.items.length === 0 && <EmptyState emoji="👯" title="No group orders yet" description="Start one and share the link." className="py-8" />}
            <ul className="grid gap-3">
              {mine.data?.items.map((g) => (
                <li key={g.id}>
                  <Link href={`/group-order/${g.code}`} className="flex items-center gap-3 rounded-2xl border bg-card p-3.5 transition hover:shadow-soft">
                    <FoodArt emoji={g.restaurant.emoji} hue={g.restaurant.brand_hue} size="xs" className="h-12 w-12" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold">{g.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{g.restaurant.name} · {plural(g.member_count ?? 0, "person", "people")}{g.is_organizer ? " · You organise" : ""}</p>
                    </div>
                    <StatusBadge status={g.status} label={g.status_label} />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

export default function GroupOrderPage() {
  return (
    <Protected>
      <React.Suspense fallback={null}>
        <Inner />
      </React.Suspense>
    </Protected>
  );
}
