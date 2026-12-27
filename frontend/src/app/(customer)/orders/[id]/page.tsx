"use client";
import * as React from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { AlertTriangle, ArrowLeft, Bike, CheckCircle2, Clock, CreditCard, FastForward, HelpCircle, KeyRound, MapPin, Phone, RefreshCw, Star, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Pick } from "@/components/ui/select";
import { VegMark } from "@/components/common/marks";
import { ErrorState, PageLoader } from "@/components/common/states";
import { RouteMap } from "@/components/common/route-map";
import { StatusBadge } from "@/components/common/status-badge";
import { useConfirm } from "@/components/common/confirm";
import { ReviewItem } from "@/components/customer/reviews";
import { RefundDialog, ReviewDialog } from "@/components/customer/order-dialogs";
import { PaymentSheet, type OnlinePaymentInfo, type PaymentResult } from "@/components/customer/payment-sheet";
import { Protected } from "@/components/customer/protected";
import { Timeline } from "@/components/customer/timeline";
import { useAddMealLike } from "@/components/customer/use-reorder";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useConfig } from "@/lib/hooks";
import { useChannel } from "@/lib/realtime";
import type { Order, Review, Tracking } from "@/lib/types";
import { formatDate, formatTime, inr, timeAgo } from "@/lib/utils";

