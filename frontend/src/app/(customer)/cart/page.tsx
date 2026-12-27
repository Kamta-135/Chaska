"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, ChevronRight, Clock, Coins, Lightbulb, MapPin, NotebookPen, Percent, ShoppingBag, Tag, Target, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { FoodArt } from "@/components/common/food-art";
import { VegMark } from "@/components/common/marks";
import { PageHeader } from "@/components/common/page-header";
import { QtyStepper } from "@/components/common/qty-stepper";
import { Chip } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { useConfirm } from "@/components/common/confirm";
import { BillSummary } from "@/components/customer/bill";
import { DishCard } from "@/components/customer/cards";
import { Protected } from "@/components/customer/protected";
import { Rail } from "@/components/customer/rail";
import { errMsg } from "@/lib/api";
import { useCart, useCartActions, useLocalStorage } from "@/lib/hooks";
import { useLocation } from "@/lib/location";
import type { CartLine } from "@/lib/types";
import { cn, inr, plural } from "@/lib/utils";

function LineRow({ l, busy, onQty, onRemove, onNote }: { l: CartLine; busy: boolean; onQty: (n: number) => void; onRemove: () => void; onNote: (t: string) => void }) {
  const [editing, setEditing] = React.useState(false);
  const [note, setNote] = React.useState(l.instructions ?? "");
  const detail = [l.variant?.name, ...l.addons.map((a) => `+ ${a.name}`), l.spice_customizable && l.spice_level != null ? ["No spice", "Mild", "Medium", "Hot", "Extra hot"][l.spice_level] : ""].filter(Boolean);
  return (
    <li className={cn("flex gap-3 rounded-2xl border bg-card p-3 sm:p-4", (!l.available || l.issue) && "border-destructive/40 bg-destructive/5")}>
      <FoodArt emoji={l.emoji} hue={l.brand_hue} image={l.image_url} size="sm" className="h-16 w-16 sm:h-20 sm:w-20" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 font-bold leading-tight"><VegMark diet={l.is_veg ? "veg" : "non_veg"} /> <span className="truncate">{l.name}</span></p>
            {detail.length > 0 && <p className="mt-0.5 text-xs text-muted-foreground">{detail.join(" · ")}</p>}
            {l.instructions && !editing && <p className="mt-0.5 text-xs italic text-muted-foreground">“{l.instructions}”</p>}
          </div>
          <p className="shrink-0 font-bold tabular-nums">{inr(l.line_total)}</p>
        </div>
        {(!l.available || l.issue) && <p role="alert" className="mt-1 flex items-center gap-1 text-xs font-semibold text-destructive"><AlertTriangle className="h-3.5 w-3.5" /> {l.issue || "No longer available — remove it to continue."}</p>}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <QtyStepper size="sm" value={l.quantity} onChange={onQty} busy={busy} label={l.name} />
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={() => setEditing((v) => !v)} aria-expanded={editing}><NotebookPen /> {l.instructions ? "Edit note" : "Add note"}</Button>
            <Button variant="ghost" size="icon-sm" onClick={onRemove} aria-label={`Remove ${l.name}`} className="text-muted-foreground hover:text-destructive"><Trash2 /></Button>
          </div>
        </div>
        {editing && (
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); onNote(note.trim()); setEditing(false); }}>
            <Input value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} placeholder="e.g. less oil, extra crispy" aria-label={`Cooking note for ${l.name}`} autoFocus />
            <Button type="submit" size="sm">Save</Button>
          </form>
        )}
      </div>
    </li>
  );
}

