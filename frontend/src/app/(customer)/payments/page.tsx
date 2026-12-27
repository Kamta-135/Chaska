"use client";
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowUpRight, Building2, CreditCard, Plus, ShieldCheck, Smartphone, Star, Trash2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Pick } from "@/components/ui/select";
import { useConfirm } from "@/components/common/confirm";
import { Field, PageHeader, SectionTitle } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { PaymentSheet, type OnlinePaymentInfo, type PaymentResult } from "@/components/customer/payment-sheet";
import { Protected } from "@/components/customer/protected";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Paged, RefundRow } from "@/lib/types";
import { cn, formatDate, humanize, inr } from "@/lib/utils";

interface Pm { id: string; type: "upi" | "card" | "netbanking" | "wallet"; label: string; details: { upi_id?: string; last4?: string; network?: string; bank?: string } | null; is_default: boolean }
interface WalletTx { id: string; amount: number; type: string; note: string; balance_after: number; created_at: string }
type WalletPage = Paged<WalletTx> & { balance: number };

const ICON = { upi: Smartphone, card: CreditCard, netbanking: Building2, wallet: Wallet } as const;
const BANKS = ["State Bank of India", "HDFC Bank", "ICICI Bank", "Axis Bank", "Kotak Mahindra Bank", "Punjab National Bank", "Bank of Baroda", "Yes Bank", "IDFC First Bank", "Other"];
const UPI_RE = /^[\w.\-]{2,}@[\w]{2,}$/;

/* ------------------------------------------------------------------------------------------------ wallet */
function TopUp({ onOnline }: { onOnline: (i: OnlinePaymentInfo) => void }) {
  const [amount, setAmount] = React.useState("500");
  const [err, setErr] = React.useState<string | null>(null);
  const start = useMutation({
    mutationFn: (a: number) => api.post<OnlinePaymentInfo>("/me/wallet/topup", { amount: a }),
    onSuccess: (info) => onOnline(info),
    onError: (e) => setErr(errMsg(e)),
  });
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    if (!Number.isInteger(n) || n < 50 || n > 10000) return setErr("Enter a whole amount between ₹50 and ₹10,000.");
    setErr(null);
    start.mutate(n);
  };
  return (
    <form onSubmit={go} className="grid gap-3" aria-label="Add money to wallet">
      <div className="flex flex-wrap gap-2">
        {[100, 250, 500, 1000, 2000].map((n) => <button key={n} type="button" onClick={() => setAmount(String(n))} aria-pressed={amount === String(n)} className={cn("rounded-full border px-3.5 py-1.5 text-sm font-semibold transition", amount === String(n) ? "border-primary bg-primary text-primary-foreground" : "bg-card/70 hover:bg-accent")}>+ {inr(n)}</button>)}
      </div>
      <div className="flex gap-2">
        <div className="relative max-w-[12rem] flex-1"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-muted-foreground">₹</span><Input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 5))} className="pl-7" aria-label="Amount to add" aria-invalid={!!err} /></div>
        <Button type="submit" loading={start.isPending}><Plus /> Add money</Button>
      </div>
      {err && <p role="alert" className="text-xs font-medium text-destructive">{err}</p>}
    </form>
  );
}

