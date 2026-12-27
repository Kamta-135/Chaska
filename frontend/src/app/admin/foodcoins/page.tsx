"use client";
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Coins, Edit3, HandCoins, Plus, Scale, Settings, Trophy } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Pick } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { HBars } from "@/components/common/charts";
import { Field, PageHeader, StatCard } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { DataTable, Panel } from "@/components/admin/kit";
import { api, errMsg } from "@/lib/api";
import { useUrlParams } from "@/lib/hooks";
import type { Paged } from "@/lib/types";
import { cn, formatDate, humanize, inr, num, timeAgo } from "@/lib/utils";

/* ---------------------------------------------------------------------------------------------- ledger */
interface Tx { id: string; user: string; email: string; amount: number; kind: string; reason: string; description: string; balance_after: number; created_at: string }
type LedgerResp = Paged<Tx> & { summary: { issued: number; redeemed: number; outstanding: number; outstanding_liability_inr: number; coin_value_inr: number; by_reason: Record<string, number> } };

function Ledger() {
  const [page, setPage] = React.useState(1);
  const q = useQuery({ queryKey: ["admin", "foodcoins", page], queryFn: () => api.get<LedgerResp>("/admin/foodcoins", { page, page_size: 20 }), placeholderData: (p) => p });
  if (q.isLoading) return <div className="skeleton h-96 rounded-2xl" />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const s = d.summary;
  const reasons = Object.entries(s.by_reason).sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label: humanize(label), value }));
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Coins issued" value={num(s.issued)} icon={<Coins />} tone="success" hint="All time" />
        <StatCard label="Coins redeemed" value={num(s.redeemed)} icon={<HandCoins />} hint={s.issued ? `${Math.round((s.redeemed / s.issued) * 100)}% of issued` : undefined} />
        <StatCard label="Outstanding coins" value={num(s.outstanding)} icon={<Coins />} tone="warning" hint="Sitting in customer wallets" />
        <StatCard label="Liability" value={inr(s.outstanding_liability_inr, { always2: true })} icon={<Scale />} tone="danger" hint={`At ${inr(s.coin_value_inr, { always2: true })} per coin`} />
      </div>
      <div className="grid gap-5 lg:grid-cols-[1fr_1.6fr]">
        <Panel title="Where coins come from" action={<Button asChild variant="ghost" size="sm"><Link href="/admin/settings"><Settings /> Edit rules</Link></Button>}>
          {reasons.length ? <HBars data={reasons} format={(n) => `${num(n)} coins`} /> : <p className="text-sm text-muted-foreground">No coins issued yet.</p>}
          <p className="mt-3 text-xs text-muted-foreground">Earning rates, bonuses and the redemption cap are edited in Settings → FoodCoins.</p>
        </Panel>
        <Panel title="Recent activity">
          <DataTable
            caption="FoodCoins ledger"
            fetching={q.isFetching}
            minWidth="36rem"
            rows={d.items}
            rowKey={(t) => t.id}
            empty={<p className="text-sm text-muted-foreground">No transactions yet.</p>}
            cols={[
              { key: "u", header: "Customer", cell: (t) => <div><p className="font-semibold">{t.user || "—"}</p><p className="text-xs text-muted-foreground">{t.email}</p></div> },
              { key: "a", header: "Coins", align: "right", cell: (t) => <span className={cn("font-bold", t.amount > 0 ? "text-success" : "text-destructive")}>{t.amount > 0 ? "+" : ""}{t.amount}</span> },
              { key: "r", header: "Reason", cell: (t) => <div><p className="font-medium">{humanize(t.reason)}</p><p className="max-w-[14rem] truncate text-xs text-muted-foreground" title={t.description}>{t.description}</p></div> },
              { key: "b", header: "Balance", align: "right", cell: (t) => t.balance_after },
              { key: "d", header: "When", cell: (t) => <span className="whitespace-nowrap text-muted-foreground" title={formatDate(t.created_at, true)}>{timeAgo(t.created_at)}</span> },
            ]}
          />
          <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
        </Panel>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------- challenges */
type Kind = "new_cuisines" | "healthy_orders" | "local_restaurants" | "orders" | "group_orders" | "reviews";
interface Challenge { id: string; slug: string; title: string; description: string; kind: Kind; target: number; reward_coins: number; reward_badge: string | null; reward_coupon: { kind: string; value: number; min_order: number } | null; icon: string; is_active: boolean }
const KINDS: { value: Kind; label: string; unit: string }[] = [
  { value: "orders", label: "Place orders", unit: "orders" },
  { value: "new_cuisines", label: "Try new cuisines", unit: "cuisines" },
  { value: "healthy_orders", label: "Order healthy dishes", unit: "orders" },
  { value: "local_restaurants", label: "Support local restaurants", unit: "restaurants" },
  { value: "group_orders", label: "Join group orders", unit: "group orders" },
  { value: "reviews", label: "Write reviews", unit: "reviews" },
];
const toBody = (c: Challenge, active = c.is_active) => ({ title: c.title, description: c.description, kind: c.kind, target: c.target, reward_coins: c.reward_coins, reward_badge: c.reward_badge || null, reward_coupon_value: c.reward_coupon?.value ?? null, reward_coupon_min_order: c.reward_coupon?.min_order ?? 0, icon: c.icon, is_active: active });

