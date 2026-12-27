"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, Briefcase, Building2, CreditCard, Home, Lock, MapPin, Plus, ShieldCheck, Smartphone, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState, ErrorState } from "@/components/common/states";
import { Field } from "@/components/common/page-header";
import { AddressForm, addressErrors, emptyAddress, toPayload, validateAddress, type AddressValues } from "@/components/customer/address-form";
import { BillSummary } from "@/components/customer/bill";
import { PaymentSheet, type OnlinePaymentInfo, type PaymentResult } from "@/components/customer/payment-sheet";
import { Protected } from "@/components/customer/protected";
import { FoodArt } from "@/components/common/food-art";
import { VegMark } from "@/components/common/marks";
import { api, ApiError, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useConfig, useCart } from "@/lib/hooks";
import { useLocation } from "@/lib/location";
import type { Address, Order } from "@/lib/types";
import { cn, inr } from "@/lib/utils";

const METHODS = [
  { id: "upi", label: "UPI", sub: "Google Pay, PhonePe, Paytm, BHIM", icon: Smartphone },
  { id: "card", label: "Credit / debit card", sub: "Visa, Mastercard, RuPay, Amex", icon: CreditCard },
  { id: "netbanking", label: "Net banking", sub: "All major Indian banks", icon: Building2 },
  { id: "wallet", label: "Chaska wallet", sub: "Pay from your wallet balance", icon: Wallet },
  { id: "cod", label: "Cash on delivery", sub: "Pay in cash to the rider (up to ₹5,000)", icon: Banknote },
] as const;

const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

interface Placed { order: Order; payment: { kind: "cod" | "wallet" } | OnlinePaymentInfo }

