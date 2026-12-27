"use client";
import * as React from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Banknote, Building2, Check, Clock, Copy, CreditCard, Lock, LogOut, MessageCircle, Plus, Search, Share2, ShieldCheck, Smartphone, Trash2, Users, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { useConfirm } from "@/components/common/confirm";
import { FoodArt } from "@/components/common/food-art";
import { VegMark } from "@/components/common/marks";
import { Field } from "@/components/common/page-header";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState, PageLoader } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { AddressForm, addressErrors, emptyAddress, toPayload, validateAddress, type AddressValues } from "@/components/customer/address-form";
import { useDishSheet } from "@/components/customer/dish-sheet";
import { PaymentSheet, type OnlinePaymentInfo, type PaymentResult } from "@/components/customer/payment-sheet";
import { api, ApiError, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useNow } from "@/lib/hooks";
import { useLocation } from "@/lib/location";
import { useChannel } from "@/lib/realtime";
import type { Address, Dish, Group, GroupMember, Order, Restaurant } from "@/lib/types";
import { cn, inr, plural } from "@/lib/utils";

type Payload = { group: Group };
interface MenuPayload { restaurant: Restaurant; sections: { id: string; name: string; items: Dish[] }[] }

const FLOW = [
  { key: "open", label: "Adding dishes", match: ["waiting", "ordering"] },
  { key: "locked", label: "Locked", match: ["locked"] },
  { key: "placed", label: "Placed", match: ["placed"] },
  { key: "accepted", label: "Accepted", match: ["accepted"] },
  { key: "preparing", label: "Preparing", match: ["preparing"] },
  { key: "out_for_delivery", label: "On the way", match: ["out_for_delivery"] },
  { key: "delivered", label: "Delivered", match: ["delivered"] },
];

const METHODS = [
  { id: "upi", label: "UPI", icon: Smartphone },
  { id: "card", label: "Card", icon: CreditCard },
  { id: "netbanking", label: "Net banking", icon: Building2 },
  { id: "wallet", label: "Wallet", icon: Wallet },
  { id: "cod", label: "Cash on delivery", icon: Banknote },
] as const;
type MethodId = (typeof METHODS)[number]["id"];

const clock = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}:${String(sec).padStart(2, "0")}`;
};

/* ------------------------------------------------------------------------------------------------ pieces */
function FlowStepper({ status }: { status: string }) {
  if (status === "cancelled") return <p className="rounded-xl bg-destructive/10 px-4 py-3 text-sm font-semibold text-destructive">This group order was cancelled.</p>;
  const idx = Math.max(0, FLOW.findIndex((f) => f.match.includes(status)));
  return (
    <ol className="flex gap-1 overflow-x-auto no-scrollbar" aria-label="Group order progress">
      {FLOW.map((f, i) => (
        <li key={f.key} className="flex min-w-[4.5rem] flex-1 flex-col items-center gap-1 text-center" aria-current={i === idx ? "step" : undefined}>
          <span className={cn("flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition", i < idx ? "bg-success text-success-foreground" : i === idx ? "bg-primary text-primary-foreground ring-4 ring-primary/20" : "bg-muted text-muted-foreground")}>{i < idx ? <Check className="h-4 w-4" /> : i + 1}</span>
          <span className={cn("text-[11px] font-semibold leading-tight", i === idx ? "text-foreground" : "text-muted-foreground")}>{f.label}</span>
        </li>
      ))}
    </ol>
  );
}

function InviteCard({ g }: { g: Group }) {
  const [copied, setCopied] = React.useState(false);
  const link = typeof window !== "undefined" ? `${window.location.origin}${g.share_path}` : g.share_path;
  const text = `Join my Chaska group order “${g.title}” from ${g.restaurant.name} — add your dishes here: ${link}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); toast.success("Invite link copied"); setTimeout(() => setCopied(false), 1800); } catch { toast.info(`Share this link: ${link}`); }
  };
  const share = async () => {
    if (typeof navigator !== "undefined" && "share" in navigator) { try { await navigator.share({ title: g.title, text, url: link }); return; } catch { /* dismissed */ } }
    await copy();
  };
  return (
    <section aria-label="Invite friends" className="rounded-2xl border bg-card p-4">
      <h2 className="mb-1 flex items-center gap-2 font-bold"><Users className="h-4 w-4 text-primary" /> Invite friends</h2>
      <p className="mb-3 text-sm text-muted-foreground">Anyone with the link can join until ordering closes. Code: <span className="font-mono font-bold tracking-wider text-foreground">{g.code}</span></p>
      <div className="mb-3 truncate rounded-lg border bg-muted/50 px-3 py-2 font-mono text-xs" title={link}>{link}</div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={copy}>{copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy link"}</Button>
        <Button asChild variant="success" size="sm"><a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer"><MessageCircle /> WhatsApp</a></Button>
        <Button size="sm" onClick={share}><Share2 /> Share</Button>
      </div>
    </section>
  );
}