function ChallengeDialog({ c, open, onClose }: { c: Challenge | null; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const blank = { title: "", description: "", kind: "orders" as Kind, target: "3", reward_coins: "50", reward_badge: "", coupon_value: "", coupon_min: "", icon: "🏅", is_active: true };
  const [f, setF] = React.useState(blank);
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  React.useEffect(() => {
    if (!open) return;
    setErrs({});
    setF(c ? { title: c.title, description: c.description, kind: c.kind, target: String(c.target), reward_coins: String(c.reward_coins), reward_badge: c.reward_badge ?? "", coupon_value: c.reward_coupon?.value ? String(c.reward_coupon.value) : "", coupon_min: c.reward_coupon?.min_order ? String(c.reward_coupon.min_order) : "", icon: c.icon, is_active: c.is_active } : blank);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, c]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => { setF((p) => ({ ...p, [k]: v })); setErrs((e) => ({ ...e, [k]: "" })); };
  const save = useMutation({
    mutationFn: () => {
      const body = { title: f.title.trim(), description: f.description.trim(), kind: f.kind, target: Number(f.target), reward_coins: Number(f.reward_coins || 0), reward_badge: f.reward_badge.trim() || null, reward_coupon_value: f.coupon_value ? Number(f.coupon_value) : null, reward_coupon_min_order: Number(f.coupon_min || 0), icon: f.icon.trim() || "🏅", is_active: f.is_active };
      return c ? api.put(`/admin/challenges/${c.id}`, body) : api.post("/admin/challenges", body);
    },
    onSuccess: () => { toast.success(c ? "Challenge updated." : "Challenge created — customers see it in their Food Passport."); qc.invalidateQueries({ queryKey: ["admin", "challenges"] }); onClose(); },
    onError: (e) => setErrs({ form: errMsg(e) }),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (f.title.trim().length < 3) er.title = "Give the challenge a title (at least 3 characters).";
    const t = Number(f.target);
    if (!Number.isInteger(t) || t < 1 || t > 100) er.target = "Whole number between 1 and 100.";
    const rc = Number(f.reward_coins || 0);
    if (!Number.isInteger(rc) || rc < 0 || rc > 5000) er.reward_coins = "Whole number between 0 and 5000.";
    if (f.coupon_value && !(Number(f.coupon_value) > 0 && Number(f.coupon_value) <= 1000)) er.coupon_value = "Between ₹1 and ₹1000.";
    if (rc === 0 && !f.coupon_value && !f.reward_badge.trim()) er.reward_coins = "Add at least one reward — coins, a badge or a coupon.";
    setErrs(er);
    if (!Object.keys(er).length) save.mutate();
  };
  const unit = KINDS.find((k) => k.value === f.kind)?.unit ?? "";
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !save.isPending && onClose()}>
      <DialogContent size="lg">
        <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{c ? "Edit challenge" : "New Food Passport challenge"}</DialogTitle>
            <DialogDescription>Customers work towards challenges automatically as they order. Rewards are granted once when the target is reached.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {errs.form && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{errs.form}</p>}
            <div className="grid grid-cols-[4.5rem_1fr] gap-3">
              <Field label="Icon" htmlFor="ch-icon"><Input id="ch-icon" maxLength={4} className="text-center text-xl" value={f.icon} onChange={(e) => set("icon", e.target.value)} /></Field>
              <Field label="Title" htmlFor="ch-title" error={errs.title} required><Input id="ch-title" maxLength={120} value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="Try 3 new cuisines" /></Field>
            </div>
            <Field label="Description" htmlFor="ch-desc"><Textarea id="ch-desc" rows={2} maxLength={300} value={f.description} onChange={(e) => set("description", e.target.value)} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Goal type" htmlFor="ch-kind"><Pick id="ch-kind" value={f.kind} onChange={(v) => set("kind", v as Kind)} options={KINDS.map((k) => ({ value: k.value, label: k.label }))} /></Field>
              <Field label={`Target (${unit})`} htmlFor="ch-target" error={errs.target} required><Input id="ch-target" type="number" min={1} max={100} step={1} value={f.target} onChange={(e) => set("target", e.target.value)} /></Field>
            </div>
            <fieldset className="grid gap-4 rounded-xl border p-3 sm:grid-cols-2">
              <legend className="px-1 text-sm font-semibold">Rewards</legend>
              <Field label="FoodCoins" htmlFor="ch-coins" error={errs.reward_coins}><Input id="ch-coins" type="number" min={0} max={5000} step={1} value={f.reward_coins} onChange={(e) => set("reward_coins", e.target.value)} /></Field>
              <Field label="Badge name" htmlFor="ch-badge" hint="Shown on the customer’s passport"><Input id="ch-badge" maxLength={60} value={f.reward_badge} onChange={(e) => set("reward_badge", e.target.value)} placeholder="Cuisine Explorer" /></Field>
              <Field label="Coupon value (₹ off)" htmlFor="ch-cv" error={errs.coupon_value} hint="Optional one-time coupon"><Input id="ch-cv" type="number" min={0} max={1000} value={f.coupon_value} onChange={(e) => set("coupon_value", e.target.value)} /></Field>
              <Field label="Coupon minimum order (₹)" htmlFor="ch-cm"><Input id="ch-cm" type="number" min={0} max={5000} value={f.coupon_min} onChange={(e) => set("coupon_min", e.target.value)} disabled={!f.coupon_value} /></Field>
            </fieldset>
            <label className="flex items-center justify-between gap-3 text-sm font-medium">Visible to customers <Switch checked={f.is_active} onCheckedChange={(v) => set("is_active", v)} /></label>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
            <Button type="submit" loading={save.isPending}>{c ? "Save challenge" : "Create challenge"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Challenges() {
  const qc = useQueryClient();
  const [edit, setEdit] = React.useState<{ c: Challenge | null } | null>(null);
  const q = useQuery({ queryKey: ["admin", "challenges"], queryFn: () => api.get<{ items: Challenge[] }>("/admin/challenges") });
  const toggle = useMutation({
    mutationFn: (c: Challenge) => api.put(`/admin/challenges/${c.id}`, toBody(c, !c.is_active)),
    onSuccess: (_d, c) => { toast.success(c.is_active ? "Challenge hidden from customers." : "Challenge is live."); qc.invalidateQueries({ queryKey: ["admin", "challenges"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  if (q.isLoading) return <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-40 rounded-2xl" />)}</div>;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <>
      <div className="mb-4 flex justify-end"><Button onClick={() => setEdit({ c: null })}><Plus /> New challenge</Button></div>
      {q.data.items.length === 0 ? (
        <EmptyState emoji="🏆" title="No challenges yet" description="Challenges turn ordering into a game — try three new cuisines, review five dishes." action={{ label: "Create a challenge", onClick: () => setEdit({ c: null }) }} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {q.data.items.map((c) => (
            <article key={c.id} className={cn("flex flex-col rounded-2xl border bg-card p-4", !c.is_active && "opacity-70")}>
              <div className="flex items-start gap-3">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary-soft text-2xl" aria-hidden>{c.icon}</span>
                <div className="min-w-0 flex-1">
                  <h3 className="font-display text-lg font-semibold leading-tight">{c.title}</h3>
                  <p className="text-sm text-muted-foreground">{c.description}</p>
                </div>
                <Switch checked={c.is_active} disabled={toggle.isPending} onCheckedChange={() => toggle.mutate(c)} aria-label={`${c.title} visible`} />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <Badge variant="outline">{KINDS.find((k) => k.value === c.kind)?.label} · {c.target}</Badge>
                {c.reward_coins > 0 && <Badge variant="mango">+{c.reward_coins} coins</Badge>}
                {c.reward_badge && <Badge variant="soft"><Trophy /> {c.reward_badge}</Badge>}
                {c.reward_coupon && <Badge variant="success">{inr(c.reward_coupon.value)} coupon</Badge>}
                {!c.is_active && <Badge variant="secondary">Hidden</Badge>}
              </div>
              <div className="mt-3 border-t pt-3"><Button size="sm" variant="outline" onClick={() => setEdit({ c })}><Edit3 /> Edit</Button></div>
            </article>
          ))}
        </div>
      )}
      <ChallengeDialog open={!!edit} c={edit?.c ?? null} onClose={() => setEdit(null)} />
    </>
  );
}

export default function AdminFoodCoinsPage() {
  return (
    <React.Suspense fallback={<div className="skeleton h-96 rounded-2xl" />}>
      <Inner />
    </React.Suspense>
  );
}

function Inner() {
  const { get, patch } = useUrlParams();
  const tab = get("tab") === "challenges" ? "challenges" : "ledger";
  return (
    <div>
      <PageHeader title="FoodCoins & challenges" description="Monitor the rewards economy and design the Food Passport challenges that keep customers coming back." />
      <Segmented className="mb-5" label="Section" value={tab} onChange={(v) => patch({ tab: v === "ledger" ? "" : v })} options={[{ value: "ledger", label: <><Coins className="h-4 w-4" /> Coin economy</> }, { value: "challenges", label: <><Trophy className="h-4 w-4" /> Challenges</> }]} />
      {tab === "ledger" ? <Ledger /> : <Challenges />}
    </div>
  );
}
