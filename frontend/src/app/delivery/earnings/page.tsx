"use client";
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine, Bike, Gift, IndianRupee, Route, Sparkles, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { BarChart } from "@/components/common/charts";
import { Field, PageHeader, SectionTitle, StatCard } from "@/components/common/page-header";
import { Segmented } from "@/components/common/segmented";
import { ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { useDelivery } from "@/components/delivery/context";
import { api, errMsg } from "@/lib/api";
import { formatDate, humanize, inr } from "@/lib/utils";

interface Earnings {
  range: string;
  summary: { deliveries: number; base: number; tips: number; peak_bonus: number; incentives: number; total: number; distance_km: number; avg_per_delivery: number };
  series: { date: string; deliveries: number; earning: number; tips: number; bonus: number; total: number }[];
  wallet_balance: number; min_withdrawal: number;
  payouts: { id: string; amount: number; destination: string; status: string; note: string | null; created_at: string; processed_at: string | null }[];
  recent: { order_number: string; restaurant: string; delivered_at: string; total: number; tip: number; distance_km: number }[];
}

function WithdrawDialog({ open, onClose, balance, min, dest }: { open: boolean; onClose: () => void; balance: number; min: number; dest: string | null }) {
  const qc = useQueryClient();
  const { refetch } = useDelivery();
  const [amt, setAmt] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => { if (open) { setAmt(String(Math.floor(balance))); setErr(null); } }, [open, balance]);
  const m = useMutation({
    mutationFn: () => api.post("/delivery/payouts", { amount: Number(amt) }),
    onSuccess: () => { toast.success("Withdrawal requested — it usually reaches you within 1–2 working days."); qc.invalidateQueries({ queryKey: ["dp"] }); refetch(); onClose(); },
    onError: (e) => setErr(errMsg(e)),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(amt);
    if (!(n > 0)) return setErr("Enter an amount.");
    if (n < min) return setErr(`Minimum withdrawal is ${inr(min)}.`);
    if (n > balance) return setErr("That’s more than your wallet balance.");
    if (!dest) return setErr("Add a UPI ID or bank account in your profile first.");
    setErr(null);
    m.mutate();
  };
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !m.isPending && onClose()}>
      <DialogContent size="sm">
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Withdraw earnings</DialogTitle>
            <DialogDescription>Available: <b>{inr(balance, { always2: true })}</b>. Sent to {dest ?? "— no payout method saved —"}.</DialogDescription>
          </DialogHeader>
          <Field label="Amount (₹)" htmlFor="wd-amt" error={err} hint={`Minimum ${inr(min)}`}>
            <Input id="wd-amt" type="number" inputMode="decimal" min={min} max={balance} step="1" value={amt} onChange={(e) => { setAmt(e.target.value); setErr(null); }} autoFocus />
          </Field>
          <div className="flex gap-2">{[0.25, 0.5, 1].map((f) => <Button key={f} type="button" size="sm" variant="outline" onClick={() => setAmt(String(Math.floor(balance * f)))}>{f === 1 ? "All" : `${f * 100}%`}</Button>)}</div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={m.isPending}>Cancel</Button>
            <Button type="submit" loading={m.isPending}>Request withdrawal</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function EarningsPage() {
  const { me, approved } = useDelivery();
  const [range, setRange] = React.useState<"today" | "week" | "month">("week");
  const [wd, setWd] = React.useState(false);
  const q = useQuery({ queryKey: ["dp", "earnings", range], queryFn: () => api.get<Earnings>("/delivery/earnings", { range }), placeholderData: (p) => p });
  if (q.isLoading) return <div className="skeleton mx-auto h-96 max-w-3xl rounded-2xl" />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const p = me.partner;
  const dest = p.upi_id ? `UPI · ${p.upi_id}` : p.bank_account_masked ? `Bank · ${p.bank_account_masked}` : null;
  const day = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString("en-IN", d.series.length > 8 ? { day: "numeric", month: "short" } : { weekday: "short" });
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Earnings" description="Base pay + tips + peak-hour bonus + daily incentive." />

      <section className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-primary p-5 text-primary-foreground shadow-soft">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide opacity-90"><Wallet className="h-4 w-4" /> Wallet balance</p>
          <p className="font-display text-4xl font-semibold tabular-nums">{inr(d.wallet_balance, { always2: true })}</p>
          <p className="text-xs opacity-90">Minimum withdrawal {inr(d.min_withdrawal)}</p>
        </div>
        <Button variant="secondary" size="lg" disabled={!approved || d.wallet_balance < d.min_withdrawal} onClick={() => setWd(true)}><ArrowDownToLine /> Withdraw</Button>
      </section>
      {!dest && approved && <p className="mb-4 rounded-xl bg-warning-soft p-3 text-sm font-medium text-warning">Add a UPI ID or bank account in your <Link href="/delivery/profile" className="underline">profile</Link> to withdraw.</p>}

      <Segmented className="mb-4" label="Period" value={range} onChange={setRange} options={[{ value: "today", label: "Today" }, { value: "week", label: "This week" }, { value: "month", label: "This month" }]} />
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard label="Total earned" value={inr(Math.round(d.summary.total))} icon={<IndianRupee />} tone="success" />
        <StatCard label="Deliveries" value={d.summary.deliveries} icon={<Bike />} hint={`${inr(Math.round(d.summary.avg_per_delivery))} avg`} />
        <StatCard label="Distance" value={`${Math.round(d.summary.distance_km)} km`} icon={<Route />} />
        <StatCard label="Base pay" value={inr(Math.round(d.summary.base))} icon={<Wallet />} />
        <StatCard label="Tips" value={inr(Math.round(d.summary.tips))} icon={<Gift />} />
        <StatCard label="Bonus & incentives" value={inr(Math.round(d.summary.peak_bonus + d.summary.incentives))} icon={<Sparkles />} tone="warning" />
      </div>

      <section className="mb-5 rounded-2xl border bg-card p-4">
        <SectionTitle title="Daily earnings" />
        <BarChart data={d.series.map((s) => ({ label: day(s.date), value: s.total }))} height={200} format={(n) => inr(Math.round(n))} />
      </section>

      <section className="mb-5">
        <SectionTitle title="Recent deliveries" />
        {d.recent.length === 0 ? <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No deliveries in this period yet.</p> : (
          <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
            {d.recent.map((r) => (
              <li key={r.order_number} className="flex items-center justify-between gap-3 p-3 text-sm">
                <div className="min-w-0"><p className="truncate font-semibold">{r.restaurant}</p><p className="text-xs text-muted-foreground">#{r.order_number} · {formatDate(r.delivered_at, true)} · {r.distance_km} km</p></div>
                <div className="text-right"><p className="font-bold tabular-nums text-success">{inr(r.total, { always2: true })}</p>{r.tip > 0 && <p className="text-xs text-muted-foreground">incl. {inr(r.tip)} tip</p>}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <SectionTitle title="Withdrawals" />
        {d.payouts.length === 0 ? <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">You haven’t requested a withdrawal yet.</p> : (
          <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
            {d.payouts.map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                <div className="min-w-0"><p className="font-semibold tabular-nums">{inr(x.amount, { always2: true })}</p><p className="truncate text-xs text-muted-foreground">{x.destination} · {formatDate(x.created_at, true)}{x.note ? ` · ${x.note}` : ""}</p></div>
                <StatusBadge status={x.status === "requested" ? "pending" : x.status} label={humanize(x.status)} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <WithdrawDialog open={wd} onClose={() => setWd(false)} balance={d.wallet_balance} min={d.min_withdrawal} dest={dest} />
    </div>
  );
}