function MemberCard({ m, g, isMe, canRemove, onRemove, removing }: { m: GroupMember; g: Group; isMe: boolean; canRemove: boolean; onRemove: (id: string) => void; removing: string | null }) {
  return (
    <li className={cn("rounded-2xl border bg-card p-4", isMe && "border-primary/40")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-bold">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-soft text-sm text-primary" aria-hidden>{m.name.slice(0, 1).toUpperCase()}</span>
          {m.name}{isMe && <span className="text-xs font-semibold text-primary">(you)</span>}
          {m.is_organizer && <span className="rounded-full bg-mango-soft px-2 py-0.5 text-[10px] font-bold uppercase text-warning">Organiser</span>}
        </p>
        <p className="text-sm tabular-nums"><span className="text-muted-foreground">Dishes </span><span className="font-bold">{inr(m.food_total)}</span></p>
      </div>
      {m.items.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{isMe ? "You haven't picked anything yet." : "Hasn't picked anything yet."}</p>
      ) : (
        <ul className="mt-3 grid gap-2">
          {m.items.map((it: any) => (
            <li key={it.id} className="flex items-center gap-2.5 text-sm">
              <VegMark diet={it.is_veg ? "veg" : "non_veg"} />
              <span className="min-w-0 flex-1">
                <span className="block truncate"><span className="font-semibold">{it.quantity}×</span> {it.name}{it.variant ? <span className="text-muted-foreground"> · {it.variant.name}</span> : null}</span>
                {(it.addons?.length > 0 || it.instructions) && <span className="block truncate text-xs text-muted-foreground">{[...(it.addons ?? []).map((a: any) => a.name), it.instructions].filter(Boolean).join(" · ")}</span>}
                {it.issue && <span className="block text-xs font-medium text-destructive">{it.issue}</span>}
                {!it.available && !it.issue && <span className="block text-xs font-medium text-destructive">No longer available — remove it to continue.</span>}
              </span>
              <span className="tabular-nums text-muted-foreground">{inr(it.line_total)}</span>
              {canRemove && <Button variant="ghost" size="icon-sm" aria-label={`Remove ${it.name}`} loading={removing === it.id} onClick={() => onRemove(it.id)}><Trash2 /></Button>}
            </li>
          ))}
        </ul>
      )}
      {g.per_person_budget && m.over_budget ? <p className="mt-2 flex items-center gap-1.5 rounded-lg bg-warning-soft px-3 py-1.5 text-xs font-semibold text-warning"><AlertTriangle className="h-3.5 w-3.5" /> {inr(m.food_total - g.per_person_budget)} over the {inr(g.per_person_budget)} budget</p> : null}
      {m.share > 0 && (
        <div className="mt-3 flex items-center justify-between border-t pt-2.5 text-sm">
          <span className="text-muted-foreground">Their share incl. delivery, taxes &amp; discounts</span>
          <span className="flex items-center gap-2 font-bold tabular-nums">{inr(m.share, { always2: true })}{g.order && g.payment_mode === "individual" && (m.paid ? <span className="rounded-full bg-success-soft px-2 py-0.5 text-[10px] font-bold uppercase text-success">Paid</span> : <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[10px] font-bold uppercase text-warning">Due</span>)}</span>
        </div>
      )}
    </li>
  );
}

function MenuPicker({ g, onAdd }: { g: Group; onAdd: (d: Dish) => void }) {
  const { q: locQ } = useLocation();
  const [term, setTerm] = React.useState("");
  const menu = useQuery({ queryKey: ["gr-menu", g.restaurant.slug], queryFn: () => api.get<MenuPayload>(`/restaurants/${encodeURIComponent(g.restaurant.slug)}`, locQ), staleTime: 60_000 });
  const t = term.trim().toLowerCase();
  const sections = (menu.data?.sections ?? []).map((s) => ({ ...s, items: s.items.filter((d) => !t || `${d.name} ${d.description ?? ""} ${d.cuisine ?? ""}`.toLowerCase().includes(t)) })).filter((s) => s.items.length);
  return (
    <section aria-labelledby="menu-h" className="rounded-2xl border bg-card p-4">
      <h2 id="menu-h" className="mb-3 flex items-center gap-2 font-bold"><Plus className="h-4 w-4 text-primary" /> Pick your dishes</h2>
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder={`Search ${g.restaurant.name}'s menu`} className="pl-9" aria-label="Search menu" />
      </div>
      {menu.isLoading && <div className="grid gap-2">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-16 rounded-xl" />)}</div>}
      {menu.isError && <ErrorState error={menu.error} onRetry={() => menu.refetch()} />}
      {menu.data && sections.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No dishes match “{term}”.</p>}
      <div className="max-h-[32rem] overflow-y-auto pr-1">
        {sections.map((s) => (
          <div key={s.id} className="mb-4 last:mb-0">
            <h3 className="sticky top-0 z-[1] mb-1.5 bg-card py-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">{s.name}</h3>
            <ul className="grid gap-2">
              {s.items.map((d) => (
                <li key={d.id} className="flex items-center gap-3 rounded-xl border p-2.5">
                  <FoodArt emoji={d.emoji} hue={d.brand_hue} image={d.image_url} size="xs" className="h-12 w-12" />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 truncate text-sm font-bold"><VegMark diet={d.is_veg ? "veg" : "non_veg"} /> {d.name}</p>
                    <p className="text-xs tabular-nums text-muted-foreground">{inr(d.price)}{d.customizable ? " · customisable" : ""}</p>
                  </div>
                  <Button size="sm" variant="soft" disabled={!d.is_available} onClick={() => onAdd(d)}>{d.is_available ? <><Plus /> Add</> : "Sold out"}</Button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------ checkout dialog */
function CheckoutDialog({ g, open, onClose, onPlaced }: { g: Group; open: boolean; onClose: () => void; onPlaced: (r: { order: Order; payment: any }) => void }) {
  const { user } = useAuth();
  const { loc } = useLocation();
  const addrQ = useQuery({ queryKey: ["addresses"], queryFn: () => api.get<{ items: Address[] }>("/me/addresses"), enabled: open });
  const addrs = addrQ.data?.items ?? [];
  const [sel, setSel] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<AddressValues>(() => emptyAddress(loc, user?.full_name, user?.phone ?? ""));
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const [phone, setPhone] = React.useState((user?.phone ?? "").replace(/\D/g, "").slice(-10));
  const [instr, setInstr] = React.useState("");
  const [mode, setMode] = React.useState<"organizer" | "individual">("organizer");
  const [method, setMethod] = React.useState<MethodId>("upi");
  const [tip, setTip] = React.useState(0);
  const [coupon, setCoupon] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (sel === null && addrQ.isSuccess) setSel((addrs.find((a) => a.is_default) ?? addrs[0])?.id ?? "new");
  }, [addrQ.isSuccess]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { if (mode === "individual" && method === "cod") setMethod("upi"); }, [mode, method]);

  const place = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = { payment_mode: mode, payment_method: method, contact_phone: phone, contact_name: user?.full_name, delivery_instructions: instr.trim() || undefined, tip, coupon_code: coupon.trim() || undefined };
      if (sel === "new") body.address = toPayload({ ...form, contact_phone: phone });
      else body.address_id = sel;
      return api.post<{ group: Group; order: Order; payment: any }>(`/group-orders/${g.code}/checkout`, body);
    },
    onSuccess: (r) => onPlaced(r),
    onError: (e) => { if (e instanceof ApiError && e.status === 422) setErrs(addressErrors(e)); setErr(errMsg(e)); },
  });
  const submit = () => {
    const e: Record<string, string> = {};
    if (sel === "new") Object.assign(e, validateAddress(form, false));
    if (!/^[6-9]\d{9}$/.test(phone)) e.phone = "Enter a valid 10-digit mobile number the rider can call.";
    if (!sel) e.address = "Choose a delivery address.";
    setErrs(e);
    setErr(null);
    if (Object.keys(e).length) return;
    place.mutate();
  };
  const total = (g.totals?.total ?? 0) + tip;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !place.isPending && onClose()}>
      <DialogContent size="lg" className="max-h-[92vh]">
        <DialogHeader>
          <DialogTitle>Place group order</DialogTitle>
          <DialogDescription>{plural(g.members?.length ?? 0, "person", "people")} · {plural(g.totals?.item_count ?? 0, "item")} · {g.restaurant.name}</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-5 py-4">
          {err && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{err}</p>}
          <section aria-label="Delivery address">
            <h3 className="mb-2 text-sm font-bold">Delivery address</h3>
            {errs.address && <p role="alert" className="mb-1 text-xs font-medium text-destructive">{errs.address}</p>}
            <div role="radiogroup" aria-label="Saved addresses" className="grid gap-2 sm:grid-cols-2">
              {addrs.map((a) => (
                <button key={a.id} type="button" role="radio" aria-checked={sel === a.id} onClick={() => setSel(a.id)} className={cn("rounded-xl border p-3 text-left text-sm transition", sel === a.id ? "border-primary bg-primary-soft" : "hover:bg-accent/50")}>
                  <span className="block font-bold capitalize">{a.label}</span><span className="block text-xs text-muted-foreground">{[a.line1, a.area, a.city].filter(Boolean).join(", ")}</span>
                </button>
              ))}
              <button type="button" role="radio" aria-checked={sel === "new"} onClick={() => setSel("new")} className={cn("flex items-center gap-2 rounded-xl border border-dashed p-3 text-sm font-semibold transition", sel === "new" ? "border-primary bg-primary-soft text-primary" : "hover:bg-accent/50")}><Plus className="h-4 w-4" /> New address</button>
            </div>
            {sel === "new" && <div className="mt-3 border-t pt-3"><AddressForm value={form} onChange={setForm} errors={errs} needPhone={false} showDefault={false} /></div>}
          </section>
          <Field label="Mobile number for the rider" htmlFor="g-phone" error={errs.phone} required>
            <div className="flex gap-2"><span className="flex h-10 items-center rounded-lg border bg-muted px-3 text-sm font-semibold">+91</span><Input id="g-phone" type="tel" inputMode="numeric" maxLength={10} value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))} aria-invalid={!!errs.phone} /></div>
          </Field>
          <Field label="Delivery instructions" htmlFor="g-instr"><Textarea id="g-instr" value={instr} onChange={(e) => setInstr(e.target.value.slice(0, 300))} className="min-h-[56px]" placeholder="e.g. Call when you arrive at the gate" /></Field>
          <section aria-label="How to pay">
            <h3 className="mb-2 text-sm font-bold">Who pays?</h3>
            <Segmented label="Payment mode" value={mode} onChange={setMode} options={[{ value: "organizer", label: "I'll pay for everyone" }, { value: "individual", label: "Everyone pays their share" }]} />
            <p className="mt-2 text-xs text-muted-foreground">{mode === "organizer" ? "You pay the full bill now. Settle up with friends later." : "Each person gets a “Pay my share” button. The restaurant is notified once everyone has paid."}</p>
          </section>
          <section aria-label="Payment method">
            <h3 className="mb-2 text-sm font-bold">{mode === "organizer" ? "Payment method" : "Your own share is paid the same way — pick your method"}</h3>
            <div role="radiogroup" aria-label="Payment method" className="grid gap-2 sm:grid-cols-2">
              {METHODS.filter((m) => mode === "organizer" || m.id !== "cod").map((m) => (
                <button key={m.id} type="button" role="radio" aria-checked={method === m.id} onClick={() => setMethod(m.id)} className={cn("flex items-center gap-2.5 rounded-xl border p-3 text-left text-sm font-semibold transition", method === m.id ? "border-primary bg-primary-soft" : "hover:bg-accent/50")}><m.icon className="h-4 w-4 text-primary" /> {m.label}</button>
              ))}
            </div>
            {method === "wallet" && <p className="mt-2 text-xs text-muted-foreground">Wallet balance {inr(user?.wallet_balance ?? 0)}</p>}
          </section>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Tip for the rider">
              <div className="flex flex-wrap gap-1.5">{[0, 20, 30, 50].map((t) => <button key={t} type="button" aria-pressed={tip === t} onClick={() => setTip(t)} className={cn("rounded-full border px-3 py-1 text-sm font-semibold", tip === t ? "border-primary bg-primary-soft text-primary" : "hover:bg-accent")}>{t === 0 ? "None" : inr(t)}</button>)}</div>
            </Field>
            <Field label="Coupon code" htmlFor="g-coupon"><Input id="g-coupon" value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} placeholder="Optional" maxLength={40} /></Field>
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5" /> Coupons and offers are re-checked on the server when you place the order.</p>
        </DialogBody>
        <DialogFooter className="border-t pt-4">
          <Button variant="outline" onClick={onClose} disabled={place.isPending}>Back</Button>
          <Button loading={place.isPending} onClick={submit}>{mode === "individual" ? "Place order & request shares" : method === "cod" ? `Place order · ${inr(total)} on delivery` : `Pay ${inr(total)} & place order`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------------------------------------ pay-my-share dialog */
function PayShareDialog({ g, share, open, onClose, onOnline, onDone }: { g: Group; share: number; open: boolean; onClose: () => void; onOnline: (i: OnlinePaymentInfo) => void; onDone: () => void }) {
  const { user, refresh } = useAuth();
  const [method, setMethod] = React.useState<Exclude<MethodId, "cod">>("upi");
  const pay = useMutation({
    mutationFn: () => api.post<{ group: Group; payment: { kind: string } & Partial<OnlinePaymentInfo> }>(`/group-orders/${g.code}/pay-share`, { payment_method: method }),
    onSuccess: (r) => {
      if (r.payment.kind === "online") { onClose(); onOnline(r.payment as OnlinePaymentInfo); } else { toast.success("Your share is paid."); refresh().catch(() => undefined); onDone(); onClose(); }
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm">
        <DialogHeader><DialogTitle>Pay your share</DialogTitle><DialogDescription>{inr(share, { always2: true })} for “{g.title}” — your dishes plus your part of delivery, taxes and discounts.</DialogDescription></DialogHeader>
        <div role="radiogroup" aria-label="Payment method" className="grid gap-2">
          {METHODS.filter((m) => m.id !== "cod").map((m) => (
            <button key={m.id} type="button" role="radio" aria-checked={method === m.id} onClick={() => setMethod(m.id as typeof method)} className={cn("flex items-center gap-2.5 rounded-xl border p-3 text-left text-sm font-semibold transition", method === m.id ? "border-primary bg-primary-soft" : "hover:bg-accent/50")}><m.icon className="h-4 w-4 text-primary" /> {m.label}{m.id === "wallet" && <span className="ml-auto text-xs font-normal text-muted-foreground">{inr(user?.wallet_balance ?? 0)}</span>}</button>
          ))}
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={pay.isPending} onClick={() => pay.mutate()}>Pay {inr(share, { always2: true })}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------------------------------------ page */
export default function GroupDetailPage() {
  const { code: raw } = useParams<{ code: string }>();
  const code = String(raw || "").toUpperCase();
  const router = useRouter();
  const path = usePathname();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const dish = useDishSheet();
  const { user, loading } = useAuth();
  const [checkoutOpen, setCheckoutOpen] = React.useState(false);
  const [shareOpen, setShareOpen] = React.useState(false);
  const [pay, setPay] = React.useState<{ info: OnlinePaymentInfo; label: string } | null>(null);
  const [removing, setRemoving] = React.useState<string | null>(null);
  const now = useNow(1000);

  const q = useQuery({ queryKey: ["group", code], queryFn: () => api.get<Payload>(`/group-orders/${encodeURIComponent(code)}`), enabled: !loading, refetchInterval: 8000, retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2 });
  const refetch = React.useCallback(() => { qc.invalidateQueries({ queryKey: ["group", code] }); qc.invalidateQueries({ queryKey: ["groups"] }); }, [qc, code]);
  useChannel(user ? `group:${code}` : null, (m) => { if (m.type === "group_update" && m.code === code) refetch(); });

  const g = q.data?.group;
  const isCustomer = user?.role === "customer";
  const secondsLeft = g ? Math.max(0, g.seconds_left - Math.floor((now - q.dataUpdatedAt) / 1000)) : 0;
  const open = !!g && ["waiting", "ordering"].includes(g.status) && secondsLeft > 0;

  const join = useMutation({ mutationFn: () => api.post<Payload>(`/group-orders/${code}/join`), onSuccess: (r) => { qc.setQueryData(["group", code], r); qc.invalidateQueries({ queryKey: ["groups"] }); toast.success("You're in! Add your dishes."); }, onError: (e) => toast.error(errMsg(e)) });
  const lock = useMutation({ mutationFn: () => api.post<Payload>(`/group-orders/${code}/lock`), onSuccess: (r) => { qc.setQueryData(["group", code], r); toast.success("Ordering closed. Ready to check out."); }, onError: (e) => toast.error(errMsg(e)) });
  const leave = useMutation({ mutationFn: () => api.post(`/group-orders/${code}/leave`), onSuccess: () => { qc.invalidateQueries({ queryKey: ["groups"] }); toast.success("You left the group order."); router.push("/group-order"); }, onError: (e) => toast.error(errMsg(e)) });

  const addItem = async (d: Dish) => {
    dish.open(d, {
      ctaLabel: "Add to group",
      note: `Adding to “${g?.title}” — visible to everyone in the group.`,
      submit: async (payload) => {
        try {
          const r = await api.post<Payload>(`/group-orders/${code}/items`, { food_item_id: payload.food_item_id, quantity: payload.quantity ?? 1, variant_id: payload.variant_id ?? null, addon_ids: payload.addon_ids ?? [], spice_level: payload.spice_level ?? null, instructions: payload.instructions ?? null });
          qc.setQueryData(["group", code], r);
          toast.success(`${d.name} added`);
          return true;
        } catch (e) { toast.error(errMsg(e)); return false; }
      },
    });
  };
  const removeItem = async (id: string) => {
    setRemoving(id);
    try { const r = await api.del<Payload>(`/group-orders/${code}/items/${id}`); qc.setQueryData(["group", code], r); } catch (e) { toast.error(errMsg(e)); } finally { setRemoving(null); }
  };

  const onPlaced = (r: { order: Order; payment: any }) => {
    setCheckoutOpen(false);
    refetch();
    qc.invalidateQueries({ queryKey: ["orders"] });
    if (r.payment.kind === "online") setPay({ info: r.payment as OnlinePaymentInfo, label: `Group order ${r.order.order_number}` });
    else if (r.payment.kind === "split") toast.success("Order created — everyone can now pay their share.");
    else { toast.success("Group order placed!"); router.push(`/orders/${r.order.id}?placed=1`); }
  };
  const onPaid = (r: PaymentResult) => {
    const gid = g?.order?.id;
    setPay(null);
    refetch();
    qc.invalidateQueries({ queryKey: ["orders"] });
    if (r.ok) { toast.success("Payment successful"); if (gid && g?.payment_mode === "organizer") router.push(`/orders/${gid}?placed=1`); } else toast.error(r.message || "Payment didn't go through");
  };
  const askLeave = async () => {
    const { ok } = await confirm({ title: "Leave this group order?", description: "Your dishes will be removed from the group.", confirmLabel: "Leave group", destructive: true });
    if (ok) leave.mutate();
  };

  if (loading || q.isLoading) return <PageLoader label="Opening group order…" />;
  if (q.isError) {
    const nf = q.error instanceof ApiError && q.error.status === 404;
    return nf ? <EmptyState emoji="🔗" title="Group order not found" description="The link may be wrong, or the organiser removed it." action={{ label: "Start your own", href: "/group-order" }} /> : <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  }
  if (!g) return null;

  const isMember = !!g.members && !!g.my_member_id;
  const me = g.members?.find((m) => m.id === g.my_member_id);
  const orderPending = !!g.order && g.order.status === "pending_payment";
  const splitPhase = orderPending && g.payment_mode === "individual";
  const paidCount = g.members?.filter((m) => m.share > 0 && m.paid).length ?? 0;
  const payerCount = g.members?.filter((m) => m.share > 0).length ?? 0;
  const canCheckout = g.is_organizer && !g.order && ["waiting", "ordering", "locked"].includes(g.status) && (g.totals?.item_count ?? 0) > 0;

  return (
    <div className="mx-auto max-w-6xl">
      {/* header */}
      <header className="mb-5 rounded-3xl border bg-[linear-gradient(135deg,hsl(var(--primary)/.10),hsl(var(--mango)/.14))] p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <FoodArt emoji={g.restaurant.emoji} hue={g.restaurant.brand_hue} size="sm" className="h-16 w-16" />
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-widest text-primary">Group order</p>
              <h1 className="font-display text-2xl font-semibold leading-tight sm:text-3xl">{g.title}</h1>
              <p className="text-sm text-muted-foreground"><Link href={`/restaurant/${g.restaurant.slug}`} className="font-semibold text-foreground hover:text-primary">{g.restaurant.name}</Link> · organised by {g.organizer.name}</p>
            </div>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <StatusBadge status={g.status} label={g.status_label} />
            {["waiting", "ordering"].includes(g.status) && (
              <p className={cn("flex items-center gap-1.5 text-sm font-bold tabular-nums", secondsLeft < 300 && secondsLeft > 0 && "text-destructive")} aria-live="off"><Clock className="h-4 w-4" /> {secondsLeft > 0 ? `${clock(secondsLeft)} left to add dishes` : "Ordering time is up"}</p>
            )}
          </div>
        </div>
        {isMember && <div className="mt-5"><FlowStepper status={g.status} /></div>}
      </header>

      {/* not a member yet */}
      {!isMember && (
        <section className="mx-auto max-w-lg rounded-2xl border bg-card p-6 text-center shadow-soft" aria-label="Join this group order">
          <p className="text-5xl" aria-hidden>👋</p>
          <h2 className="mt-2 font-display text-2xl font-semibold">{g.organizer.name} invited you</h2>
          <p className="mt-1 text-sm text-muted-foreground">{plural(g.member_count ?? 0, "person", "people")} already in. Pick what you like from {g.restaurant.name} — the bill is split fairly and delivered together.</p>
          {g.per_person_budget ? <p className="mt-2 text-sm font-semibold">Suggested budget: {inr(g.per_person_budget)} per person</p> : null}
          <div className="mt-5">
            {!user ? (
              <Button asChild size="lg"><Link href={`/login?next=${encodeURIComponent(path || `/group-order/${code}`)}`}>Sign in to join</Link></Button>
            ) : !isCustomer ? (
              <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">Group orders are for customer accounts. Sign in with a customer account to join.</p>
            ) : g.can_join ? (
              <Button size="lg" loading={join.isPending} onClick={() => join.mutate()}><Users /> Join group order</Button>
            ) : (
              <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm font-semibold text-warning">{["waiting", "ordering"].includes(g.status) ? "Ordering time is over for this group." : `This group order is ${g.status_label.toLowerCase()} and no longer accepting people.`}</p>
            )}
          </div>
        </section>
      )}

      {/* member view */}
      {isMember && g.members && (
        <div className="grid gap-5 lg:grid-cols-[1fr_22rem] lg:items-start">
          <div className="grid gap-5">
            {orderPending && g.order && (
              <section className="rounded-2xl border border-warning/40 bg-warning-soft p-4" aria-label="Payment pending">
                <p className="font-bold text-warning">{splitPhase ? `Waiting for everyone's share · ${paidCount}/${payerCount} paid` : "Payment pending"}</p>
                <p className="text-sm text-muted-foreground">{splitPhase ? "The restaurant gets the order as soon as every share is paid." : "Complete the payment to send the order to the restaurant."}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {splitPhase && me && me.share > 0 && !me.paid && <Button onClick={() => setShareOpen(true)}><Wallet /> Pay my share · {inr(me.share, { always2: true })}</Button>}
                  {splitPhase && me?.paid && <span className="inline-flex items-center gap-1.5 rounded-lg bg-success-soft px-3 py-2 text-sm font-semibold text-success"><Check className="h-4 w-4" /> You've paid your share</span>}
                  {!splitPhase && g.is_organizer && <Button asChild><Link href={`/orders/${g.order.id}`}>Complete payment</Link></Button>}
                </div>
              </section>
            )}
            {g.order && !orderPending && (
              <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-success/40 bg-success-soft p-4">
                <div><p className="font-bold text-success">Order #{g.order.number} is {g.status_label.toLowerCase()}</p><p className="text-sm text-muted-foreground">Track the delivery live.</p></div>
                <Button asChild><Link href={`/orders/${g.order.id}`}>Track order</Link></Button>
              </section>
            )}
            {open && <InviteCard g={g} />}
            {g.can_edit && open && <MenuPicker g={g} onAdd={addItem} />}
            {!open && g.status !== "cancelled" && !g.order && ["waiting", "ordering"].includes(g.status) && <p className="rounded-xl bg-muted px-4 py-3 text-sm font-medium">Ordering time is up. {g.is_organizer ? "Continue to checkout to place what's in the group." : "Waiting for the organiser to place the order."}</p>}
            <section aria-labelledby="ppl-h">
              <h2 id="ppl-h" className="mb-3 font-display text-xl font-semibold">Who's ordering ({g.members.length})</h2>
              <ul className="grid gap-3">
                {g.members.map((m) => (
                  <MemberCard key={m.id} m={m} g={g} isMe={m.id === g.my_member_id} canRemove={!!g.can_edit && open && (m.id === g.my_member_id || g.is_organizer)} onRemove={removeItem} removing={removing} />
                ))}
              </ul>
            </section>
          </div>

          <aside className="grid gap-4 lg:sticky lg:top-20" aria-label="Group summary">
            <section className="rounded-2xl border bg-card p-4">
              <h2 className="mb-3 font-bold">Group bill</h2>
              {(g.totals?.item_count ?? 0) === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing added yet. The bill appears as soon as someone picks a dish.</p>
              ) : (
                <dl className="grid gap-1.5 text-sm">
                  <div className="flex justify-between"><dt className="text-muted-foreground">Dishes ({g.totals?.item_count})</dt><dd className="tabular-nums">{inr(g.totals?.food ?? 0, { always2: true })}</dd></div>
                  {!!g.totals?.discount && <div className="flex justify-between text-success"><dt>Discounts</dt><dd className="tabular-nums">− {inr(g.totals.discount, { always2: true })}</dd></div>}
                  <div className="flex justify-between"><dt className="text-muted-foreground">Delivery</dt><dd className="tabular-nums">{g.totals?.delivery_fee ? inr(g.totals.delivery_fee, { always2: true }) : "FREE"}</dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">Taxes &amp; fees</dt><dd className="tabular-nums">{inr(g.totals?.taxes ?? 0, { always2: true })}</dd></div>
                  <div className="mt-1 flex items-baseline justify-between border-t pt-2"><dt className="font-bold">Total</dt><dd className="font-display text-xl font-semibold tabular-nums">{inr(g.totals?.total ?? 0, { always2: true })}</dd></div>
                </dl>
              )}
              {g.members.some((m) => m.share > 0) && (
                <div className="mt-4 border-t pt-3">
                  <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">Fair split</h3>
                  <ul className="grid gap-1 text-sm">
                    {g.members.filter((m) => m.share > 0).map((m) => (
                      <li key={m.id} className="flex justify-between gap-2"><span className="truncate">{m.name}</span><span className="font-semibold tabular-nums">{inr(m.share, { always2: true })}</span></li>
                    ))}
                  </ul>
                  <p className="mt-2 text-[11px] text-muted-foreground">Delivery, taxes and discounts are shared in proportion to what each person ordered.</p>
                </div>
              )}
            </section>

            {g.is_organizer && !g.order && g.status !== "cancelled" && (
              <div className="grid gap-2">
                {open && <Button variant="outline" loading={lock.isPending} disabled={(g.totals?.item_count ?? 0) === 0} onClick={() => lock.mutate()}><Lock /> Close ordering now</Button>}
                <Button size="lg" disabled={!canCheckout} onClick={() => setCheckoutOpen(true)}>Continue to checkout</Button>
                {!canCheckout && <p className="text-center text-xs text-muted-foreground">Add at least one dish to continue.</p>}
              </div>
            )}
            {!g.is_organizer && open && <Button variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" loading={leave.isPending} onClick={askLeave}><LogOut /> Leave group</Button>}
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Only people in this group can see dishes and shares. Always verify ingredients with the restaurant if you have allergies.</p>
          </aside>
        </div>
      )}

      {g && isMember && canCheckout && <CheckoutDialog g={g} open={checkoutOpen} onClose={() => setCheckoutOpen(false)} onPlaced={onPlaced} />}
      {g && splitPhase && me && <PayShareDialog g={g} share={me.share} open={shareOpen} onClose={() => setShareOpen(false)} onOnline={(info) => setPay({ info, label: `Your share of “${g.title}”` })} onDone={refetch} />}
      <PaymentSheet open={!!pay} info={pay?.info ?? null} onClose={() => undefined} onResult={onPaid} description={pay?.label} prefill={{ name: user?.full_name, email: user?.email, contact: user?.phone ?? undefined }} />
    </div>
  );
}
