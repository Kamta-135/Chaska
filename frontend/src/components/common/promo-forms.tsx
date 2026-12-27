"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Pick } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Field } from "@/components/common/page-header";
import { api, errMsg } from "@/lib/api";
import { cn, formatDate, fromLocalInput, toLocalInput } from "@/lib/utils";

/* ------------------------------------------------------------------------------------------ types */
export type OfferKind = "flat" | "percent" | "combo" | "bogo" | "free_delivery" | "time_based";
export interface Offer {
  id: string; title: string; description: string; kind: OfferKind; headline: string; value: number; min_order: number; max_discount: number | null; buy_qty: number; get_qty: number;
  item_ids: string[]; time_from: string | null; time_to: string | null; starts_at: string | null; expires_at: string | null; is_active: boolean; is_live: boolean; funded_by: string; created_at: string; restaurant?: string | null; restaurant_id?: string | null;
}
export type CouponKind = "flat" | "percent" | "free_delivery";
export interface Coupon {
  id: string; code: string; title: string; description: string; kind: CouponKind; value: number; min_order: number; max_discount: number | null; first_order_only: boolean; usage_limit: number | null;
  per_user_limit: number; used_count: number; starts_at: string | null; expires_at: string | null; is_active: boolean; is_public: boolean; is_live: boolean; restaurant?: string | null;
}

export const OFFER_KINDS: { value: OfferKind; label: string; help: string }[] = [
  { value: "percent", label: "Percentage off", help: "e.g. 20% off the whole order" },
  { value: "flat", label: "Flat amount off", help: "e.g. ₹75 off above a minimum order" },
  { value: "bogo", label: "Buy X get Y free", help: "On the dishes you choose" },
  { value: "combo", label: "Combo price", help: "A fixed discount when 2+ chosen dishes are ordered together" },
  { value: "free_delivery", label: "Free delivery", help: "You cover the delivery fee" },
  { value: "time_based", label: "Happy hour", help: "Percentage off only between two times of day" },
];

export function promoStatus(x: { is_active: boolean; is_live: boolean; starts_at: string | null; expires_at: string | null }) {
  const now = Date.now();
  if (!x.is_active) return { label: "Paused", variant: "secondary" as const };
  if (x.expires_at && new Date(x.expires_at).getTime() <= now) return { label: "Expired", variant: "danger" as const };
  if (x.starts_at && new Date(x.starts_at).getTime() > now) return { label: "Scheduled", variant: "info" as const };
  return x.is_live ? { label: "Live", variant: "success" as const } : { label: "Inactive", variant: "warning" as const };
}
export const promoWindow = (x: { starts_at: string | null; expires_at: string | null }) => (x.starts_at || x.expires_at ? `${x.starts_at ? formatDate(x.starts_at) : "Now"} → ${x.expires_at ? formatDate(x.expires_at) : "No end"}` : "Always on");


/** Where a dialog saves to: the restaurant portal (own restaurant only) or the admin API (platform-wide or any restaurant). */
export interface PromoCfg { path: string; keys: string[]; admin?: boolean }
interface RestaurantOpt { id: string; slug: string; name: string }