/* ------------------------------------------------------------------------------------------------ add method */
function AddMethodDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [type, setType] = React.useState<"upi" | "card" | "netbanking">("upi");
  const [label, setLabel] = React.useState("");
  const [upi, setUpi] = React.useState("");
  const [last4, setLast4] = React.useState("");
  const [network, setNetwork] = React.useState("visa");
  const [bank, setBank] = React.useState(BANKS[0]);
  const [def, setDef] = React.useState(false);
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => api.post("/me/payment-methods", { type, label: label.trim() || (type === "upi" ? upi : type === "card" ? `${network.toUpperCase()} ••${last4}` : bank), upi_id: type === "upi" ? upi.trim() : undefined, card_last4: type === "card" ? last4 : undefined, card_network: type === "card" ? network : undefined, bank: type === "netbanking" ? bank : undefined, is_default: def }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["payment-methods"] }); toast.success("Payment method saved"); onClose(); },
    onError: (e) => setErrs({ form: errMsg(e) }),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (type === "upi" && !UPI_RE.test(upi.trim())) er.upi = "Enter a valid UPI ID, e.g. name@okhdfcbank.";
    if (type === "card" && !/^\d{4}$/.test(last4)) er.last4 = "Enter exactly the last 4 digits.";
    setErrs(er);
    if (Object.keys(er).length) return;
    save.mutate();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent size="sm">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader><DialogTitle>Add a payment method</DialogTitle><DialogDescription>We only keep a masked reference (like the last 4 digits) so you can recognise it. Full card numbers and CVV are entered only in the secure gateway window at payment time.</DialogDescription></DialogHeader>
          {errs.form && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{errs.form}</p>}
          <Field label="Type" htmlFor="pm-type"><Pick id="pm-type" value={type} onChange={(v) => setType(v as typeof type)} options={[{ value: "upi", label: "UPI ID" }, { value: "card", label: "Credit / debit card" }, { value: "netbanking", label: "Net banking" }]} /></Field>
          {type === "upi" && <Field label="UPI ID" htmlFor="pm-upi" error={errs.upi} required><Input id="pm-upi" value={upi} onChange={(e) => setUpi(e.target.value)} placeholder="name@okbank" autoComplete="off" aria-invalid={!!errs.upi} /></Field>}
          {type === "card" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Network" htmlFor="pm-net"><Pick id="pm-net" value={network} onChange={setNetwork} options={[{ value: "visa", label: "Visa" }, { value: "mastercard", label: "Mastercard" }, { value: "rupay", label: "RuPay" }, { value: "amex", label: "Amex" }]} /></Field>
              <Field label="Last 4 digits" htmlFor="pm-l4" error={errs.last4} required><Input id="pm-l4" inputMode="numeric" maxLength={4} value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, ""))} autoComplete="off" aria-invalid={!!errs.last4} /></Field>
            </div>
          )}
          {type === "netbanking" && <Field label="Bank" htmlFor="pm-bank"><Pick id="pm-bank" value={bank} onChange={setBank} options={BANKS.map((b) => ({ value: b, label: b }))} /></Field>}
          <Field label="Nickname" htmlFor="pm-label" hint="Optional — e.g. “Personal HDFC”."><Input id="pm-label" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} /></Field>
          <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={def} onChange={(e) => setDef(e.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" /> Make this my default</label>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={save.isPending}>Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------------------------------------ page */
function PaymentsInner() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { user, refresh } = useAuth();
  const [page, setPage] = React.useState(1);
  const [adding, setAdding] = React.useState(false);
  const [pay, setPay] = React.useState<OnlinePaymentInfo | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);

  const pms = useQuery({ queryKey: ["payment-methods"], queryFn: () => api.get<{ items: Pm[]; wallet_balance: number }>("/me/payment-methods") });
  const wallet = useQuery({ queryKey: ["wallet", page], queryFn: () => api.get<WalletPage>("/me/wallet", { page, page_size: 8 }), placeholderData: (p) => p });
  const refunds = useQuery({ queryKey: ["refunds"], queryFn: () => api.get<{ items: RefundRow[] }>("/me/refunds") });

  const onPaid = (r: PaymentResult) => {
    setPay(null);
    if (r.ok) { toast.success("Money added to your wallet"); refresh().catch(() => undefined); setPage(1); qc.invalidateQueries({ queryKey: ["wallet"] }); qc.invalidateQueries({ queryKey: ["payment-methods"] }); } else toast.error(r.message || "Payment didn't go through");
  };
  const setDefault = async (m: Pm) => {
    setBusy(m.id);
    try { await api.put(`/me/payment-methods/${m.id}/default`); await qc.invalidateQueries({ queryKey: ["payment-methods"] }); toast.success("Default updated"); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  const remove = async (m: Pm) => {
    const { ok } = await confirm({ title: "Remove this payment method?", description: m.label, confirmLabel: "Remove", destructive: true });
    if (!ok) return;
    setBusy(m.id);
    try { await api.del(`/me/payment-methods/${m.id}`); await qc.invalidateQueries({ queryKey: ["payment-methods"] }); toast.success("Removed"); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  const balance = wallet.data?.balance ?? pms.data?.wallet_balance ?? user?.wallet_balance ?? 0;
  const detail = (m: Pm) => (m.type === "upi" ? m.details?.upi_id : m.type === "card" ? `${(m.details?.network ?? "card").toUpperCase()} •••• ${m.details?.last4 ?? ""}` : m.details?.bank) ?? "";

  return (
    <div>
      <PageHeader title="Payments & wallet" description="Top up your Chaska wallet, keep payment methods handy and see your refunds." />
      <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr] lg:items-start">
        <div className="grid gap-6">
          <section aria-label="Wallet" className="rounded-3xl border bg-[linear-gradient(135deg,hsl(var(--primary)/.12),hsl(var(--mango)/.16))] p-5 sm:p-6">
            <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-primary"><Wallet className="h-4 w-4" /> Chaska wallet</p>
            <p className="mt-1 font-display text-5xl font-semibold tabular-nums">{inr(balance, { always2: balance % 1 !== 0 })}</p>
            <p className="mb-4 text-sm text-muted-foreground">Use it at checkout. Refunds can come back here instantly.</p>
            <TopUp onOnline={setPay} />
            <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5" /> Payments are processed by the gateway. Balance is credited only after the payment is confirmed.</p>
          </section>

          <section aria-labelledby="pm-h">
            <SectionTitle title={<span id="pm-h">Saved methods</span>} action={<Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus /> Add</Button>} />
            {pms.isLoading && <div className="skeleton h-20 rounded-2xl" />}
            {pms.isError && <ErrorState error={pms.error} onRetry={() => pms.refetch()} />}
            {pms.data && pms.data.items.length === 0 && <EmptyState emoji="💳" title="No saved methods" description="Save a UPI ID or card reference for quicker checkout." action={{ label: "Add a method", onClick: () => setAdding(true) }} className="py-8" />}
            <ul className="grid gap-2.5">
              {pms.data?.items.map((m) => {
                const Icon = ICON[m.type] ?? CreditCard;
                return (
                  <li key={m.id} className="flex items-center gap-3 rounded-2xl border bg-card p-3.5">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary"><Icon className="h-5 w-5" /></span>
                    <div className="min-w-0 flex-1"><p className="flex items-center gap-2 truncate text-sm font-bold">{m.label}{m.is_default && <span className="rounded bg-success-soft px-1.5 py-0.5 text-[10px] font-bold uppercase text-success">Default</span>}</p><p className="truncate text-xs text-muted-foreground">{detail(m)}</p></div>
                    {!m.is_default && <Button size="icon-sm" variant="ghost" aria-label={`Make ${m.label} default`} loading={busy === m.id} onClick={() => setDefault(m)}><Star /></Button>}
                    <Button size="icon-sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label={`Remove ${m.label}`} disabled={busy === m.id} onClick={() => remove(m)}><Trash2 /></Button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>

        <div className="grid gap-6">
          <section aria-labelledby="tx-h">
            <SectionTitle title={<span id="tx-h">Wallet activity</span>} />
            {wallet.isLoading && <div className="skeleton h-40 rounded-2xl" />}
            {wallet.isError && <ErrorState error={wallet.error} onRetry={() => wallet.refetch()} />}
            {wallet.data && wallet.data.items.length === 0 && <EmptyState emoji="🧾" title="No wallet activity yet" description="Top-ups, payments and refunds will appear here." className="py-8" />}
            {wallet.data && wallet.data.items.length > 0 && (
              <>
                <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
                  {wallet.data.items.map((t) => (
                    <li key={t.id} className="flex items-center gap-3 p-3.5">
                      <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full", t.amount >= 0 ? "bg-success-soft text-success" : "bg-destructive/10 text-destructive")}>{t.amount >= 0 ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}</span>
                      <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{t.note || humanize(t.type)}</p><p className="text-xs text-muted-foreground">{formatDate(t.created_at, true)} · Balance {inr(t.balance_after, { always2: t.balance_after % 1 !== 0 })}</p></div>
                      <span className={cn("font-bold tabular-nums", t.amount >= 0 ? "text-success" : "text-destructive")}>{t.amount >= 0 ? "+" : "−"}{inr(Math.abs(t.amount), { always2: t.amount % 1 !== 0 })}</span>
                    </li>
                  ))}
                </ul>
                <Pager className="mt-3" page={wallet.data.page} pageSize={wallet.data.page_size} total={wallet.data.total} onPage={setPage} />
              </>
            )}
          </section>

          <section aria-labelledby="rf-h">
            <SectionTitle title={<span id="rf-h">Refunds</span>} description="Refunds go back to your original payment method unless you chose the wallet." />
            {refunds.isLoading && <div className="skeleton h-24 rounded-2xl" />}
            {refunds.data && refunds.data.items.length === 0 && <p className="rounded-2xl border border-dashed p-5 text-center text-sm text-muted-foreground">No refunds. If an order goes wrong, request one from the order page.</p>}
            <ul className="grid gap-2.5">
              {refunds.data?.items.map((r) => (
                <li key={r.id} className="rounded-2xl border bg-card p-3.5">
                  <div className="flex items-center justify-between gap-2"><Link href={`/orders/${r.order_id}`} className="text-sm font-bold hover:text-primary">Order #{r.order_number}</Link><StatusBadge status={r.status} /></div>
                  <p className="mt-0.5 text-sm"><span className="font-semibold tabular-nums">{inr(r.amount, { always2: r.amount % 1 !== 0 })}</span> <span className="text-muted-foreground">→ {r.destination === "source" ? "original payment method" : r.destination === "wallet" ? "Chaska wallet" : humanize(r.destination)}</span></p>
                  <p className="text-xs text-muted-foreground">{r.reason} · {formatDate(r.created_at)}{r.admin_note ? ` · ${r.admin_note}` : ""}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
      {adding && <AddMethodDialog open onClose={() => setAdding(false)} />}
      <PaymentSheet open={!!pay} info={pay} onClose={() => undefined} onResult={onPaid} description="Add money to Chaska wallet" prefill={{ name: user?.full_name, email: user?.email, contact: user?.phone ?? undefined }} />
    </div>
  );
}

export default function PaymentsPage() {
  return (
    <Protected>
      <PaymentsInner />
    </Protected>
  );
}