function CartInner() {
  const router = useRouter();
  const confirm = useConfirm();
  const { loc, openPicker } = useLocation();
  const { data, isLoading, error, refetch } = useCart();
  const actions = useCartActions();
  const [busyLine, setBusyLine] = React.useState<string | null>(null);
  const [code, setCode] = React.useState("");
  const [couponBusy, setCouponBusy] = React.useState(false);
  const [couponErr, setCouponErr] = React.useState<string | null>(null);
  const [tipCustom, setTipCustom] = React.useState("");
  const [coins, setCoins] = React.useState<number | null>(null);
  const [budget, setBudget] = useLocalStorage<number | null>("chaska.budget", null);
  const [notes, setNotes] = React.useState<string | null>(null);

  const q = data?.quote;
  const cart = data?.cart;
  const wrap = async (id: string | null, fn: () => Promise<unknown>) => {
    setBusyLine(id);
    try {
      await fn();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusyLine(null);
    }
  };

  async function applyCoupon(c: string) {
    if (!c.trim()) return;
    setCouponBusy(true);
    setCouponErr(null);
    try {
      await actions.applyCoupon(c.trim().toUpperCase());
      toast.success(`Coupon ${c.trim().toUpperCase()} applied`);
      setCode("");
    } catch (e) {
      setCouponErr(errMsg(e));
    } finally {
      setCouponBusy(false);
    }
  }

  if (isLoading) return <div className="grid gap-4 lg:grid-cols-[1fr_24rem]"><div className="grid gap-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-28 rounded-2xl" />)}</div><div className="skeleton h-80 rounded-2xl" /></div>;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!q || !cart || q.lines.length === 0)
    return <EmptyState emoji="🛒" title="Your cart is empty" description="Add a dish you love — or tell us a budget and we'll build a meal for you." action={{ label: "Browse restaurants", href: "/restaurants" }} className="mt-6" />;

  const r = cart.restaurant;
  const minGap = Math.max(0, q.min_order - q.subtotal);
  const blocked = !!q.blocking_issue || !q.meets_min_order || !q.in_range || !q.restaurant_open || q.lines.some((l) => !l.available);
  const tipPresets = [0, 10, 20, 30, 50];
  const coinVal = coins ?? q.foodcoins.used;
  const overBudget = budget && q.total > budget ? q.total - budget : 0;

  return (
    <div>
      <PageHeader title="Your cart" description={r ? <>from <Link href={`/restaurant/${r.slug}`} className="font-semibold text-primary hover:underline">{r.name}</Link> · {r.area}</> : undefined}
        actions={<Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={async () => { const { ok } = await confirm({ title: "Clear your cart?", description: "All items will be removed.", confirmLabel: "Clear cart", destructive: true }); if (ok) wrap(null, actions.clear); }}><Trash2 /> Clear cart</Button>} />

      <div className="grid gap-5 lg:grid-cols-[1fr_24rem] lg:items-start">
        <div className="grid gap-4">
          <button onClick={() => openPicker(true)} className="flex items-center gap-3 rounded-2xl border bg-card p-3.5 text-left transition hover:border-primary">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-soft text-primary"><MapPin className="h-5 w-5" /></span>
            <span className="min-w-0 flex-1 text-sm"><span className="block font-bold">Delivering to {loc.label}</span><span className="flex items-center gap-1 text-xs text-muted-foreground"><Clock className="h-3 w-3" /> about {q.eta_min} min · {q.distance_km.toFixed(1)} km</span></span>
            <span className="text-sm font-semibold text-primary">Change</span>
          </button>

          {(q.warnings.length > 0 || !q.in_range || !q.restaurant_open || q.blocking_issue) && (
            <ul role="alert" className="grid gap-1.5 rounded-2xl border border-destructive/30 bg-destructive/5 p-3.5 text-sm font-medium text-destructive">
              {!q.in_range && <li className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> This restaurant doesn't deliver that far. Change your address or pick a closer restaurant.</li>}
              {!q.restaurant_open && <li className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {r?.name} is closed right now.</li>}
              {q.blocking_issue && <li className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {q.blocking_issue}</li>}
              {q.warnings.map((w) => <li key={w} className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {w}</li>)}
            </ul>
          )}
          {!q.meets_min_order && <p role="alert" className="rounded-2xl border border-warning/40 bg-warning-soft p-3.5 text-sm font-semibold text-warning">Add {inr(minGap)} more to reach the {inr(q.min_order)} minimum order.</p>}
          {q.hints.map((h) => <p key={h} className="flex items-center gap-2 rounded-2xl bg-success-soft p-3 text-sm font-semibold text-success"><Lightbulb className="h-4 w-4 shrink-0" /> {h}</p>)}

          <ul className="grid gap-3" aria-label="Cart items">
            {q.lines.map((l) => (
              <LineRow key={l.id} l={l} busy={busyLine === l.id}
                onQty={(n) => wrap(l.id, () => (n <= 0 ? actions.remove(l.id) : actions.setQty(l.id, n)))}
                onRemove={() => wrap(l.id, () => actions.remove(l.id))}
                onNote={(t) => wrap(l.id, () => actions.patchLine(l.id, { instructions: t || null }))} />
            ))}
          </ul>

          <div className="rounded-2xl border bg-card p-4">
            <label htmlFor="kitchen-note" className="mb-1.5 flex items-center gap-2 text-sm font-bold"><NotebookPen className="h-4 w-4 text-primary" /> Note for the restaurant</label>
            <Textarea id="kitchen-note" value={notes ?? cart.instructions ?? ""} onChange={(e) => setNotes(e.target.value.slice(0, 300))} onBlur={() => notes !== null && notes !== (cart.instructions ?? "") && wrap(null, () => actions.setMeta({ instructions: notes.trim() || null }))} placeholder="Allergies, cutlery, anything the kitchen should know" className="min-h-[64px]" />
            <p className="mt-1 text-[11px] text-muted-foreground">Restaurants try to accommodate requests but can't always guarantee them. For allergies, always verify with the restaurant.</p>
          </div>

          {data?.suggestions && data.suggestions.length > 0 && (
            <Rail id="addon" title="Complete your meal" description={`Popular add-ons from ${r?.name}`}>
              {data.suggestions.slice(0, 6).map((d) => <DishCard key={d.id} dish={d} showRestaurant={false} />)}
            </Rail>
          )}
        </div>

        <aside className="grid gap-4 lg:sticky lg:top-20">
          {/* Coupon + offers */}
          <section className="rounded-2xl border bg-card p-4" aria-label="Offers and coupons">
            <h2 className="mb-3 flex items-center gap-2 font-bold"><Tag className="h-4 w-4 text-primary" /> Offers & coupons</h2>
            {q.coupon?.valid ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-success/40 bg-success-soft p-3">
                <div className="text-sm"><p className="font-bold text-success">{q.coupon.code} applied</p><p className="text-xs text-muted-foreground">{q.coupon.free_delivery ? "Free delivery" : `You save ${inr(q.coupon.discount)}`}</p></div>
                <Button variant="ghost" size="icon-sm" onClick={() => wrap(null, actions.removeCoupon)} aria-label="Remove coupon"><X /></Button>
              </div>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); applyCoupon(code); }} className="flex gap-2">
                <Input value={code} onChange={(e) => { setCode(e.target.value.toUpperCase()); setCouponErr(null); }} placeholder="Enter coupon code" aria-label="Coupon code" className="uppercase" maxLength={30} aria-invalid={!!couponErr} />
                <Button type="submit" variant="soft" loading={couponBusy} disabled={!code.trim()}>Apply</Button>
              </form>
            )}
            {couponErr && <p role="alert" className="mt-2 text-xs font-medium text-destructive">{couponErr}</p>}
            {q.coupon && !q.coupon.valid && <p role="alert" className="mt-2 text-xs font-medium text-destructive">{q.coupon.message}</p>}
            <Link href="/offers" className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">Browse all coupons <ChevronRight className="h-3 w-3" /></Link>
            {data?.offers && data.offers.length > 0 && (
              <ul className="mt-3 grid gap-2 border-t pt-3">
                {data.offers.map((o) => (
                  <li key={o.id} className="flex items-start gap-2 text-sm">
                    <Percent className={cn("mt-0.5 h-4 w-4 shrink-0", o.eligible ? "text-success" : "text-muted-foreground")} />
                    <span className="min-w-0">
                      <span className="block font-semibold">{o.title} <span className="font-normal text-muted-foreground">· {o.headline}</span></span>
                      <span className={cn("block text-xs", o.eligible ? "font-semibold text-success" : "text-muted-foreground")}>{o.eligible ? (q.offer?.id === o.id ? `Applied · saves ${inr(o.discount)}` : `Eligible · would save ${inr(o.discount)}`) : o.reason || "Not eligible for this cart"}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* FoodCoins */}
          {q.foodcoins.available > 0 && (
            <section className="rounded-2xl border bg-card p-4" aria-label="FoodCoins">
              <h2 className="mb-1 flex items-center gap-2 font-bold"><Coins className="h-4 w-4 text-warning" /> Use FoodCoins</h2>
              <p className="text-xs text-muted-foreground">You have {q.foodcoins.available} coins. 1 coin = ₹1, up to {q.foodcoins.max_usable} on this order.</p>
              <div className="mt-3 flex items-center gap-3">
                <Slider value={[coinVal]} min={0} max={Math.max(q.foodcoins.max_usable, 1)} step={1} disabled={q.foodcoins.max_usable === 0} onValueChange={(v) => setCoins(v[0])} onValueCommit={(v) => wrap(null, () => actions.setMeta({ coins: v[0] })).then(() => setCoins(null))} aria-label="FoodCoins to use" />
                <span className="w-14 text-right text-sm font-bold tabular-nums">{coinVal}</span>
              </div>
              {q.foodcoins.will_earn > 0 && <p className="mt-2 text-xs font-semibold text-success">You'll earn {q.foodcoins.will_earn} FoodCoins when this order is delivered.</p>}
            </section>
          )}

          {/* Tip */}
          <section className="rounded-2xl border bg-card p-4" aria-label="Tip">
            <h2 className="mb-2 font-bold">Tip your rider <span className="text-xs font-normal text-muted-foreground">(optional)</span></h2>
            <div className="flex flex-wrap gap-2">
              {tipPresets.map((t) => <Chip key={t} active={q.tip === t && !tipCustom} onClick={() => { setTipCustom(""); wrap(null, () => actions.setMeta({ tip: t })); }}>{t === 0 ? "No tip" : inr(t)}</Chip>)}
              <input inputMode="numeric" value={tipCustom} onChange={(e) => setTipCustom(e.target.value.replace(/\D/g, "").slice(0, 3))} onBlur={() => tipCustom && wrap(null, () => actions.setMeta({ tip: Number(tipCustom) }))} placeholder="Other" aria-label="Custom tip in rupees" className="h-8 w-20 rounded-full border border-input bg-background px-3 text-xs outline-none focus:border-primary" />
            </div>
          </section>

          {/* Budget check */}
          <section className="rounded-2xl border bg-card p-4" aria-label="Budget check">
            <h2 className="mb-2 flex items-center gap-2 font-bold"><Target className="h-4 w-4 text-primary" /> Budget check</h2>
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">My budget</span>
              <span className="text-muted-foreground">₹</span>
              <input type="number" inputMode="numeric" min={0} value={budget ?? ""} onChange={(e) => setBudget(e.target.value ? Number(e.target.value) : null)} placeholder="e.g. 300" className="h-8 w-24 rounded-lg border border-input bg-background px-2 text-right tabular-nums outline-none focus:border-primary" aria-label="Your budget in rupees" />
            </label>
            {budget ? (
              <p className={cn("mt-2 rounded-lg px-3 py-2 text-sm font-semibold", overBudget ? "bg-destructive/10 text-destructive" : "bg-success-soft text-success")}>
                {overBudget ? `${inr(overBudget)} over budget — total payable is ${inr(q.total)}. Try removing an item or a smaller size.` : `Within budget — ${inr(budget - q.total)} to spare on a total payable of ${inr(q.total)}.`}
              </p>
            ) : <p className="mt-2 text-xs text-muted-foreground">Set a budget and we'll check the total payable (delivery, taxes and all) against it.</p>}
          </section>

          <BillSummary q={q} />

          <Button size="lg" className="w-full" disabled={blocked} onClick={() => router.push("/checkout")}>
            Proceed to checkout · {inr(q.total, { always2: q.total % 1 !== 0 })} <ArrowRight />
          </Button>
          {blocked && <p className="text-center text-xs text-muted-foreground">Resolve the items highlighted above to continue.</p>}
          <p className="text-center text-xs text-muted-foreground"><ShoppingBag className="mr-1 inline h-3 w-3" />{plural(q.item_count, "item")} · Always verify ingredients with the restaurant.</p>
        </aside>
      </div>
    </div>
  );
}

export default function CartPage() {
  return (
    <Protected>
      <CartInner />
    </Protected>
  );
}