function OrderInner() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { user } = useAuth();
  const { data: cfg } = useConfig();
  const reorder = useAddMealLike();
  useChannel(`order:${id}`);

  const orderQ = useQuery({ queryKey: ["order", id], queryFn: () => api.get<{ order: Order }>(`/orders/${id}`).then((r) => r.order), refetchInterval: (q) => (q.state.data?.is_active ? 10_000 : false) });
  const o = orderQ.data;
  const active = !!o?.is_active;
  const trackQ = useQuery({ queryKey: ["tracking", id], queryFn: () => api.get<Tracking>(`/orders/${id}/tracking`), enabled: active, refetchInterval: 5_000 });
  const reviewQ = useQuery({ queryKey: ["order-review", id], queryFn: () => api.get<{ review: Review | null }>(`/orders/${id}/review`), enabled: o?.status === "delivered" });

  const [reviewOpen, setReviewOpen] = React.useState(sp.get("review") === "1");
  const [refundOpen, setRefundOpen] = React.useState(false);
  const [payMethod, setPayMethod] = React.useState("upi");
  const [pay, setPay] = React.useState<OnlinePaymentInfo | null>(null);
  const placed = sp.get("placed") === "1";

  const cancel = useMutation({
    mutationFn: (reason: string) => api.post(`/orders/${id}/cancel`, { reason: reason || "Changed my mind" }),
    onSuccess: () => {
      toast.success("Order cancelled. Any payment will be refunded to the original method.");
      qc.invalidateQueries({ queryKey: ["order", id] });
      qc.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const retry = useMutation({
    mutationFn: () => api.post<{ order: Order; payment: { kind: string } }>(`/orders/${id}/pay`, { payment_method: payMethod }),
    onSuccess: (r) => {
      if (r.payment.kind === "online") setPay(r.payment as unknown as OnlinePaymentInfo);
      else qc.invalidateQueries({ queryKey: ["order", id] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const advance = useMutation({
    mutationFn: () => api.post<{ done: string }>(`/demo/orders/${id}/advance`),
    onSuccess: (r) => {
      toast.success(`Demo: ${r.done}`);
      qc.invalidateQueries({ queryKey: ["order", id] });
      qc.invalidateQueries({ queryKey: ["tracking", id] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const onPaid = React.useCallback(
    (r: PaymentResult) => {
      setPay(null);
      if (r.ok) toast.success("Payment successful — order placed!");
      else toast.error(r.message);
      qc.invalidateQueries({ queryKey: ["order", id] });
    },
    [qc, id],
  );

  if (orderQ.isLoading) return <PageLoader label="Loading your order…" />;
  if (orderQ.isError || !o) return <ErrorState error={orderQ.error} onRetry={() => orderQ.refetch()} title="We couldn't find that order" />;

  const t = trackQ.data;
  const eta = t?.eta_min ?? o.eta_min;
  const otp = t?.delivery_otp ?? o.delivery_otp;
  const partner = t?.partner ?? o.partner;
  const showMap = active && ["accepted", "preparing", "ready", "picked_up", "near_you"].includes(o.status);
  const pr = o.pricing;

  return (
    <div>
      <Link href="/orders" className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-muted-foreground hover:text-primary"><ArrowLeft className="h-4 w-4" /> All orders</Link>

      {placed && o.status !== "pending_payment" && (
        <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="mb-5 flex items-center gap-4 rounded-2xl border border-success/30 bg-success-soft p-4">
          <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", delay: 0.15 }} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-success text-success-foreground"><CheckCircle2 className="h-6 w-6" /></motion.span>
          <div><p className="font-display text-xl font-semibold text-success">Order placed!</p><p className="text-sm text-muted-foreground">{o.restaurant.name} has your order. You'll earn {o.foodcoins_will_earn ?? 0} FoodCoins once it's delivered.</p></div>
        </motion.div>
      )}

      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-primary">Order #{o.order_number}</p>
          <h1 className="font-display text-2xl font-semibold sm:text-3xl"><Link href={`/restaurant/${o.restaurant.slug}`} className="hover:text-primary">{o.restaurant.name}</Link></h1>
          <p className="text-sm text-muted-foreground">Placed {formatDate(o.placed_at || o.created_at, true)} · {o.item_count} item{o.item_count === 1 ? "" : "s"} · {inr(o.total, { always2: o.total % 1 !== 0 })}</p>
        </div>
        <StatusBadge status={o.status} label={o.status_label} className="px-3 py-1 text-sm" />
      </header>

      {o.status === "pending_payment" && (
        <section className="mb-5 rounded-2xl border border-warning/40 bg-warning-soft p-4" aria-label="Payment pending">
          <p className="flex items-center gap-2 font-bold text-warning"><CreditCard className="h-4 w-4" /> Payment not completed</p>
          <p className="mt-1 text-sm text-muted-foreground">Your order is saved but the restaurant hasn't received it yet. Pay {inr(o.total)} to confirm it.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Pick className="w-52" value={payMethod} onChange={setPayMethod} options={[{ value: "upi", label: "UPI" }, { value: "card", label: "Card" }, { value: "netbanking", label: "Net banking" }, { value: "wallet", label: `Wallet (${inr(user?.wallet_balance ?? 0)})` }]} />
            <Button loading={retry.isPending} onClick={() => retry.mutate()}>Pay {inr(o.total)}</Button>
            <Button variant="ghost" className="text-destructive" onClick={async () => { const { ok } = await confirm({ title: "Cancel this order?", confirmLabel: "Cancel order", destructive: true }); if (ok) cancel.mutate("Payment not completed"); }}>Cancel order</Button>
          </div>
        </section>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.35fr_1fr] lg:items-start">
        <div className="grid gap-5">
          {active && (
            <section className="overflow-hidden rounded-2xl border bg-card" aria-label="Live tracking" aria-live="polite">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{t?.message || o.status_label}</p>
                  <p className="mt-0.5 font-display text-3xl font-semibold tabular-nums">{eta != null ? <>Arriving in ~{eta} <span className="text-lg font-normal">min</span></> : o.status_label}</p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft px-3 py-1 text-xs font-bold text-success"><span className="h-2 w-2 animate-pulse rounded-full bg-success" /> Live</span>
              </div>
              {(t?.eta_reason || o.eta_reason) && (
                <p className="flex items-start gap-2 border-b bg-warning-soft px-4 py-2.5 text-sm font-semibold text-warning"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {t?.eta_reason || o.eta_reason}</p>
              )}
              {showMap && (t ? <RouteMap className="rounded-none border-0" restaurant={{ ...t.restaurant }} customer={{ ...t.customer }} partner={t.partner ? { lat: t.partner.lat, lng: t.partner.lng } : null} route={t.route} toRestaurant={t.route_to_restaurant} /> : <div className="skeleton h-72" />)}
              {otp && (
                <div className="flex items-center gap-3 border-t bg-primary-soft p-4">
                  <KeyRound className="h-5 w-5 shrink-0 text-primary" />
                  <p className="flex-1 text-sm"><span className="font-bold">Delivery OTP</span><span className="block text-xs text-muted-foreground">Tell this code to your rider at the door. Don't share it earlier.</span></p>
                  <p className="rounded-lg border-2 border-dashed border-primary/50 bg-card px-3 py-1.5 font-mono text-2xl font-bold tracking-[0.3em] text-primary" aria-label={`Delivery OTP ${otp.split("").join(" ")}`}>{otp}</p>
                </div>
              )}
              {partner && (
                <div className="flex items-center gap-3 border-t p-4">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary"><Bike className="h-5 w-5" /></span>
                  <div className="min-w-0 flex-1 text-sm"><p className="font-bold">{partner.name}</p><p className="text-xs text-muted-foreground">{partner.vehicle_type} · {partner.vehicle_number} · {partner.rating.toFixed(1)}★ · {partner.total_deliveries} deliveries</p></div>
                  {partner.phone && <Button asChild size="sm" variant="outline"><a href={`tel:${partner.phone}`} aria-label={`Call ${partner.name}`}><Phone /> Call</a></Button>}
                </div>
              )}
              {o.eta_log && o.eta_log.length > 0 && (
                <div className="border-t p-4"><p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">Delivery time updates</p>
                  <ul className="grid gap-1.5 text-sm">{o.eta_log.map((l, i) => <li key={i} className="flex items-center gap-2"><Clock className="h-3.5 w-3.5 text-warning" /> <span className="font-semibold">{l.reason}</span> <span className="text-muted-foreground">({l.minutes > 0 ? "+" : ""}{l.minutes} min · {formatTime(l.at)})</span></li>)}</ul></div>
              )}
              {cfg?.demo_mode && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-mango/50 bg-mango-soft/60 p-3">
                  <p className="text-xs text-muted-foreground"><Badge variant="mango" className="mr-1.5">Demo</Badge> Play the restaurant and rider to see the whole journey.</p>
                  <Button size="sm" variant="mango" loading={advance.isPending} onClick={() => advance.mutate()}><FastForward /> Move to next stage</Button>
                </div>
              )}
            </section>
          )}

          {o.status === "cancelled" || o.status === "rejected" ? (
            <section className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4" aria-label="Cancelled">
              <p className="flex items-center gap-2 font-bold text-destructive"><XCircle className="h-4 w-4" /> {o.status === "rejected" ? "Rejected by the restaurant" : "Order cancelled"}</p>
              <p className="mt-1 text-sm text-muted-foreground">{o.cancel_reason ? `Reason: ${o.cancel_reason}. ` : ""}{o.payment_status === "paid" || o.payment_status === "refunded" ? "Your payment is being refunded to the original method." : "You weren't charged."}</p>
            </section>
          ) : (
            o.timeline && <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-label="Order progress"><h2 className="mb-4 font-bold">Order progress</h2><Timeline steps={o.timeline} /></section>
          )}

          {o.status === "delivered" && (
            <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-label="Your review">
              <h2 className="mb-3 font-bold">Your review</h2>
              {reviewQ.data?.review ? <ReviewItem r={reviewQ.data.review} /> : (
                <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">How was it? Reviews earn FoodCoins and help others decide.</p><Button onClick={() => setReviewOpen(true)}><Star /> Rate this order</Button></div>
              )}
            </section>
          )}
        </div>

        <div className="grid gap-5">
          <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-label="Items">
            <h2 className="mb-3 font-bold">Your items</h2>
            <ul className="grid gap-3">
              {o.items.map((i) => (
                <li key={i.id} className="flex justify-between gap-3 text-sm">
                  <span className="min-w-0"><span className="flex items-center gap-1.5 font-medium"><VegMark diet={i.is_veg ? "veg" : "non_veg"} /> {i.quantity}× {i.name}</span>
                    <span className="block text-xs text-muted-foreground">{[i.variant, ...(i.addons || []).map((a) => `+ ${a.name}`)].filter(Boolean).join(" · ")}</span>
                    {i.instructions && <span className="block text-xs italic text-muted-foreground">“{i.instructions}”</span>}</span>
                  <span className="tabular-nums">{inr(i.line_total)}</span>
                </li>
              ))}
            </ul>
            {pr && (
              <dl className="mt-4 grid gap-1.5 border-t pt-3 text-sm">
                <div className="flex justify-between"><dt className="text-muted-foreground">Item total</dt><dd className="tabular-nums">{inr(pr.subtotal)}</dd></div>
                {pr.offer_discount > 0 && <div className="flex justify-between text-success"><dt>Offer · {pr.offer_title}</dt><dd className="tabular-nums">− {inr(pr.offer_discount)}</dd></div>}
                {pr.coupon_discount > 0 && <div className="flex justify-between text-success"><dt>Coupon · {pr.coupon_code}</dt><dd className="tabular-nums">− {inr(pr.coupon_discount)}</dd></div>}
                {pr.foodcoins_discount > 0 && <div className="flex justify-between text-success"><dt>FoodCoins ({pr.foodcoins_used})</dt><dd className="tabular-nums">− {inr(pr.foodcoins_discount)}</dd></div>}
                <div className="flex justify-between"><dt className="text-muted-foreground">Delivery</dt><dd className="tabular-nums">{pr.delivery_fee === 0 ? "FREE" : inr(pr.delivery_fee)}</dd></div>
                {pr.packaging_fee > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">Packaging</dt><dd className="tabular-nums">{inr(pr.packaging_fee)}</dd></div>}
                {pr.platform_fee > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">Platform fee</dt><dd className="tabular-nums">{inr(pr.platform_fee)}</dd></div>}
                <div className="flex justify-between"><dt className="text-muted-foreground">Taxes</dt><dd className="tabular-nums">{inr(pr.taxes, { always2: true })}</dd></div>
                {pr.tip > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">Rider tip</dt><dd className="tabular-nums">{inr(pr.tip)}</dd></div>}
                <div className="mt-1 flex items-baseline justify-between border-t border-dashed pt-2"><dt className="font-bold">Total paid</dt><dd className="font-display text-xl font-semibold tabular-nums">{inr(pr.total, { always2: pr.total % 1 !== 0 })}</dd></div>
              </dl>
            )}
          </section>

          <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-label="Delivery and payment details">
            <h2 className="mb-3 font-bold">Delivery & payment</h2>
            <dl className="grid gap-3 text-sm">
              {o.address && <div className="flex gap-2.5"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><div><dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Delivering to</dt><dd className="font-medium capitalize">{o.address.label}</dd><dd className="text-muted-foreground">{[o.address.line1, o.address.line2, o.address.landmark, o.address.area, o.address.city, o.address.pincode].filter(Boolean).join(", ")}</dd>{o.delivery_instructions && <dd className="mt-0.5 italic text-muted-foreground">“{o.delivery_instructions}”</dd>}</div></div>}
              {o.contact && <div className="flex gap-2.5"><Phone className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><div><dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Contact</dt><dd className="font-medium">{o.contact.name} · {o.contact.phone}</dd></div></div>}
              <div className="flex gap-2.5"><CreditCard className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><div><dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Payment</dt><dd className="font-medium uppercase">{o.payment_method} <StatusBadge status={o.payment_status} className="ml-1 align-middle" /></dd>{o.payment?.failure_reason && <dd className="text-xs text-destructive">{o.payment.failure_reason}</dd>}</div></div>
            </dl>
          </section>

          {o.refunds && o.refunds.length > 0 && (
            <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-label="Refunds">
              <h2 className="mb-3 font-bold">Refunds</h2>
              <ul className="grid gap-2.5 text-sm">{o.refunds.map((r) => <li key={r.id} className="flex items-start justify-between gap-3 rounded-xl bg-muted/50 p-3"><span><span className="block font-semibold">{inr(r.amount)} <StatusBadge status={r.status} className="ml-1" /></span><span className="block text-xs text-muted-foreground">{r.reason} · {timeAgo(r.created_at)}{r.admin_note ? ` · Note: ${r.admin_note}` : ""}</span></span><span className="text-xs text-muted-foreground">to {r.destination === "wallet" ? "wallet" : "original method"}</span></li>)}</ul>
            </section>
          )}

          <div className="flex flex-wrap gap-2">
            {o.can_cancel && <Button variant="outline" className="text-destructive hover:bg-destructive/10" loading={cancel.isPending} onClick={async () => { const { ok, reason } = await confirm({ title: "Cancel this order?", description: "You can cancel for free until the restaurant accepts. Any payment is refunded.", confirmLabel: "Yes, cancel", cancelLabel: "Keep order", destructive: true, reason: { label: "Reason (optional)", placeholder: "Why are you cancelling?" } }); if (ok) cancel.mutate(reason); }}><XCircle /> Cancel order</Button>}
            {!o.is_active && o.status !== "pending_payment" && <Button variant="outline" onClick={() => reorder(o.id)}><RefreshCw /> Reorder</Button>}
            {o.can_request_refund && <Button variant="outline" onClick={() => setRefundOpen(true)}>Request refund</Button>}
            <Button asChild variant="ghost"><Link href={`/help?order=${o.id}`}><HelpCircle /> Get help</Link></Button>
          </div>
        </div>
      </div>

      <ReviewDialog order={o} open={reviewOpen && o.status === "delivered" && !reviewQ.data?.review} onOpenChange={setReviewOpen} />
      <RefundDialog order={o} open={refundOpen} onOpenChange={setRefundOpen} />
      <PaymentSheet open={!!pay} info={pay} onClose={() => setPay(null)} onResult={onPaid} description={`Order ${o.order_number}`} prefill={{ name: user?.full_name, email: user?.email }} />
    </div>
  );
}

export default function OrderDetailPage() {
  return (
    <Protected>
      <React.Suspense fallback={<PageLoader />}>
        <OrderInner />
      </React.Suspense>
    </Protected>
  );
}
