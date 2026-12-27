"use client";
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bell, BellOff, Check, ChefHat, Clock, CookingPot, Eye, PackageCheck, RefreshCw, Search, Timer, Truck, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useConfirm } from "@/components/common/confirm";
import { PageHeader } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { VegMark } from "@/components/common/marks";
import { useRestaurant } from "@/components/restaurant/context";
import { api, errMsg } from "@/lib/api";
import { useDebounced, useNow } from "@/lib/hooks";
import { useRealtime } from "@/lib/realtime";
import { chime, setSoundEnabled, soundEnabled } from "@/lib/sound";
import type { Order, Paged } from "@/lib/types";
import { cn, formatDate, formatTime, humanize, inr } from "@/lib/utils";

type Board = Paged<Order> & { counts: { new: number; preparing: number; ready: number; on_the_way: number } };
type Action = "accept" | "preparing" | "ready" | "reject" | "cancel" | "delay";

const PAY_LABEL: Record<string, string> = { cod: "Cash on delivery", upi: "UPI", card: "Card", netbanking: "Netbanking", wallet: "Wallet" };
const payLabel = (o: Order) => PAY_LABEL[o.payment_method] || humanize(o.payment_method);

/** Shared mutation hook for every order action so the board, counters and history stay in sync. */
function useOrderActions() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [busy, setBusy] = React.useState<string | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["rp-orders"] });
    qc.invalidateQueries({ queryKey: ["rp-me"] });
  };
  const run = async (o: Order, action: Action, extra?: { prep_time_min?: number; minutes?: number; reason?: string }) => {
    let reason = extra?.reason;
    if (action === "reject" || action === "cancel") {
      const r = await confirm({
        title: action === "reject" ? `Reject order #${o.order_number}?` : `Cancel order #${o.order_number}?`,
        description: o.payment_status === "paid" ? "The customer has already paid — a full refund is issued automatically." : "The customer is told straight away.",
        confirmLabel: action === "reject" ? "Reject order" : "Cancel order",
        cancelLabel: "Keep order",
        destructive: true,
        reason: { label: "Reason (shown to the customer)", placeholder: action === "reject" ? "e.g. Item just ran out of stock" : "e.g. Gas cylinder problem in the kitchen", required: true, minLength: 3 },
      });
      if (!r.ok) return false;
      reason = r.reason;
    }
    setBusy(o.id + action);
    try {
      const base = `/restaurant-portal/orders/${o.id}`;
      if (action === "accept") await api.post(`${base}/accept`, extra?.prep_time_min ? { prep_time_min: extra.prep_time_min } : {});
      else if (action === "reject") await api.post(`${base}/reject`, { reason });
      else if (action === "delay") await api.post(`${base}/delay`, { minutes: extra?.minutes, reason });
      else await api.post(`${base}/status`, { status: action === "cancel" ? "cancelled" : action, reason });
      toast.success({ accept: "Order accepted — start cooking!", preparing: "Marked as preparing.", ready: "Marked ready — partner alerted.", reject: "Order rejected.", cancel: "Order cancelled.", delay: "Customer told about the delay." }[action]);
      refresh();
      return true;
    } catch (e) {
      toast.error(errMsg(e));
      refresh();
      return false;
    } finally {
      setBusy(null);
    }
  };
  return { run, busy };
}

