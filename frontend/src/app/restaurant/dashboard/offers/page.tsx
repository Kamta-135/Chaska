"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Copy, Edit3, Plus, Percent, Tag, Ticket, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useConfirm } from "@/components/common/confirm";
import { PageHeader } from "@/components/common/page-header";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import type { MenuData } from "@/components/restaurant/dish-form";
import { useRestaurant } from "@/components/restaurant/context";
import { CouponDialog, OFFER_KINDS, OfferDialog, promoStatus, promoWindow, type Coupon, type Offer, type PromoCfg } from "@/components/common/promo-forms";
import { api, errMsg } from "@/lib/api";
import { inr } from "@/lib/utils";

const OFFER_CFG: PromoCfg = { path: "/restaurant-portal/offers", keys: ["rp-offers"] };
const COUPON_CFG: PromoCfg = { path: "/restaurant-portal/coupons", keys: ["rp-coupons"] };

/* ------------------------------------------------------------------------------------------ lists */
function OffersTab({ dishes }: { dishes: { id: string; name: string }[] }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["rp-offers"], queryFn: () => api.get<{ items: Offer[] }>("/restaurant-portal/offers") });
  const [edit, setEdit] = React.useState<{ o: Offer | null } | null>(null);
  const toggle = useMutation({
    mutationFn: (o: Offer) => api.patch(`/restaurant-portal/offers/${o.id}/active`, { is_available: !o.is_active }),
    onSuccess: (_d, o) => { toast.success(o.is_active ? "Offer paused." : "Offer is active."); qc.invalidateQueries({ queryKey: ["rp-offers"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const remove = async (o: Offer) => {
    const { ok } = await confirm({ title: `Delete “${o.title}”?`, description: "Customers will stop seeing this offer immediately.", confirmLabel: "Delete offer", destructive: true });
    if (!ok) return;
    try { await api.del(`/restaurant-portal/offers/${o.id}`); toast.success("Offer deleted."); qc.invalidateQueries({ queryKey: ["rp-offers"] }); } catch (e) { toast.error(errMsg(e)); }
  };
  if (q.isLoading) return <div className="grid gap-3 md:grid-cols-2">{[0, 1].map((i) => <div key={i} className="skeleton h-40 rounded-2xl" />)}</div>;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <>
      <div className="mb-4 flex justify-end"><Button onClick={() => setEdit({ o: null })}><Plus /> New offer</Button></div>
      {q.data.items.length === 0 ? (
        <EmptyState emoji="🏷️" title="No offers yet" description="Automatic discounts such as 20% off, buy-one-get-one or a happy hour bring in first-time customers." action={{ label: "Create your first offer", onClick: () => setEdit({ o: null }) }} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {q.data.items.map((o) => {
            const st = promoStatus(o);
            return (
              <article key={o.id} className="flex flex-col rounded-2xl border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="mb-1 flex flex-wrap items-center gap-2"><Badge variant={st.variant}>{st.label}</Badge><Badge variant="outline">{OFFER_KINDS.find((k) => k.value === o.kind)?.label}</Badge></div>
                    <h3 className="font-display text-lg font-semibold">{o.title}</h3>
                    <p className="text-sm font-bold text-primary">{o.headline}</p>
                  </div>
                  <Switch checked={o.is_active} disabled={toggle.isPending} onCheckedChange={() => toggle.mutate(o)} aria-label={`${o.title} active`} />
                </div>
                {o.description && <p className="mt-1 text-sm text-muted-foreground">{o.description}</p>}
                <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1"><CalendarClock className="h-3.5 w-3.5" /> {promoWindow(o)}</span>
                  {o.min_order > 0 && <span>Min {inr(o.min_order)}</span>}
                  {o.kind === "time_based" && <span>{o.time_from}–{o.time_to} daily</span>}
                  {o.item_ids.length > 0 && <span>{o.item_ids.length} dishes</span>}
                </p>
                <div className="mt-3 flex gap-2 border-t pt-3">
                  <Button size="sm" variant="outline" onClick={() => setEdit({ o })}><Edit3 /> Edit</Button>
                  <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => remove(o)}><Trash2 /> Delete</Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <OfferDialog open={!!edit} onClose={() => setEdit(null)} offer={edit?.o ?? null} dishes={dishes} cfg={OFFER_CFG} />
    </>
  );
}

function CouponsTab() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["rp-coupons"], queryFn: () => api.get<{ items: Coupon[] }>("/restaurant-portal/coupons") });
  const [edit, setEdit] = React.useState<{ c: Coupon | null } | null>(null);
  const toggle = useMutation({
    mutationFn: (c: Coupon) => api.patch(`/restaurant-portal/coupons/${c.id}/active`, { is_available: !c.is_active }),
    onSuccess: (_d, c) => { toast.success(c.is_active ? `${c.code} paused.` : `${c.code} is active.`); qc.invalidateQueries({ queryKey: ["rp-coupons"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const remove = async (c: Coupon) => {
    const { ok } = await confirm({ title: `Delete ${c.code}?`, description: c.used_count ? "This coupon has been used, so it will be deactivated instead of removed." : "This can’t be undone.", confirmLabel: c.used_count ? "Deactivate" : "Delete coupon", destructive: true });
    if (!ok) return;
    try { const r = await api.del<{ archived?: boolean; message?: string }>(`/restaurant-portal/coupons/${c.id}`); toast.success(r.archived ? (r.message ?? "Coupon deactivated.") : "Coupon deleted."); qc.invalidateQueries({ queryKey: ["rp-coupons"] }); } catch (e) { toast.error(errMsg(e)); }
  };
  if (q.isLoading) return <div className="grid gap-3 md:grid-cols-2">{[0, 1].map((i) => <div key={i} className="skeleton h-40 rounded-2xl" />)}</div>;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const headline = (c: Coupon) => (c.kind === "free_delivery" ? "Free delivery" : c.kind === "percent" ? `${c.value}% off${c.max_discount ? ` up to ${inr(c.max_discount)}` : ""}` : `${inr(c.value)} off`);
  return (
    <>
      <div className="mb-4 flex justify-end"><Button onClick={() => setEdit({ c: null })}><Plus /> New coupon</Button></div>
      {q.data.items.length === 0 ? (
        <EmptyState emoji="🎟️" title="No coupons yet" description="Coupons are codes customers enter (or tap) at checkout — perfect for win-back campaigns and social posts." action={{ label: "Create your first coupon", onClick: () => setEdit({ c: null }) }} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {q.data.items.map((c) => {
            const st = promoStatus(c);
            return (
              <article key={c.id} className="flex flex-col rounded-2xl border border-dashed bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="mb-1 flex flex-wrap items-center gap-2"><Badge variant={st.variant}>{st.label}</Badge>{!c.is_public && <Badge variant="outline">Private</Badge>}{c.first_order_only && <Badge variant="soft">New customers</Badge>}</div>
                    <button type="button" onClick={() => { navigator.clipboard?.writeText(c.code).then(() => toast.success(`${c.code} copied.`), () => toast.error("Couldn’t copy — select the code manually.")); }} className="group inline-flex items-center gap-2 font-mono text-xl font-bold tracking-wider" aria-label={`Copy code ${c.code}`}>{c.code} <Copy className="h-4 w-4 text-muted-foreground group-hover:text-primary" /></button>
                    <p className="text-sm font-bold text-primary">{headline(c)}{c.min_order > 0 ? ` · min ${inr(c.min_order)}` : ""}</p>
                  </div>
                  <Switch checked={c.is_active} disabled={toggle.isPending} onCheckedChange={() => toggle.mutate(c)} aria-label={`${c.code} active`} />
                </div>
                {c.title && <p className="mt-1 text-sm text-muted-foreground">{c.title}</p>}
                <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1"><Ticket className="h-3.5 w-3.5" /> {c.used_count}{c.usage_limit ? ` / ${c.usage_limit}` : ""} used</span>
                  <span>{c.per_user_limit}× per customer</span>
                  <span className="inline-flex items-center gap-1"><CalendarClock className="h-3.5 w-3.5" /> {promoWindow(c)}</span>
                </p>
                <div className="mt-3 flex gap-2 border-t pt-3">
                  <Button size="sm" variant="outline" onClick={() => setEdit({ c })}><Edit3 /> Edit</Button>
                  <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => remove(c)}><Trash2 /> Delete</Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <CouponDialog open={!!edit} onClose={() => setEdit(null)} coupon={edit?.c ?? null} cfg={COUPON_CFG} />
    </>
  );
}

export default function OffersPage() {
  const { can } = useRestaurant();
  const [tab, setTab] = React.useState<"offers" | "coupons">("offers");
  const menu = useQuery({ queryKey: ["rp-menu"], queryFn: () => api.get<MenuData>("/restaurant-portal/menu"), enabled: can.manage });
  const dishes = React.useMemo(() => (menu.data?.sections ?? []).flatMap((s) => s.items).map((i) => ({ id: i.id, name: i.name })), [menu.data]);
  if (!can.manage) return <EmptyState icon={<Tag className="h-7 w-7" />} title="Managers and owners only" description="Ask your manager to set up offers and coupons." />;
  return (
    <div>
      <PageHeader title="Offers & coupons" description="Offers apply automatically. Coupons are codes customers enter at checkout. Both are funded by you." />
      <Segmented className="mb-5" label="Offers or coupons" value={tab} onChange={setTab} options={[{ value: "offers", label: <><Percent className="h-4 w-4" /> Offers</> }, { value: "coupons", label: <><Ticket className="h-4 w-4" /> Coupons</> }]} />
      {tab === "offers" ? <OffersTab dishes={dishes} /> : <CouponsTab />}
    </div>
  );
}
