"use client";
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, Check, CircleDot, LifeBuoy, RotateCcw, ShieldAlert, Undo2, UserRoundCog } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Pick } from "@/components/ui/select";
import { Field } from "@/components/common/page-header";
import { ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { VegMark } from "@/components/common/marks";
import { KV, MoneyRow } from "@/components/admin/kit";
import { api, errMsg } from "@/lib/api";
import type { Order } from "@/lib/types";
import { cn, formatDate, humanize, inr, timeAgo } from "@/lib/utils";

export interface AdminOrder extends Order {
  customer?: { id: string; email: string; name: string };
  history?: { status: string; note: string | null; actor_role: string; at: string }[];
  payments?: { id: string; purpose: string; provider: string; method: string; amount: number; status: string; provider_order_id: string | null; provider_payment_id: string | null; failure_reason: string | null; created_at: string }[];
  tickets?: { id: string; ticket_no: string; subject: string; status: string; priority: string }[];
}

/** Legal next states for an admin override (mirrors the backend state machine). */
const NEXT: Record<string, { value: string; label: string }[]> = {
  placed: [{ value: "accepted", label: "Accepted by restaurant" }, { value: "cancelled", label: "Cancel order" }],
  accepted: [{ value: "preparing", label: "Preparing" }, { value: "cancelled", label: "Cancel order" }],
  preparing: [{ value: "ready", label: "Ready for pickup" }, { value: "cancelled", label: "Cancel order" }],
  ready: [{ value: "picked_up", label: "Picked up" }, { value: "cancelled", label: "Cancel order" }],
  picked_up: [{ value: "near_you", label: "Near customer" }, { value: "delivered", label: "Delivered" }, { value: "cancelled", label: "Cancel order" }],
  near_you: [{ value: "delivered", label: "Delivered" }, { value: "cancelled", label: "Cancel order" }],
};

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["admin"] });
  };
}