function CheckoutInner() {
  const router = useRouter();
  const qc = useQueryClient();
  const { user, refresh } = useAuth();
  const { loc, setLoc } = useLocation();
  const { data: cfg } = useConfig();
  const cart = useCart();
  const addrQ = useQuery({ queryKey: ["addresses"], queryFn: () => api.get<{ items: Address[] }>("/me/addresses") });
  const [sel, setSel] = React.useState<string | null>(null); // address id | "new"
  const [form, setForm] = React.useState<AddressValues>(() => emptyAddress(loc, user?.full_name, user?.phone ?? ""));
  const [saveAddr, setSaveAddr] = React.useState(true);
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const [phone, setPhone] = React.useState(user?.phone ?? "");
  const [instr, setInstr] = React.useState("");
  const [method, setMethod] = React.useState<(typeof METHODS)[number]["id"]>("upi");
  const [busy, setBusy] = React.useState(false);
  const [formErr, setFormErr] = React.useState<string | null>(null);
  const [pay, setPay] = React.useState<{ info: OnlinePaymentInfo; order: Order } | null>(null);
  const idem = React.useRef(newKey());

  const addrs = addrQ.data?.items ?? [];
  // initial selection once addresses load
  React.useEffect(() => {
    if (!addrQ.isSuccess || sel !== null) return;
    const pick = addrs.find((a) => a.id === loc.addressId) ?? addrs.find((a) => a.is_default) ?? addrs[0];
    setSel(pick ? pick.id : "new");
    if (pick) setLoc({ lat: pick.lat, lng: pick.lng, label: pick.area || pick.line1, city: pick.city, addressId: pick.id });
  }, [addrQ.isSuccess]); // eslint-disable-line react-hooks/exhaustive-deps

  const chooseSaved = (a: Address) => {
    setSel(a.id);
    setLoc({ lat: a.lat, lng: a.lng, label: a.area || a.line1, city: a.city, addressId: a.id });
  };
  // keep the quoted delivery fee in step with a not-yet-saved address
  React.useEffect(() => {
    if (sel === "new") setLoc({ lat: form.lat, lng: form.lng, label: form.area || "New address", city: form.city, addressId: null });
  }, [sel, form.lat, form.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const q = cart.data?.quote;
  const r = cart.data?.cart.restaurant;
  const wallet = user?.wallet_balance ?? 0;
  const walletShort = !!q && method === "wallet" && wallet < q.total;
  const codTooBig = !!q && method === "cod" && q.total > 5000;

  async function place() {
    if (!q) return;
    const e: Record<string, string> = {};
    const chosen = addrs.find((a) => a.id === sel);
    if (sel === "new") Object.assign(e, validateAddress(form, false));
    const ph = phone.replace(/\D/g, "").slice(-10);
    if (!/^[6-9]\d{9}$/.test(ph)) e.phone = "Enter a valid 10-digit mobile number the rider can call.";
    if (!sel) e.address = "Choose a delivery address.";
    setErrs(e);
    setFormErr(null);
    if (Object.keys(e).length) return void window.scrollTo({ top: 0, behavior: "smooth" });
    if (walletShort) return void toast.error("Your wallet balance is too low. Top up or choose another method.");

    setBusy(true);
    try {
      const body: Record<string, unknown> = { payment_method: method, contact_phone: ph, contact_name: (sel === "new" ? form.contact_name : chosen?.contact_name) || user?.full_name, delivery_instructions: instr.trim() || undefined };
      if (sel === "new") {
        body.address = { ...toPayload({ ...form, contact_phone: ph }) };
        body.save_address = saveAddr;
      } else body.address_id = sel;
      const res = await api.post<Placed>("/orders", body, undefined, { "Idempotency-Key": idem.current });
      qc.invalidateQueries({ queryKey: ["cart"] });
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["addresses"] });
      refresh().catch(() => undefined);
      if (res.payment.kind === "online") setPay({ info: res.payment as OnlinePaymentInfo, order: res.order });
      else {
        idem.current = newKey();
        toast.success("Order placed!");
        router.replace(`/orders/${res.order.id}?placed=1`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) setErrs({ ...addressErrors(err) });
      setFormErr(errMsg(err));
      window.scrollTo({ top: 0, behavior: "smooth" });
      if (err instanceof ApiError && ["cart_empty", "restaurant_closed"].includes(err.code)) qc.invalidateQueries({ queryKey: ["cart"] });
    } finally {
      setBusy(false);
    }
  }

  const onPaid = React.useCallback(
    (r: PaymentResult) => {
      const id = pay?.order.id ?? r.order?.id;
      setPay(null);
      idem.current = newKey();
      qc.invalidateQueries({ queryKey: ["orders"] });
      if (r.ok) toast.success("Payment successful — order placed!");
      else toast.error(r.message || "Payment didn't go through");
      if (id) router.replace(`/orders/${id}${r.ok ? "?placed=1" : ""}`);
    },
    [pay, router, qc],
  );

  if (cart.isLoading || addrQ.isLoading) return <div className="grid gap-4 lg:grid-cols-[1fr_24rem]"><div className="skeleton h-96 rounded-2xl" /><div className="skeleton h-80 rounded-2xl" /></div>;
  if (cart.error) return <ErrorState error={cart.error} onRetry={() => cart.refetch()} />;
  if (!q || !r || q.lines.length === 0) return <EmptyState emoji="🛒" title="Nothing to check out" description="Your cart is empty." action={{ label: "Browse restaurants", href: "/restaurants" }} />;
  const blocked = !!q.blocking_issue || !q.meets_min_order || !q.in_range || !q.restaurant_open || q.lines.some((l) => !l.available);

  return (
    <div>
      <PageHeader title="Checkout" description={<>Ordering from <Link href={`/restaurant/${r.slug}`} className="font-semibold text-primary hover:underline">{r.name}</Link></>} />
      {formErr && <p role="alert" className="mb-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm font-semibold text-destructive">{formErr}</p>}
      <div className="grid gap-5 lg:grid-cols-[1fr_24rem] lg:items-start">
        <div className="grid gap-5">
          {/* Address */}
          <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-labelledby="addr-h">
            <h2 id="addr-h" className="mb-3 flex items-center gap-2 font-bold"><MapPin className="h-4 w-4 text-primary" /> Delivery address</h2>
            {errs.address && <p role="alert" className="mb-2 text-xs font-medium text-destructive">{errs.address}</p>}
            <div role="radiogroup" aria-label="Saved addresses" className="grid gap-2 sm:grid-cols-2">
              {addrs.map((a) => {
                const Icon = a.label === "home" ? Home : a.label === "work" ? Briefcase : MapPin;
                return (
                  <button key={a.id} type="button" role="radio" aria-checked={sel === a.id} onClick={() => chooseSaved(a)} className={cn("flex items-start gap-3 rounded-xl border p-3 text-left transition", sel === a.id ? "border-primary bg-primary-soft" : "hover:bg-accent/50")}>
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span className="min-w-0 text-sm"><span className="block font-bold capitalize">{a.label}{a.is_default && <span className="ml-1.5 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-bold uppercase text-muted-foreground">Default</span>}</span><span className="block text-muted-foreground">{[a.line1, a.line2, a.landmark, a.area, a.city, a.pincode].filter(Boolean).join(", ")}</span></span>
                  </button>
                );
              })}
              <button type="button" role="radio" aria-checked={sel === "new"} onClick={() => setSel("new")} className={cn("flex items-center gap-3 rounded-xl border border-dashed p-3 text-left text-sm font-semibold transition", sel === "new" ? "border-primary bg-primary-soft text-primary" : "hover:bg-accent/50")}><Plus className="h-4 w-4" /> Deliver to a new address</button>
            </div>
            {sel === "new" && (
              <div className="mt-4 border-t pt-4">
                <AddressForm value={form} onChange={setForm} errors={errs} needPhone={false} showDefault={false} />
                <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={saveAddr} onChange={(e) => setSaveAddr(e.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" /> Save this address for next time</label>
              </div>
            )}
          </section>

          {/* Contact + notes */}
          <section className="grid gap-4 rounded-2xl border bg-card p-4 sm:p-5" aria-labelledby="contact-h">
            <h2 id="contact-h" className="font-bold">Contact & delivery notes</h2>
            <Field label="Mobile number for the rider" htmlFor="c-phone" error={errs.phone} required hint="Shared only with your delivery partner during this order.">
              <div className="flex gap-2"><span className="flex h-10 items-center rounded-lg border bg-muted px-3 text-sm font-semibold">+91</span>
                <input id="c-phone" type="tel" inputMode="numeric" maxLength={10} value={phone.replace(/^\+?91/, "")} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))} aria-invalid={!!errs.phone} className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none focus:border-primary aria-[invalid=true]:border-destructive" /></div>
            </Field>
            <Field label="Delivery instructions" htmlFor="c-instr" hint="e.g. “Ring the bell twice”, “Leave with the guard”.">
              <Textarea id="c-instr" value={instr} onChange={(e) => setInstr(e.target.value.slice(0, 300))} className="min-h-[64px]" />
            </Field>
          </section>

          {/* Payment */}
          <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-labelledby="pay-h">
            <h2 id="pay-h" className="mb-3 flex items-center gap-2 font-bold"><Lock className="h-4 w-4 text-primary" /> Payment method</h2>
            <div role="radiogroup" aria-label="Payment method" className="grid gap-2">
              {METHODS.map((m) => {
                const disabled = m.id === "wallet" && wallet <= 0;
                return (
                  <button key={m.id} type="button" role="radio" aria-checked={method === m.id} disabled={disabled} onClick={() => setMethod(m.id)} className={cn("flex items-center gap-3 rounded-xl border p-3 text-left transition disabled:opacity-50", method === m.id ? "border-primary bg-primary-soft" : "hover:bg-accent/50")}>
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-card text-primary shadow-sm"><m.icon className="h-5 w-5" /></span>
                    <span className="min-w-0 flex-1 text-sm"><span className="block font-bold">{m.label}{m.id === "wallet" && <span className="ml-2 font-normal text-muted-foreground">Balance {inr(wallet)}</span>}</span><span className="block text-xs text-muted-foreground">{m.sub}</span></span>
                    <span className={cn("h-4 w-4 rounded-full border-2", method === m.id ? "border-primary bg-primary shadow-[inset_0_0_0_2px_hsl(var(--card))]" : "border-input")} aria-hidden />
                  </button>
                );
              })}
            </div>
            {walletShort && <p role="alert" className="mt-2 text-xs font-medium text-destructive">Wallet balance {inr(wallet)} is less than {inr(q.total)}. <Link href="/payments" className="underline">Top up</Link> or choose another method.</p>}
            {codTooBig && <p role="alert" className="mt-2 text-xs font-medium text-destructive">Cash on delivery is limited to ₹5,000. Choose an online method.</p>}
            {cfg?.payments.provider === "mock" && method !== "cod" && method !== "wallet" && <p className="mt-3 rounded-lg bg-mango-soft px-3 py-2 text-xs font-medium text-warning">Demo mode: you'll see a simulated payment window — no real money moves.</p>}
            <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5" /> Payments are processed by our PCI-DSS compliant gateway. Chaska never sees or stores your card details.</p>
          </section>
        </div>

        <aside className="grid gap-4 lg:sticky lg:top-20">
          <section className="rounded-2xl border bg-card p-4" aria-label="Order summary">
            <h2 className="mb-3 font-bold">Order summary</h2>
            <ul className="grid gap-2.5">
              {q.lines.map((l) => (
                <li key={l.id} className="flex items-center gap-2.5 text-sm">
                  <FoodArt emoji={l.emoji} hue={l.brand_hue} image={l.image_url} size="xs" className="h-9 w-9 rounded-lg" />
                  <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5 truncate font-medium"><VegMark diet={l.is_veg ? "veg" : "non_veg"} /> {l.quantity}× {l.name}</span>{l.variant && <span className="block text-xs text-muted-foreground">{l.variant.name}</span>}</span>
                  <span className="tabular-nums">{inr(l.line_total)}</span>
                </li>
              ))}
            </ul>
            <Link href="/cart" className="mt-3 inline-block text-xs font-semibold text-primary hover:underline">Edit cart</Link>
          </section>
          <BillSummary q={q} />
          <Button size="lg" className="w-full" loading={busy} disabled={blocked || walletShort || codTooBig} onClick={place}>
            {method === "cod" ? `Place order · ${inr(q.total)} on delivery` : method === "wallet" ? `Pay ${inr(q.total)} from wallet` : `Pay ${inr(q.total)} & place order`}
          </Button>
          {blocked && <p role="alert" className="text-center text-xs font-medium text-destructive">{q.blocking_issue || "Your cart needs attention before you can order."} <Link href="/cart" className="underline">Go to cart</Link></p>}
          <p className="text-center text-xs text-muted-foreground">By placing this order you agree to our <Link href="/help#terms" className="underline">terms</Link>. You can cancel until the restaurant starts preparing your food.</p>
        </aside>
      </div>

      <PaymentSheet open={!!pay} info={pay?.info ?? null} onClose={() => undefined} onResult={onPaid} description={`Order ${pay?.order.order_number ?? ""}`} prefill={{ name: user?.full_name, email: user?.email, contact: phone }} />
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <Protected>
      <CheckoutInner />
    </Protected>
  );
}