/* ------------------------------------------------------------------------------------------ offer dialog */
export function OfferDialog({ open, onClose, offer, dishes = [], cfg, restaurants = [] }: { open: boolean; onClose: () => void; offer: Offer | null; dishes?: { id: string; name: string }[]; cfg: PromoCfg; restaurants?: RestaurantOpt[] }) {
  const qc = useQueryClient();
  const admin = !!cfg.admin;
  const [rid, setRid] = React.useState("all");
  const [fundedBy, setFundedBy] = React.useState<"platform" | "restaurant">("platform");
  const slug = restaurants.find((r) => r.id === rid)?.slug;
  const menu = useQuery({ queryKey: ["promo-dishes", slug], queryFn: () => api.get<{ sections: { items: { id: string; name: string }[] }[] }>(`/restaurants/${slug}`), enabled: open && admin && !!slug, staleTime: 60_000 });
  const dishList = admin ? (menu.data?.sections ?? []).flatMap((s) => s.items) : dishes;
  const blank = { title: "", description: "", kind: "percent" as OfferKind, value: "", min_order: "", max_discount: "", buy_qty: "1", get_qty: "1", item_ids: [] as string[], time_from: "16:00", time_to: "18:00", starts_at: "", expires_at: "", is_active: true };
  const [f, setF] = React.useState(blank);
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!open) return;
    setErr(null);
    setRid(offer?.restaurant_id ?? "all");
    setFundedBy(offer ? (offer.funded_by === "restaurant" ? "restaurant" : "platform") : "platform");
    setF(offer ? { title: offer.title, description: offer.description, kind: offer.kind, value: offer.value ? String(offer.value) : "", min_order: offer.min_order ? String(offer.min_order) : "", max_discount: offer.max_discount ? String(offer.max_discount) : "", buy_qty: String(offer.buy_qty), get_qty: String(offer.get_qty), item_ids: offer.item_ids, time_from: offer.time_from ?? "16:00", time_to: offer.time_to ?? "18:00", starts_at: toLocalInput(offer.starts_at), expires_at: toLocalInput(offer.expires_at), is_active: offer.is_active } : blank);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, offer]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const k = f.kind;
  const validate = () => {
    if (f.title.trim().length < 3) return "Give the offer a title (at least 3 characters).";
    const v = Number(f.value);
    if ((k === "percent" || k === "time_based") && !(v >= 1 && v <= 90)) return "Percentage must be between 1 and 90.";
    if ((k === "flat" || k === "combo") && !(v > 0)) return "Enter the discount amount in ₹.";
    if (k === "time_based" && (!f.time_from || !f.time_to)) return "Choose the start and end time.";
    if ((k === "combo" || k === "bogo") && admin && rid === "all") return "Dish-specific offers must be tied to one restaurant — choose it above.";
    if (k === "combo" && f.item_ids.length < 2) return "A combo needs at least two dishes.";
    if (k === "bogo" && f.item_ids.length < 1) return "Choose the dishes this offer applies to.";
    if (f.starts_at && f.expires_at && new Date(f.expires_at) <= new Date(f.starts_at)) return "The end must be after the start.";
    return null;
  };
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: f.title.trim(), description: f.description.trim(), kind: k, value: ["free_delivery", "bogo"].includes(k) ? 0 : Number(f.value), min_order: Number(f.min_order || 0), max_discount: f.max_discount && ["percent", "time_based"].includes(k) ? Number(f.max_discount) : null,
        buy_qty: Number(f.buy_qty || 1), get_qty: Number(f.get_qty || 1), item_ids: ["bogo", "combo"].includes(k) ? f.item_ids : [], time_from: k === "time_based" ? f.time_from : null, time_to: k === "time_based" ? f.time_to : null,
        starts_at: fromLocalInput(f.starts_at), expires_at: fromLocalInput(f.expires_at), is_active: f.is_active,
        ...(admin ? { restaurant_id: rid === "all" ? null : rid, funded_by: fundedBy } : {}),
      };
      return offer ? api.put(`${cfg.path}/${offer.id}`, body) : api.post(cfg.path, body);
    },
    onSuccess: () => { toast.success(offer ? "Offer updated." : "Offer created — customers can see it now."); qc.invalidateQueries({ queryKey: cfg.keys }); onClose(); },
    onError: (e) => setErr(errMsg(e)),
  });
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !save.isPending && onClose()}>
      <DialogContent size="lg">
        <form className="flex min-h-0 flex-1 flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); const m = validate(); setErr(m); if (!m) save.mutate(); }}>
          <DialogHeader>
            <DialogTitle>{offer ? "Edit offer" : "Create an offer"}</DialogTitle>
            <DialogDescription>{admin ? "Offers apply automatically at checkout — customers don’t need a code. Choose whether the platform or the restaurant pays for the discount." : "Offers apply automatically at checkout — customers don’t need a code. You fund the discount."}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <Field label="Title" htmlFor="of-title" required><Input id="of-title" maxLength={120} value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="Weekend Biryani Bonanza" /></Field>
            <Field label="Description" htmlFor="of-desc"><Textarea id="of-desc" rows={2} maxLength={300} value={f.description} onChange={(e) => set("description", e.target.value)} /></Field>
            {admin && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Applies to" htmlFor="of-rest"><Pick id="of-rest" value={rid} onChange={(v) => { setRid(v); set("item_ids", []); }} options={[{ value: "all", label: "Every restaurant (platform-wide)" }, ...restaurants.map((r) => ({ value: r.id, label: r.name }))]} /></Field>
                <Field label="Who pays for it" htmlFor="of-fund" hint={fundedBy === "platform" ? "Restaurant payout is not reduced." : "Deducted from the restaurant’s payout."}><Pick id="of-fund" value={fundedBy} onChange={(v) => setFundedBy(v as "platform" | "restaurant")} options={[{ value: "platform", label: "Chaska (platform)" }, { value: "restaurant", label: "The restaurant" }]} /></Field>
              </div>
            )}
            <Field label="Offer type" htmlFor="of-kind" hint={OFFER_KINDS.find((x) => x.value === k)?.help}>
              <Pick id="of-kind" value={k} onChange={(v) => set("kind", v as OfferKind)} options={OFFER_KINDS.map((x) => ({ value: x.value, label: x.label }))} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              {k !== "free_delivery" && k !== "bogo" && <Field label={k === "percent" || k === "time_based" ? "Discount (%)" : "Discount (₹)"} htmlFor="of-val" required><Input id="of-val" type="number" min={1} step="any" value={f.value} onChange={(e) => set("value", e.target.value)} /></Field>}
              {(k === "percent" || k === "time_based") && <Field label="Max discount (₹)" htmlFor="of-max" hint="Optional cap"><Input id="of-max" type="number" min={1} value={f.max_discount} onChange={(e) => set("max_discount", e.target.value)} /></Field>}
              <Field label="Minimum order (₹)" htmlFor="of-min"><Input id="of-min" type="number" min={0} value={f.min_order} onChange={(e) => set("min_order", e.target.value)} /></Field>
            </div>
            {k === "bogo" && (
              <div className="grid grid-cols-2 gap-4">
                <Field label="Customer buys" htmlFor="of-buy"><Input id="of-buy" type="number" min={1} max={10} value={f.buy_qty} onChange={(e) => set("buy_qty", e.target.value)} /></Field>
                <Field label="Customer gets free" htmlFor="of-get"><Input id="of-get" type="number" min={1} max={10} value={f.get_qty} onChange={(e) => set("get_qty", e.target.value)} /></Field>
              </div>
            )}
            {k === "time_based" && (
              <div className="grid grid-cols-2 gap-4">
                <Field label="From (daily)" htmlFor="of-from"><Input id="of-from" type="time" value={f.time_from} onChange={(e) => set("time_from", e.target.value)} /></Field>
                <Field label="Until" htmlFor="of-to"><Input id="of-to" type="time" value={f.time_to} onChange={(e) => set("time_to", e.target.value)} /></Field>
              </div>
            )}
            {(k === "bogo" || k === "combo") && (
              <div>
                <p className="mb-2 text-sm font-semibold">{k === "combo" ? "Dishes in the combo" : "Applies to"} <span className="font-normal text-muted-foreground">({f.item_ids.length} selected)</span></p>
                {admin && rid === "all" ? <p className="text-sm text-muted-foreground">Pick a single restaurant above to choose its dishes.</p> : menu.isLoading ? <div className="skeleton h-24 rounded-xl" /> : dishList.length === 0 ? <p className="text-sm text-muted-foreground">{admin ? "This restaurant has no dishes yet." : "Add dishes to your menu first."}</p> : (
                  <div className="grid max-h-48 gap-1 overflow-y-auto rounded-xl border p-2 sm:grid-cols-2">
                    {dishList.map((d) => (
                      <label key={d.id} className={cn("flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition", f.item_ids.includes(d.id) ? "bg-primary-soft font-semibold" : "hover:bg-accent")}>
                        <input type="checkbox" className="accent-[hsl(var(--primary))]" checked={f.item_ids.includes(d.id)} onChange={() => set("item_ids", f.item_ids.includes(d.id) ? f.item_ids.filter((x) => x !== d.id) : [...f.item_ids, d.id])} /> <span className="truncate">{d.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Starts" htmlFor="of-start" hint="Leave empty to start now"><Input id="of-start" type="datetime-local" value={f.starts_at} onChange={(e) => set("starts_at", e.target.value)} /></Field>
              <Field label="Ends" htmlFor="of-end" hint="Leave empty for no end date"><Input id="of-end" type="datetime-local" value={f.expires_at} onChange={(e) => set("expires_at", e.target.value)} /></Field>
            </div>
            <label className="flex items-center justify-between gap-3 text-sm font-medium">Active <Switch checked={f.is_active} onCheckedChange={(v) => set("is_active", v)} /></label>
            {err && <p role="alert" className="rounded-lg bg-destructive/10 p-2.5 text-sm font-medium text-destructive">{err}</p>}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
            <Button type="submit" loading={save.isPending}>{offer ? "Save offer" : "Create offer"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------------------------------ coupon dialog */
export function CouponDialog({ open, onClose, coupon, cfg }: { open: boolean; onClose: () => void; coupon: Coupon | null; cfg: PromoCfg }) {
  const qc = useQueryClient();
  const admin = !!cfg.admin;
  const blank = { code: "", title: "", description: "", kind: "flat" as CouponKind, value: "", min_order: "", max_discount: "", first_order_only: false, usage_limit: "", per_user_limit: "1", starts_at: "", expires_at: "", is_active: true, is_public: true };
  const [f, setF] = React.useState(blank);
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!open) return;
    setErr(null);
    setF(coupon ? { code: coupon.code, title: coupon.title, description: coupon.description, kind: coupon.kind, value: coupon.value ? String(coupon.value) : "", min_order: coupon.min_order ? String(coupon.min_order) : "", max_discount: coupon.max_discount ? String(coupon.max_discount) : "", first_order_only: coupon.first_order_only, usage_limit: coupon.usage_limit ? String(coupon.usage_limit) : "", per_user_limit: String(coupon.per_user_limit), starts_at: toLocalInput(coupon.starts_at), expires_at: toLocalInput(coupon.expires_at), is_active: coupon.is_active, is_public: coupon.is_public } : blank);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, coupon]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const validate = () => {
    if (!/^[A-Za-z0-9]{3,20}$/.test(f.code)) return "Code must be 3–20 letters or digits, no spaces.";
    const v = Number(f.value);
    if (f.kind === "percent" && !(v >= 1 && v <= 90)) return "Percentage must be between 1 and 90.";
    if (f.kind === "flat" && !(v > 0)) return "Enter the discount amount in ₹.";
    if (f.usage_limit && !(Number(f.usage_limit) >= 1)) return "Usage limit must be at least 1.";
    if (!(Number(f.per_user_limit) >= 1)) return "Per-customer limit must be at least 1.";
    if (f.starts_at && f.expires_at && new Date(f.expires_at) <= new Date(f.starts_at)) return "The end must be after the start.";
    return null;
  };
  const save = useMutation({
    mutationFn: () => {
      const body = {
        code: f.code.trim().toUpperCase(), title: f.title.trim(), description: f.description.trim(), kind: f.kind, value: f.kind === "free_delivery" ? 0 : Number(f.value), min_order: Number(f.min_order || 0), max_discount: f.kind === "percent" && f.max_discount ? Number(f.max_discount) : null,
        first_order_only: f.first_order_only, usage_limit: f.usage_limit ? Number(f.usage_limit) : null, per_user_limit: Number(f.per_user_limit), starts_at: fromLocalInput(f.starts_at), expires_at: fromLocalInput(f.expires_at), is_active: f.is_active, is_public: f.is_public,
      };
      return coupon ? api.put(`${cfg.path}/${coupon.id}`, body) : api.post(cfg.path, body);
    },
    onSuccess: () => { toast.success(coupon ? "Coupon updated." : "Coupon created."); qc.invalidateQueries({ queryKey: cfg.keys }); onClose(); },
    onError: (e) => setErr(errMsg(e)),
  });
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !save.isPending && onClose()}>
      <DialogContent size="lg">
        <form className="flex min-h-0 flex-1 flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); const m = validate(); setErr(m); if (!m) save.mutate(); }}>
          <DialogHeader>
            <DialogTitle>{coupon ? `Edit ${coupon.code}` : "Create a coupon"}</DialogTitle>
            <DialogDescription>{admin ? "Platform coupons work at every restaurant and are paid for by Chaska. " : "Coupons work only at your restaurant. "}Every use is validated on the server — limits can’t be bypassed.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Coupon code" htmlFor="cp-code" required hint={coupon ? "The code can’t be changed after creation." : "Letters and digits only, e.g. WELCOME50"}>
                <Input id="cp-code" value={f.code} maxLength={20} disabled={!!coupon} className="font-mono uppercase" onChange={(e) => set("code", e.target.value.replace(/[^A-Za-z0-9]/g, "").toUpperCase())} />
              </Field>
              <Field label="Type" htmlFor="cp-kind"><Pick id="cp-kind" value={f.kind} onChange={(v) => set("kind", v as CouponKind)} options={[{ value: "flat", label: "Flat ₹ off" }, { value: "percent", label: "Percentage off" }, { value: "free_delivery", label: "Free delivery" }]} /></Field>
            </div>
            <Field label="Title" htmlFor="cp-title" hint="Shown to customers. Defaults to the code."><Input id="cp-title" maxLength={120} value={f.title} onChange={(e) => set("title", e.target.value)} /></Field>
            <Field label="Description" htmlFor="cp-desc"><Textarea id="cp-desc" rows={2} maxLength={300} value={f.description} onChange={(e) => set("description", e.target.value)} /></Field>
            <div className="grid gap-4 sm:grid-cols-3">
              {f.kind !== "free_delivery" && <Field label={f.kind === "percent" ? "Discount (%)" : "Discount (₹)"} htmlFor="cp-val" required><Input id="cp-val" type="number" min={1} step="any" value={f.value} onChange={(e) => set("value", e.target.value)} /></Field>}
              {f.kind === "percent" && <Field label="Max discount (₹)" htmlFor="cp-max"><Input id="cp-max" type="number" min={1} value={f.max_discount} onChange={(e) => set("max_discount", e.target.value)} /></Field>}
              <Field label="Minimum order (₹)" htmlFor="cp-min"><Input id="cp-min" type="number" min={0} value={f.min_order} onChange={(e) => set("min_order", e.target.value)} /></Field>
              <Field label="Total uses" htmlFor="cp-lim" hint="Empty = unlimited"><Input id="cp-lim" type="number" min={1} value={f.usage_limit} onChange={(e) => set("usage_limit", e.target.value)} /></Field>
              <Field label="Uses per customer" htmlFor="cp-per"><Input id="cp-per" type="number" min={1} max={50} value={f.per_user_limit} onChange={(e) => set("per_user_limit", e.target.value)} /></Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Starts" htmlFor="cp-start"><Input id="cp-start" type="datetime-local" value={f.starts_at} onChange={(e) => set("starts_at", e.target.value)} /></Field>
              <Field label="Ends" htmlFor="cp-end"><Input id="cp-end" type="datetime-local" value={f.expires_at} onChange={(e) => set("expires_at", e.target.value)} /></Field>
            </div>
            <div className="grid gap-2.5 text-sm font-medium">
              <label className="flex items-center justify-between gap-3">{admin ? "New customers only (first order on Chaska)" : "First order at your restaurant only"} <Switch checked={f.first_order_only} onCheckedChange={(v) => set("first_order_only", v)} /></label>
              <label className="flex items-center justify-between gap-3">Show in customers’ coupon list <Switch checked={f.is_public} onCheckedChange={(v) => set("is_public", v)} /></label>
              <label className="flex items-center justify-between gap-3">Active <Switch checked={f.is_active} onCheckedChange={(v) => set("is_active", v)} /></label>
            </div>
            {err && <p role="alert" className="rounded-lg bg-destructive/10 p-2.5 text-sm font-medium text-destructive">{err}</p>}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
            <Button type="submit" loading={save.isPending}>{coupon ? "Save coupon" : "Create coupon"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