function StatusDialog({ order, onClose }: { order: AdminOrder; onClose: () => void }) {
  const opts = NEXT[order.status] ?? [];
  const inv = useInvalidate();
  const [status, setStatus] = React.useState(opts[0]?.value ?? "");
  const [note, setNote] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => api.post(`/admin/orders/${order.id}/status`, { status, note: note.trim() }),
    onSuccess: () => { toast.success(status === "cancelled" ? "Order cancelled. The customer has been notified." : "Order updated."); inv(); onClose(); },
    onError: (e) => setErr(errMsg(e)),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (note.trim().length < 3) return setErr("Add a short note explaining the change — it goes in the audit log.");
    setErr(null);
    m.mutate();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && !m.isPending && onClose()}>
      <DialogContent size="sm">
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Override order status</DialogTitle>
            <DialogDescription>#{order.order_number} is currently <b>{order.status_label}</b>. Every override is written to the audit log and the customer is notified.</DialogDescription>
          </DialogHeader>
          <Field label="Move to" htmlFor="os-status"><Pick id="os-status" value={status} onChange={setStatus} options={opts} /></Field>
          <Field label="Note" htmlFor="os-note" error={err} required hint="Visible to admins only.">
            <Textarea id="os-note" rows={3} maxLength={300} value={note} onChange={(e) => { setNote(e.target.value); setErr(null); }} placeholder="e.g. Restaurant phoned to say the order is ready." autoFocus />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={m.isPending}>Cancel</Button>
            <Button type="submit" variant={status === "cancelled" ? "destructive" : "default"} loading={m.isPending}>{status === "cancelled" ? "Cancel order" : "Update status"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AssignDialog({ order, onClose }: { order: AdminOrder; onClose: () => void }) {
  const inv = useInvalidate();
  const partners = useQuery({ queryKey: ["admin", "partners", "assignable"], queryFn: () => api.get<{ items: { id: string; name: string; is_online: boolean; vehicle_type: string; rating: number; total_deliveries: number }[] }>("/admin/partners", { status: "approved", page_size: 50 }) });
  const [pid, setPid] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  const list = [...(partners.data?.items ?? [])].sort((a, b) => Number(b.is_online) - Number(a.is_online) || b.rating - a.rating);
  const m = useMutation({
    mutationFn: () => api.post(`/admin/orders/${order.id}/assign`, { partner_id: pid }),
    onSuccess: () => { toast.success("Delivery request sent to the partner."); inv(); onClose(); },
    onError: (e) => setErr(errMsg(e)),
  });
  return (
    <Dialog open onOpenChange={(v) => !v && !m.isPending && onClose()}>
      <DialogContent size="sm">
        <form onSubmit={(e) => { e.preventDefault(); if (!pid) return setErr("Choose a delivery partner."); setErr(null); m.mutate(); }} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Assign a delivery partner</DialogTitle>
            <DialogDescription>Sends a 5-minute request for #{order.order_number} to the partner you pick. Any pending offers to others are withdrawn.</DialogDescription>
          </DialogHeader>
          {partners.isError ? <ErrorState error={partners.error} onRetry={() => partners.refetch()} /> : (
            <Field label="Partner" htmlFor="as-partner" error={err}>
              <Pick id="as-partner" value={pid} onChange={(v) => { setPid(v); setErr(null); }} placeholder={partners.isLoading ? "Loading…" : "Select a partner"} options={list.map((p) => ({ value: p.id, label: `${p.is_online ? "🟢" : "⚪"} ${p.name} · ${humanize(p.vehicle_type)} · ★ ${p.rating.toFixed(1)}` }))} />
            </Field>
          )}
          <p className="text-xs text-muted-foreground">🟢 online now · ⚪ offline (they’ll only see the request when they go online).</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={m.isPending}>Cancel</Button>
            <Button type="submit" loading={m.isPending}><Bike /> Send request</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RefundDialog({ order, refundable, onClose }: { order: AdminOrder; refundable: number; onClose: () => void }) {
  const inv = useInvalidate();
  const [amount, setAmount] = React.useState(String(refundable));
  const [reason, setReason] = React.useState("");
  const [dest, setDest] = React.useState<"source" | "wallet">("wallet");
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: () => api.post(`/admin/orders/${order.id}/refund`, { amount: Number(amount), reason: reason.trim(), destination: dest }),
    onSuccess: () => { toast.success(dest === "wallet" ? "Refund credited to the customer’s Chaska wallet." : "Refund sent to the original payment method."); inv(); onClose(); },
    onError: (e) => setErrs({ form: errMsg(e) }),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    const n = Number(amount);
    if (!(n > 0)) er.amount = "Enter an amount greater than zero.";
    else if (n > refundable + 0.001) er.amount = `You can refund at most ${inr(refundable, { always2: true })}.`;
    if (reason.trim().length < 3) er.reason = "Add a reason for the record.";
    setErrs(er);
    if (Object.keys(er).length === 0) m.mutate();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && !m.isPending && onClose()}>
      <DialogContent size="sm">
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Issue a refund</DialogTitle>
            <DialogDescription>Order #{order.order_number} · paid {inr(order.total, { always2: true })} by {humanize(order.payment_method)}. Refundable now: <b>{inr(refundable, { always2: true })}</b>.</DialogDescription>
          </DialogHeader>
          {errs.form && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{errs.form}</p>}
          <Field label="Amount (₹)" htmlFor="rf-amt" error={errs.amount} required>
            <Input id="rf-amt" type="number" inputMode="decimal" min={1} max={refundable} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
          </Field>
          <Field label="Refund to" htmlFor="rf-dest" hint={dest === "wallet" ? "Instant. Customer can use it on their next order." : "Returned through the payment gateway — can take 3–5 working days."}>
            <Pick id="rf-dest" value={dest} onChange={(v) => setDest(v as "source" | "wallet")} options={[{ value: "wallet", label: "Chaska wallet (instant)" }, { value: "source", label: "Original payment method" }]} />
          </Field>
          <Field label="Reason" htmlFor="rf-reason" error={errs.reason} required>
            <Textarea id="rf-reason" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Missing item confirmed by the restaurant." />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={m.isPending}>Cancel</Button>
            <Button type="submit" loading={m.isPending}><Undo2 /> Issue refund</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Full order view for admins with the three support actions: override status, assign partner, refund. */
export function OrderDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ["admin", "orders", "detail", id], queryFn: () => api.get<{ order: AdminOrder }>(`/admin/orders/${id}`), enabled: !!id, refetchInterval: 20_000 });
  const [dlg, setDlg] = React.useState<"status" | "assign" | "refund" | null>(null);
  React.useEffect(() => { if (!id) setDlg(null); }, [id]);
  if (!id) return null;
  const o = q.data?.order;
  const p = o?.pricing;
  const reserved = (o?.refunds ?? []).filter((r) => ["completed", "processing", "approved", "requested"].includes(r.status)).reduce((s, r) => s + r.amount, 0);
  const refundable = o ? Math.max(0, Math.round((o.total - reserved) * 100) / 100) : 0;
  const canRefund = !!o && ["paid", "partially_refunded"].includes(o.payment_status) && refundable > 0;
  const canAssign = !!o && ["accepted", "preparing", "ready"].includes(o.status) && !o.partner;
  const canOverride = !!o && !!NEXT[o.status];

  return (
    <>
      <Dialog open onOpenChange={(v) => !v && onClose()}>
        <DialogContent side="right" className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2 font-mono">#{o?.order_number ?? "…"} {o && <StatusBadge status={o.status} label={o.status_label} />}</DialogTitle>
            <DialogDescription>{o ? `${o.restaurant.emoji} ${o.restaurant.name} · placed ${formatDate(o.placed_at || o.created_at, true)}` : "Loading order…"}</DialogDescription>
          </DialogHeader>
          {q.isLoading && <div className="skeleton h-64 rounded-xl" />}
          {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {o && p && (
            <>
              <div className="flex flex-wrap gap-2">
                {canOverride && <Button size="sm" variant="outline" onClick={() => setDlg("status")}><UserRoundCog /> Change status</Button>}
                {canAssign && <Button size="sm" variant="outline" onClick={() => setDlg("assign")}><Bike /> Assign partner</Button>}
                {canRefund && <Button size="sm" variant="outline" onClick={() => setDlg("refund")}><RotateCcw /> Refund</Button>}
                {!canOverride && !canAssign && !canRefund && <p className="text-sm text-muted-foreground">No admin actions are available for this order.</p>}
              </div>
              <DialogBody className="space-y-5">
                {o.status === "placed" && o.placed_at && Date.now() - new Date(o.placed_at).getTime() > 10 * 60_000 && (
                  <p className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm font-medium text-warning"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /> Waiting {Math.round((Date.now() - new Date(o.placed_at).getTime()) / 60_000)} min for the restaurant to respond. Call them, or cancel and refund.</p>
                )}
                {o.cancel_reason && <p className="rounded-xl bg-destructive/5 p-3 text-sm"><b>Cancelled{o.cancelled_by ? ` by ${o.cancelled_by}` : ""}:</b> {o.cancel_reason}</p>}

                <section>
                  <h3 className="mb-2 text-sm font-bold">Items</h3>
                  <ul className="divide-y rounded-xl border">
                    {o.items.map((i) => (
                      <li key={i.id} className="flex items-start justify-between gap-3 p-3 text-sm">
                        <div className="flex min-w-0 gap-2">
                          <VegMark isVeg={i.is_veg} className="mt-1" />
                          <div className="min-w-0">
                            <p><b>{i.quantity}×</b> {i.name}</p>
                            {(i.variant || i.addons.length > 0) && <p className="text-xs text-muted-foreground">{[i.variant, ...i.addons.map((a) => `+ ${a.name}`)].filter(Boolean).join(" · ")}</p>}
                            {i.instructions && <p className="text-xs italic text-primary">“{i.instructions}”</p>}
                          </div>
                        </div>
                        <span className="tabular-nums">{inr(i.line_total, { always2: i.line_total % 1 !== 0 })}</span>
                      </li>
                    ))}
                  </ul>
                </section>

                <section>
                  <h3 className="mb-1 text-sm font-bold">Bill</h3>
                  <div className="rounded-xl border p-3">
                    <MoneyRow label="Item total" value={inr(p.subtotal, { always2: true })} />
                    {p.offer_discount > 0 && <MoneyRow label={`Offer${p.offer_title ? ` · ${p.offer_title}` : ""}`} value={`− ${inr(p.offer_discount, { always2: true })}`} negative />}
                    {p.coupon_discount > 0 && <MoneyRow label={`Coupon ${p.coupon_code ?? ""}`} value={`− ${inr(p.coupon_discount, { always2: true })}`} negative />}
                    {p.foodcoins_discount > 0 && <MoneyRow label={`FoodCoins (${p.foodcoins_used})`} value={`− ${inr(p.foodcoins_discount, { always2: true })}`} negative />}
                    <MoneyRow label="Delivery" value={p.delivery_fee ? inr(p.delivery_fee, { always2: true }) : "Free"} />
                    <MoneyRow label="Packaging" value={inr(p.packaging_fee, { always2: true })} />
                    <MoneyRow label="Platform fee" value={inr(p.platform_fee, { always2: true })} />
                    <MoneyRow label="Taxes" value={inr(p.taxes, { always2: true })} />
                    {p.tip > 0 && <MoneyRow label="Tip" value={inr(p.tip, { always2: true })} />}
                    <MoneyRow label="Total" value={inr(p.total, { always2: true })} strong />
                  </div>
                  {o.payout && (
                    <div className="mt-2 rounded-xl bg-muted/60 p-3">
                      <MoneyRow label="Platform commission" value={inr(o.payout.commission, { always2: true })} muted />
                      <MoneyRow label="Restaurant net payout" value={inr(o.payout.net, { always2: true })} muted />
                    </div>
                  )}
                </section>

                <section className="grid gap-4 sm:grid-cols-2">
                  <dl className="grid gap-3 rounded-xl border p-3">
                    <KV label="Customer">{o.customer ? <Link href={`/admin/users?q=${encodeURIComponent(o.customer.email)}`} className="text-primary hover:underline">{o.customer.name}</Link> : "—"}<span className="block text-xs font-normal text-muted-foreground">{o.customer?.email}{o.contact?.phone ? ` · ${o.contact.phone}` : ""}</span></KV>
                    <KV label="Deliver to">{o.address ? [o.address.line1, o.address.landmark, o.address.area, o.address.city].filter(Boolean).join(", ") : "—"}{o.distance_km ? <span className="block text-xs font-normal text-muted-foreground">{o.distance_km} km from the restaurant</span> : null}</KV>
                    {o.delivery_instructions && <KV label="Delivery note">{o.delivery_instructions}</KV>}
                  </dl>
                  <dl className="grid gap-3 rounded-xl border p-3">
                    <KV label="Delivery partner">{o.partner ? <>{o.partner.name}<span className="block text-xs font-normal text-muted-foreground">{humanize(o.partner.vehicle_type)} · {o.partner.vehicle_number} · ★ {o.partner.rating.toFixed(1)}</span></> : <span className="text-muted-foreground">Not assigned yet</span>}</KV>
                    <KV label="Restaurant"><Link href={`/admin/restaurants?open=${o.restaurant.id}`} className="text-primary hover:underline">{o.restaurant.name}</Link><span className="block text-xs font-normal text-muted-foreground">{o.restaurant.phone}</span></KV>
                    <KV label="Payment">{humanize(o.payment_method)} · {humanize(o.payment_status)}</KV>
                  </dl>
                </section>

                {o.timeline && (
                  <section>
                    <h3 className="mb-2 text-sm font-bold">Progress</h3>
                    <ol className="space-y-2">
                      {o.timeline.map((s) => (
                        <li key={s.key} className={cn("flex items-center gap-2.5 text-sm", !s.done && "text-muted-foreground/60")}>
                          {s.done ? <Check className="h-4 w-4 text-success" /> : <CircleDot className={cn("h-4 w-4", s.current && "text-primary")} />}
                          <span className={cn(s.current && "font-bold")}>{s.label}</span>
                          {s.at && <span className="ml-auto text-xs text-muted-foreground">{formatDate(s.at, true)}</span>}
                        </li>
                      ))}
                    </ol>
                  </section>
                )}

                {!!o.history?.length && (
                  <section>
                    <h3 className="mb-2 text-sm font-bold">Audit trail</h3>
                    <ul className="divide-y rounded-xl border text-sm">
                      {o.history.map((h, i) => (
                        <li key={i} className="flex items-start justify-between gap-3 p-2.5">
                          <div className="min-w-0"><p className="font-semibold">{humanize(h.status)} <span className="text-xs font-normal text-muted-foreground">by {h.actor_role}</span></p>{h.note && <p className="text-xs text-muted-foreground">{h.note}</p>}</div>
                          <span className="shrink-0 text-xs text-muted-foreground">{formatDate(h.at, true)}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {!!o.eta_log?.length && (
                  <section>
                    <h3 className="mb-2 text-sm font-bold">ETA changes</h3>
                    <ul className="divide-y rounded-xl border text-sm">{o.eta_log.map((e, i) => <li key={i} className="p-2.5"><b>{e.minutes} min</b> — {e.reason} <span className="text-xs text-muted-foreground">· {timeAgo(e.at)}</span></li>)}</ul>
                  </section>
                )}

                <section>
                  <h3 className="mb-2 text-sm font-bold">Payments &amp; refunds</h3>
                  {o.payments?.length ? (
                    <ul className="divide-y rounded-xl border text-sm">
                      {o.payments.map((x) => (
                        <li key={x.id} className="flex items-center justify-between gap-3 p-2.5">
                          <div className="min-w-0"><p className="font-semibold">{inr(x.amount, { always2: true })} · {humanize(x.method)} <span className="text-xs font-normal text-muted-foreground">via {x.provider}</span></p><p className="truncate text-xs text-muted-foreground">{x.provider_payment_id ?? x.provider_order_id ?? "—"}{x.failure_reason ? ` · ${x.failure_reason}` : ""}</p></div>
                          <StatusBadge status={x.status} />
                        </li>
                      ))}
                    </ul>
                  ) : <p className="text-sm text-muted-foreground">No payment attempts recorded.</p>}
                  {!!o.refunds?.length && (
                    <ul className="mt-2 divide-y rounded-xl border text-sm">
                      {o.refunds.map((r) => (
                        <li key={r.id} className="flex items-center justify-between gap-3 p-2.5">
                          <div className="min-w-0"><p className="font-semibold">Refund {inr(r.amount, { always2: true })} → {r.destination === "wallet" ? "wallet" : "original method"}</p><p className="truncate text-xs text-muted-foreground">{r.reason}{r.admin_note ? ` · ${r.admin_note}` : ""}</p></div>
                          <StatusBadge status={r.status} />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {!!o.tickets?.length && (
                  <section>
                    <h3 className="mb-2 text-sm font-bold">Support tickets on this order</h3>
                    <ul className="divide-y rounded-xl border text-sm">
                      {o.tickets.map((t) => (
                        <li key={t.id} className="flex items-center justify-between gap-3 p-2.5">
                          <Link href={`/admin/support?ticket=${t.id}`} className="flex min-w-0 items-center gap-2 font-semibold text-primary hover:underline"><LifeBuoy className="h-4 w-4 shrink-0" /> <span className="truncate">{t.ticket_no} · {t.subject}</span></Link>
                          <StatusBadge status={t.status} />
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </DialogBody>
            </>
          )}
        </DialogContent>
      </Dialog>
      {o && dlg === "status" && <StatusDialog order={o} onClose={() => setDlg(null)} />}
      {o && dlg === "assign" && <AssignDialog order={o} onClose={() => setDlg(null)} />}
      {o && dlg === "refund" && <RefundDialog order={o} refundable={refundable} onClose={() => setDlg(null)} />}
    </>
  );
}