/** Minutes since the order was placed, as "3m" / "1h 05m". */
function useAge(o: Order) {
  const now = useNow(15_000);
  const from = o.placed_at || o.created_at;
  const mins = Math.max(0, Math.floor((now - new Date(from).getTime()) / 60000));
  return { mins, label: mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m` };
}

function OrderCard({ o, canManage, onOpen, onDelay, onAccept, run, busy }: { o: Order; canManage: boolean; onOpen: () => void; onDelay: () => void; onAccept: () => void; run: ReturnType<typeof useOrderActions>["run"]; busy: string | null }) {
  const age = useAge(o);
  const late = o.status === "placed" && age.mins >= 3;
  const b = (a: Action) => busy === o.id + a;
  const any = busy?.startsWith(o.id);
  return (
    <article className={cn("rounded-xl border bg-card p-3 shadow-soft transition", late && "border-warning/60 ring-1 ring-warning/30")}>
      <button type="button" onClick={onOpen} className="flex w-full items-start justify-between gap-2 text-left" aria-label={`Open order ${o.order_number}`}>
        <div className="min-w-0">
          <p className="font-mono text-sm font-bold">#{o.order_number}</p>
          <p className="text-xs text-muted-foreground">{o.contact?.name || "Customer"} · {o.item_count} item{o.item_count === 1 ? "" : "s"}</p>
        </div>
        <div className="text-right">
          <p className="font-bold tabular-nums">{inr(o.total, { always2: o.total % 1 !== 0 })}</p>
          <p className={cn("inline-flex items-center gap-1 text-xs font-semibold", late ? "text-warning" : "text-muted-foreground")}><Clock className="h-3 w-3" /> {age.label} ago</p>
        </div>
      </button>
      <ul className="mt-2 space-y-1 border-t pt-2 text-sm">
        {o.items.map((i) => (
          <li key={i.id} className="flex gap-2">
            <VegMark isVeg={i.is_veg} className="mt-1" />
            <span className="min-w-0">
              <span className="font-semibold">{i.quantity}×</span> {i.name}
              {(i.variant || i.addons.length > 0 || i.spice_level !== null) && (
                <span className="block text-xs text-muted-foreground">{[i.variant, ...i.addons.map((a) => `+ ${a.name}`), i.spice_level !== null && i.spice_level !== undefined ? `Spice ${i.spice_level}/5` : null].filter(Boolean).join(" · ")}</span>
              )}
              {i.instructions && <span className="block text-xs italic text-primary">“{i.instructions}”</span>}
            </span>
          </li>
        ))}
      </ul>
      {o.kitchen_instructions && (
        <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-mango-soft px-2 py-1.5 text-xs font-semibold text-warning"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {o.kitchen_instructions}</p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
        <Badge variant={o.payment_method === "cod" ? "mango" : "success"}>{payLabel(o)}</Badge>
        {o.group_order_id && <Badge variant="info">Group order</Badge>}
        {o.status === "placed" && <Badge variant="outline">Prep {o.prep_time_min ?? "—"} min</Badge>}
        {o.eta_reason && <Badge variant="warning">{o.eta_reason}</Badge>}
        {o.partner && (o.status === "accepted" || o.status === "preparing" || o.status === "ready") && <Badge variant="soft">Rider: {o.partner.name.split(" ")[0]}</Badge>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {o.status === "placed" && (
          <>
            <Button size="sm" className="flex-1" loading={b("accept")} disabled={!!any} onClick={() => run(o, "accept")}><Check /> Accept</Button>
            <Button size="icon-sm" variant="outline" disabled={!!any} onClick={onAccept} aria-label="Accept with a different prep time" title="Accept with a different prep time"><Timer /></Button>
            <Button size="sm" variant="outline" disabled={!!any} loading={b("reject")} onClick={() => run(o, "reject")}><X /> Reject</Button>
          </>
        )}
        {o.status === "accepted" && (
          <Button size="sm" className="flex-1" loading={b("preparing")} disabled={!!any} onClick={() => run(o, "preparing")}><CookingPot /> Start preparing</Button>
        )}
        {o.status === "preparing" && (
          <Button size="sm" variant="success" className="flex-1" loading={b("ready")} disabled={!!any} onClick={() => run(o, "ready")}><PackageCheck /> Mark ready</Button>
        )}
        {(o.status === "accepted" || o.status === "preparing" || o.status === "ready") && (
          <Button size="sm" variant="outline" disabled={!!any} onClick={onDelay}><Timer /> Delay</Button>
        )}
        {canManage && (o.status === "accepted" || o.status === "preparing") && (
          <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" loading={b("cancel")} disabled={!!any} onClick={() => run(o, "cancel")}>Cancel</Button>
        )}
        {(o.status === "ready" || o.status === "picked_up" || o.status === "near_you") && (
          <p className="flex flex-1 items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <Truck className="h-4 w-4" /> {o.status === "ready" ? (o.partner ? `${o.partner.name} is picking this up` : "Waiting for a delivery partner…") : `${o.status_label}${o.partner ? ` · ${o.partner.name}` : ""}`}
          </p>
        )}
      </div>
    </article>
  );
}

function Column({ title, icon, count, tone, children, empty }: { title: string; icon: React.ReactNode; count: number; tone: string; children: React.ReactNode; empty: string }) {
  return (
    <section aria-label={title} className="flex min-h-[12rem] flex-col rounded-2xl bg-muted/50 p-2.5">
      <header className="mb-2.5 flex items-center justify-between px-1">
        <h2 className="flex items-center gap-2 font-display text-base font-semibold"><span className={cn("flex h-7 w-7 items-center justify-center rounded-lg [&_svg]:h-4 [&_svg]:w-4", tone)}>{icon}</span>{title}</h2>
        <span className="rounded-full bg-card px-2 py-0.5 text-xs font-bold tabular-nums shadow-soft">{count}</span>
      </header>
      <div className="flex flex-1 flex-col gap-2.5">{count === 0 ? <p className="m-auto px-4 py-6 text-center text-xs text-muted-foreground">{empty}</p> : children}</div>
    </section>
  );
}

function AcceptDialog({ order, onClose, run }: { order: Order | null; onClose: () => void; run: ReturnType<typeof useOrderActions>["run"] }) {
  const [mins, setMins] = React.useState(20);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { if (order) setMins(order.prep_time_min || 20); }, [order]);
  if (!order) return null;
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Accept #{order.order_number}</DialogTitle>
          <DialogDescription>Tell us how long the kitchen needs. If it’s longer than the estimate, the customer sees an updated ETA.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Preparation time">
          {[10, 15, 20, 25, 30, 40, 50].map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mins === m} onClick={() => setMins(m)} className={cn("rounded-full border px-3.5 py-1.5 text-sm font-semibold transition", mins === m ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent")}>{m} min</button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Estimated by the platform: {order.prep_time_min ?? "—"} min.</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Back</Button>
          <Button loading={busy} onClick={async () => { setBusy(true); const ok = await run(order, "accept", { prep_time_min: mins }); setBusy(false); if (ok) onClose(); }}><Check /> Accept · {mins} min</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DelayDialog({ order, onClose, run }: { order: Order | null; onClose: () => void; run: ReturnType<typeof useOrderActions>["run"] }) {
  const reasons = useQuery({ queryKey: ["rp-delay-reasons"], queryFn: () => api.get<{ reasons: string[] }>("/restaurant-portal/delay-reasons"), staleTime: Infinity, enabled: !!order });
  const [mins, setMins] = React.useState(10);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { if (order) { setMins(10); setReason(""); } }, [order]);
  React.useEffect(() => { if (order && !reason && reasons.data?.reasons[0]) setReason(reasons.data.reasons[0]); }, [order, reason, reasons.data]);
  if (!order) return null;
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Report a delay · #{order.order_number}</DialogTitle>
          <DialogDescription>The customer’s ETA moves later and they see the reason you pick. Being upfront keeps ratings healthy.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div>
            <p className="mb-2 text-sm font-semibold">How much longer?</p>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Extra minutes">
              {[5, 10, 15, 20, 30, 45].map((m) => (
                <button key={m} type="button" role="radio" aria-checked={mins === m} onClick={() => setMins(m)} className={cn("rounded-full border px-3.5 py-1.5 text-sm font-semibold transition", mins === m ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent")}>+{m} min</button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold">Reason</p>
            <div className="grid gap-1.5" role="radiogroup" aria-label="Delay reason">
              {(reasons.data?.reasons ?? []).map((r) => (
                <label key={r} className={cn("flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition", reason === r ? "border-primary bg-primary-soft font-semibold" : "hover:bg-accent")}>
                  <input type="radio" name="delay-reason" className="accent-[hsl(var(--primary))]" checked={reason === r} onChange={() => setReason(r)} /> {r}
                </label>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Back</Button>
          <Button loading={busy} disabled={!reason} onClick={async () => { setBusy(true); const ok = await run(order, "delay", { minutes: mins, reason }); setBusy(false); if (ok) onClose(); }}><Timer /> Add {mins} min</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({ k, v, strong }: { k: React.ReactNode; v: React.ReactNode; strong?: boolean }) {
  return <div className={cn("flex items-center justify-between gap-3 py-1 text-sm", strong && "border-t pt-2 font-bold")}><span className={strong ? "" : "text-muted-foreground"}>{k}</span><span className="tabular-nums">{v}</span></div>;
}

function OrderDrawer({ order, onClose, canManage, run, busy, onDelay, onAccept }: { order: Order | null; onClose: () => void; canManage: boolean; run: ReturnType<typeof useOrderActions>["run"]; busy: string | null; onDelay: () => void; onAccept: () => void }) {
  const detail = useQuery({ queryKey: ["rp-orders", "detail", order?.id], queryFn: () => api.get<{ order: Order }>(`/restaurant-portal/orders/${order!.id}`), enabled: !!order, refetchInterval: 20_000 });
  const o = detail.data?.order ?? order;
  if (!o) return null;
  const p = o.pricing;
  const any = !!busy?.startsWith(o.id);
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent side="right" className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2 font-mono">#{o.order_number} <StatusBadge status={o.status} label={o.status_label} /></DialogTitle>
          <DialogDescription>Placed {formatDate(o.placed_at || o.created_at, true)} · {payLabel(o)} · {o.payment_status === "paid" ? "Paid" : o.payment_method === "cod" ? "Collect cash on delivery" : humanize(o.payment_status)}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-5">
          <section>
            <h3 className="mb-2 text-sm font-bold">Items</h3>
            <ul className="divide-y rounded-xl border">
              {o.items.map((i) => (
                <li key={i.id} className="flex items-start justify-between gap-3 p-3 text-sm">
                  <div className="flex min-w-0 gap-2">
                    <VegMark isVeg={i.is_veg} className="mt-1" />
                    <div className="min-w-0">
                      <p><span className="font-bold">{i.quantity}×</span> {i.name}</p>
                      {(i.variant || i.addons.length > 0) && <p className="text-xs text-muted-foreground">{[i.variant, ...i.addons.map((a) => `+ ${a.name}`)].filter(Boolean).join(" · ")}</p>}
                      {i.spice_level !== null && i.spice_level !== undefined && <p className="text-xs text-muted-foreground">Spice level {i.spice_level}/5</p>}
                      {i.instructions && <p className="text-xs italic text-primary">“{i.instructions}”</p>}
                    </div>
                  </div>
                  <span className="tabular-nums">{inr(i.line_total, { always2: i.line_total % 1 !== 0 })}</span>
                </li>
              ))}
            </ul>
            {o.kitchen_instructions && <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-mango-soft p-2.5 text-sm font-semibold text-warning"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> Kitchen note: {o.kitchen_instructions}</p>}
          </section>

          {p && (
            <section>
              <h3 className="mb-1 text-sm font-bold">Bill &amp; payout</h3>
              <div className="rounded-xl border p-3">
                <Row k="Item total" v={inr(p.subtotal, { always2: true })} />
                {p.offer_discount > 0 && <Row k={`Offer${p.offer_title ? ` · ${p.offer_title}` : ""}`} v={`− ${inr(p.offer_discount, { always2: true })}`} />}
                {p.coupon_discount > 0 && <Row k={`Coupon ${p.coupon_code ?? ""}`} v={`− ${inr(p.coupon_discount, { always2: true })}`} />}
                {p.packaging_fee > 0 && <Row k="Packaging" v={inr(p.packaging_fee, { always2: true })} />}
                <Row k="Delivery, taxes & fees" v={inr(p.delivery_fee + p.taxes + p.platform_fee, { always2: true })} />
                {p.tip > 0 && <Row k="Tip (goes to the rider)" v={inr(p.tip, { always2: true })} />}
                <Row k="Customer paid" v={inr(p.total, { always2: true })} strong />
              </div>
              {o.payout && (
                <div className="mt-2 rounded-xl bg-success-soft p-3">
                  <Row k="Platform commission" v={`− ${inr(o.payout.commission, { always2: true })}`} />
                  <Row k="Your earnings for this order" v={inr(o.payout.net, { always2: true })} strong />
                </div>
              )}
            </section>
          )}

          <section>
            <h3 className="mb-2 text-sm font-bold">Customer &amp; delivery</h3>
            <div className="space-y-1 rounded-xl border p-3 text-sm">
              <p className="font-semibold">{o.contact?.name || "Customer"} <span className="font-normal text-muted-foreground">· {o.contact?.phone}</span></p>
              {o.address && <p className="text-muted-foreground">{[o.address.line1, o.address.landmark, o.address.area].filter(Boolean).join(", ")}{o.distance_km ? ` · ${o.distance_km} km away` : ""}</p>}
              {o.delivery_instructions && <p className="text-xs italic">“{o.delivery_instructions}”</p>}
              {o.partner ? (
                <p className="border-t pt-2"><span className="font-semibold">Rider:</span> {o.partner.name} · {o.partner.vehicle_type} {o.partner.vehicle_number} · ⭐ {o.partner.rating.toFixed(1)}</p>
              ) : ["accepted", "preparing", "ready"].includes(o.status) ? (
                <p className="border-t pt-2 text-xs text-muted-foreground">A delivery partner will be assigned automatically.</p>
              ) : null}
            </div>
          </section>

          {o.timeline && (
            <section>
              <h3 className="mb-2 text-sm font-bold">Progress</h3>
              <ol className="space-y-2 border-l-2 pl-4">
                {o.timeline.map((t) => (
                  <li key={t.key} className="relative text-sm">
                    <span className={cn("absolute -left-[1.4rem] top-1 h-2.5 w-2.5 rounded-full border-2 bg-background", t.done ? "border-success bg-success" : t.current ? "border-primary" : "border-muted-foreground/40")} />
                    <span className={cn(t.done || t.current ? "font-semibold" : "text-muted-foreground")}>{t.label}</span>
                    {t.at && <span className="ml-2 text-xs text-muted-foreground">{formatTime(t.at)}</span>}
                  </li>
                ))}
              </ol>
            </section>
          )}
          {o.eta_log && o.eta_log.length > 0 && (
            <section>
              <h3 className="mb-2 text-sm font-bold">Delay log</h3>
              <ul className="space-y-1 text-sm">{o.eta_log.map((l, i) => <li key={i} className="flex justify-between gap-2 rounded-lg bg-muted px-3 py-1.5"><span>+{l.minutes} min · {l.reason}</span><span className="text-xs text-muted-foreground">{formatTime(l.at)}</span></li>)}</ul>
            </section>
          )}
          {o.cancel_reason && <p className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive"><b>{o.status === "rejected" ? "Rejected" : "Cancelled"}{o.cancelled_by ? ` by ${o.cancelled_by}` : ""}:</b> {o.cancel_reason}</p>}
        </DialogBody>
        {(o.status === "placed" || o.status === "accepted" || o.status === "preparing") && (
          <DialogFooter className="flex-wrap">
            {o.status === "placed" && (
              <>
                <Button variant="outline" disabled={any} onClick={() => run(o, "reject").then((ok) => ok && onClose())}><X /> Reject</Button>
                <Button variant="outline" disabled={any} onClick={onAccept}><Timer /> Set prep time</Button>
                <Button loading={busy === o.id + "accept"} disabled={any} onClick={() => run(o, "accept").then((ok) => ok && onClose())}><Check /> Accept</Button>
              </>
            )}
            {o.status === "accepted" && <Button loading={busy === o.id + "preparing"} disabled={any} onClick={() => run(o, "preparing")}><CookingPot /> Start preparing</Button>}
            {o.status === "preparing" && <Button variant="success" loading={busy === o.id + "ready"} disabled={any} onClick={() => run(o, "ready")}><PackageCheck /> Mark ready</Button>}
            {o.status !== "placed" && <Button variant="outline" disabled={any} onClick={onDelay}><Timer /> Report delay</Button>}
            {canManage && o.status !== "placed" && <Button variant="ghost" className="text-destructive hover:text-destructive" disabled={any} onClick={() => run(o, "cancel").then((ok) => ok && onClose())}>Cancel order</Button>}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function LiveBoard({ canManage, sound, onOpen, onAccept, onDelay, run, busy }: { canManage: boolean; sound: boolean; onOpen: (o: Order) => void; onAccept: (o: Order) => void; onDelay: (o: Order) => void; run: ReturnType<typeof useOrderActions>["run"]; busy: string | null }) {
  const q = useQuery({ queryKey: ["rp-orders", "live"], queryFn: () => api.get<Board>("/restaurant-portal/orders", { board: "active", page_size: 50 }), refetchInterval: 12_000 });
  const seen = React.useRef<Set<string> | null>(null);
  const items = React.useMemo(() => q.data?.items ?? [], [q.data]);

  // The realtime socket chimes on new orders. If it's offline we fall back to polling: chime when an unseen order lands in "New".
  const { status } = useRealtime();
  React.useEffect(() => {
    if (!q.data) return;
    const fresh = items.filter((o) => o.status === "placed").map((o) => o.id);
    if (seen.current && sound && status !== "open" && fresh.some((id) => !seen.current!.has(id))) chime();
    seen.current = new Set(fresh);
  }, [q.data, items, sound, status]);

  if (q.isLoading) return <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-72 rounded-2xl" />)}</div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const by = (...s: string[]) => items.filter((o) => s.includes(o.status));
  const cols = [
    { key: "new", title: "New", icon: <Bell />, tone: "bg-primary text-primary-foreground", list: by("placed"), empty: "No new orders. Keep this tab open — we’ll chime when one arrives." },
    { key: "preparing", title: "Preparing", icon: <ChefHat />, tone: "bg-mango-soft text-warning", list: by("accepted", "preparing"), empty: "Nothing on the stove." },
    { key: "ready", title: "Ready for pickup", icon: <PackageCheck />, tone: "bg-success-soft text-success", list: by("ready"), empty: "No orders waiting for a rider." },
    { key: "otw", title: "On the way", icon: <Truck />, tone: "bg-info-soft text-info", list: by("picked_up", "near_you"), empty: "No orders out for delivery." },
  ];
  return (
    <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-4">
      {cols.map((c) => (
        <Column key={c.key} title={c.title} icon={c.icon} tone={c.tone} count={c.list.length} empty={c.empty}>
          {c.list.map((o) => <OrderCard key={o.id} o={o} canManage={canManage} run={run} busy={busy} onOpen={() => onOpen(o)} onAccept={() => onAccept(o)} onDelay={() => onDelay(o)} />)}
        </Column>
      ))}
    </div>
  );
}

function History({ onOpen }: { onOpen: (o: Order) => void }) {
  const [filter, setFilter] = React.useState<"all" | "completed" | "cancelled">("all");
  const [term, setTerm] = React.useState("");
  const [page, setPage] = React.useState(1);
  const dq = useDebounced(term.trim(), 300);
  React.useEffect(() => setPage(1), [filter, dq]);
  const q = useQuery({
    queryKey: ["rp-orders", "history", filter, dq, page],
    queryFn: () => api.get<Board>("/restaurant-portal/orders", { board: filter, q: dq || undefined, page, page_size: 15 }),
    placeholderData: (p) => p,
  });
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented label="Order status" value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "completed", label: "Delivered" }, { value: "cancelled", label: "Cancelled / rejected" }]} />
        <div className="relative min-w-[14rem] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search by order number" className="pl-9" aria-label="Search orders by number" />
        </div>
      </div>
      {q.isLoading && <div className="grid gap-2">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-16 rounded-xl" />)}</div>}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && q.data.items.length === 0 && <EmptyState emoji="🧾" title="No orders found" description={dq ? "Try another order number." : "Orders you complete will be listed here."} />}
      {q.data && q.data.items.length > 0 && (
        <div className="overflow-hidden rounded-2xl border bg-card">
          <ul className="divide-y">
            {q.data.items.map((o) => (
              <li key={o.id}>
                <button type="button" onClick={() => onOpen(o)} className="grid w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5 px-4 py-3 text-left transition hover:bg-accent/60 sm:grid-cols-[9rem_1fr_auto_auto_auto]">
                  <span className="font-mono text-sm font-bold">#{o.order_number}</span>
                  <span className="col-span-2 order-last truncate text-sm text-muted-foreground sm:order-none sm:col-span-1">{o.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}</span>
                  <span className="hidden text-xs text-muted-foreground sm:block">{formatDate(o.placed_at || o.created_at, true)}</span>
                  <span className="justify-self-end sm:justify-self-auto"><StatusBadge status={o.status} label={o.status_label} /></span>
                  <span className="text-right text-sm font-bold tabular-nums">{inr(o.total, { always2: o.total % 1 !== 0 })}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {q.data && <Pager page={page} pageSize={q.data.page_size} total={q.data.total} onPage={setPage} />}
    </div>
  );
}

export default function RestaurantOrdersPage() {
  const { me, can } = useRestaurant();
  const qc = useQueryClient();
  const [tab, setTab] = React.useState<"live" | "history">("live");
  const [sound, setSound] = React.useState(true);
  React.useEffect(() => setSound(soundEnabled()), []);
  const { run, busy } = useOrderActions();
  const [open, setOpen] = React.useState<Order | null>(null);
  const [accepting, setAccepting] = React.useState<Order | null>(null);
  const [delaying, setDelaying] = React.useState<Order | null>(null);
  const c = me.counts;
  const isFetching = qc.isFetching({ queryKey: ["rp-orders"] }) > 0;

  return (
    <div>
      <PageHeader
        title="Orders"
        description="Accept new orders, keep the kitchen moving and tell customers early if something runs late."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => { const next = !sound; setSound(next); setSoundEnabled(next); if (next) chime(true); toast(next ? "New-order sound on" : "New-order sound off"); }} aria-pressed={sound}>
              {sound ? <Bell /> : <BellOff />} Sound {sound ? "on" : "off"}
            </Button>
            <Button variant="outline" size="sm" loading={isFetching} onClick={() => { qc.invalidateQueries({ queryKey: ["rp-orders"] }); qc.invalidateQueries({ queryKey: ["rp-me"] }); }}><RefreshCw /> Refresh</Button>
          </>
        }
      />
      {!can.orders && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm text-warning"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> Your restaurant isn’t approved yet, so orders can’t be accepted. You can still browse past orders.</div>
      )}
      {me.restaurant.is_paused && can.orders && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm text-warning"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> You’re paused — customers can’t place new orders. Orders already accepted still need to be completed.</div>
      )}
      <Segmented
        className="mb-4"
        label="Orders view"
        value={tab}
        onChange={setTab}
        options={[{ value: "live", label: <><Eye className="h-4 w-4" /> Live board</>, count: c.new + c.preparing + c.ready }, { value: "history", label: "History & search" }]}
      />
      {tab === "live" ? (
        <LiveBoard canManage={can.manage} sound={sound} run={run} busy={busy} onOpen={setOpen} onAccept={setAccepting} onDelay={setDelaying} />
      ) : (
        <History onOpen={setOpen} />
      )}
      <OrderDrawer order={open} onClose={() => setOpen(null)} canManage={can.manage} run={run} busy={busy} onAccept={() => open && setAccepting(open)} onDelay={() => open && setDelaying(open)} />
      <AcceptDialog order={accepting} onClose={() => setAccepting(null)} run={run} />
      <DelayDialog order={delaying} onClose={() => setDelaying(null)} run={run} />
    </div>
  );
}
