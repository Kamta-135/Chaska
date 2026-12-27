"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Clock, FileText, Lock, MapPin, Search, ShieldAlert, Upload } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Pick } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ImageUpload } from "@/components/common/image-upload";
import { Field, PageHeader } from "@/components/common/page-header";
import { Chip } from "@/components/common/segmented";
import { StatusBadge } from "@/components/common/status-badge";
import { useRestaurant, useSaveProfile } from "@/components/restaurant/context";
import { api, errMsg } from "@/lib/api";
import { useCuisines, useDebounced } from "@/lib/hooks";
import { cn, formatDate, humanize } from "@/lib/utils";

const TAGS = ["family", "budget", "premium", "late_night", "healthy", "street_food", "cafe", "bakery", "sweets", "biryani_special", "pure_veg", "jain_friendly"];
const EMOJIS = ["🍚", "🍛", "🍕", "🍔", "🥘", "🌮", "🥙", "🍜", "🍰", "🥗", "☕", "🍨", "🥟", "🍢", "🫓", "🍽️"];
const DOC_TYPES = [
  { value: "fssai", label: "FSSAI licence" }, { value: "gst", label: "GST certificate" }, { value: "pan", label: "PAN card" }, { value: "bank_proof", label: "Bank proof (cancelled cheque / passbook)" }, { value: "licence", label: "Shop / trade licence" }, { value: "menu", label: "Menu card" },
];
const MAX_MB = 5;

function Card({ title, description, icon, id, children }: { title: string; description?: string; icon?: React.ReactNode; id?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 rounded-2xl border bg-card p-4 sm:p-5">
      <header className="mb-4 flex items-start gap-3">
        {icon && <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary [&_svg]:h-4 [&_svg]:w-4">{icon}</span>}
        <div><h2 className="font-display text-lg font-semibold">{title}</h2>{description && <p className="text-sm text-muted-foreground">{description}</p>}</div>
      </header>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------------------- documents */
function Documents() {
  const { me, refetch } = useRestaurant();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["rp-docs"], queryFn: () => api.get<{ items: { id: string; doc_type: string; original_name: string; status: string; uploaded_at: string }[]; note: string }>("/restaurant-portal/documents") });
  const [type, setType] = React.useState("fssai");
  const fileRef = React.useRef<HTMLInputElement>(null);
  const up = useMutation({
    mutationFn: (file: File) => { const fd = new FormData(); fd.append("doc_type", type); fd.append("file", file); return api.upload("/restaurant-portal/documents", fd); },
    onSuccess: () => { toast.success("Document uploaded — our team will verify it shortly."); qc.invalidateQueries({ queryKey: ["rp-docs"] }); refetch(); },
    onError: (e) => toast.error(errMsg(e)),
    onSettled: () => { if (fileRef.current) fileRef.current.value = ""; },
  });
  const pick = (f?: File | null) => {
    if (!f) return;
    if (!/^(application\/pdf|image\/(png|jpe?g|webp))$/.test(f.type)) return void toast.error("Upload a PDF, PNG, JPG or WEBP file.");
    if (f.size > MAX_MB * 1024 * 1024) return void toast.error(`That file is over ${MAX_MB} MB.`);
    up.mutate(f);
  };
  return (
    <Card id="documents" title="Verification documents" description="Stored privately — only Chaska’s verification team can open them. Never shared with customers." icon={<Lock />}>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="Document type" htmlFor="doc-type"><Pick id="doc-type" value={type} onChange={setType} options={DOC_TYPES} /></Field>
        <>
          <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="sr-only" aria-label="Choose document file" onChange={(e) => pick(e.target.files?.[0])} />
          <Button type="button" loading={up.isPending} onClick={() => fileRef.current?.click()}><Upload /> Upload file</Button>
        </>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">PDF, PNG, JPG or WEBP · up to {MAX_MB} MB. File contents are checked on the server.</p>
      <ul className="mt-4 divide-y rounded-xl border">
        {(q.data?.items ?? []).map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
            <span className="flex min-w-0 items-center gap-2"><FileText className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="truncate"><b>{DOC_TYPES.find((t) => t.value === d.doc_type)?.label ?? humanize(d.doc_type)}</b> · <span className="text-muted-foreground">{d.original_name}</span></span></span>
            <span className="flex items-center gap-2"><span className="text-xs text-muted-foreground">{formatDate(d.uploaded_at)}</span><StatusBadge status={d.status === "verified" ? "approved" : d.status} label={humanize(d.status)} /></span>
          </li>
        ))}
        {q.isLoading && <li className="p-3 text-sm text-muted-foreground">Loading…</li>}
        {q.data && q.data.items.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">No documents uploaded yet.</li>}
      </ul>
      {me.restaurant.status === "pending" && <p className="mt-3 text-xs text-muted-foreground">Approval usually needs FSSAI, GST and bank proof.</p>}
    </Card>
  );
}

/* ------------------------------------------------------------------------------- page */
export default function ProfilePage() {
  const { me, can } = useRestaurant();
  const r = me.restaurant;
  const save = useSaveProfile();
  const cuisines = useCuisines();
  const init = React.useMemo(() => ({
    name: r.name, description: r.description ?? "", owner_name: r.owner_name ?? "", phone: r.phone ?? "", email: r.email ?? "", cuisines: r.cuisines ?? [], tags: r.tags ?? [], emoji: r.emoji ?? "🍽️", cover_image: r.cover_image, logo_url: r.logo_url,
    address_line: r.address_line ?? "", area: r.area ?? "", city: r.city ?? "", pincode: r.pincode ?? "", lat: String(r.lat ?? ""), lng: String(r.lng ?? ""),
    always: r.opens_at === r.closes_at, opens_at: r.opens_at || "10:00", closes_at: r.closes_at || "23:00", price_for_two: String(r.price_for_two ?? ""), is_veg_only: r.is_veg_only,
    fssai_no: r.fssai_no ?? "", gst_no: r.gst_no ?? "", pan_no: "", bank_account_no: "", bank_ifsc: r.bank_ifsc ?? "", bank_holder: r.bank_holder ?? "",
  }), [r]);
  const [f, setF] = React.useState(init);
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const dirty = React.useRef(false);
  const [isDirty, setIsDirty] = React.useState(false);
  // sync from the server only while the user hasn't started editing (background refetches must not clobber their input)
  React.useEffect(() => { if (!dirty.current) setF(init); }, [init]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => { dirty.current = true; setIsDirty(true); setF((p) => ({ ...p, [k]: v })); };
  const toggleIn = (k: "cuisines" | "tags", v: string) => set(k, f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v]);
  const [customCuisine, setCustomCuisine] = React.useState("");

  // address search → coordinates
  const [place, setPlace] = React.useState("");
  const dq = useDebounced(place.trim(), 300);
  const places = useQuery({ queryKey: ["places", dq], queryFn: () => api.get<{ items: { name: string; lat: number; lng: number; city?: string; state?: string; pincode?: string }[] }>("/maps/autocomplete", { q: dq }), enabled: dq.length >= 2 });
  const [detecting, setDetecting] = React.useState(false);

  const validate = () => {
    const e: Record<string, string> = {};
    if (f.name.trim().length < 2) e.name = "Restaurant name is required.";
    if (f.phone && !/^(\+?91)?[6-9]\d{9}$/.test(f.phone.replace(/[\s-]/g, ""))) e.phone = "Enter a valid 10-digit mobile number.";
    if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email)) e.email = "Enter a valid email.";
    if (f.pincode && !/^\d{6}$/.test(f.pincode)) e.pincode = "6-digit pincode.";
    if (f.lat && !(Math.abs(Number(f.lat)) <= 90)) e.lat = "Latitude must be between -90 and 90.";
    if (f.lng && !(Math.abs(Number(f.lng)) <= 180)) e.lng = "Longitude must be between -180 and 180.";
    if (f.price_for_two && !(Number(f.price_for_two) >= 50 && Number(f.price_for_two) <= 10000)) e.price_for_two = "Between ₹50 and ₹10,000.";
    if (f.cuisines.length === 0) e.cuisines = "Pick at least one cuisine.";
    if (f.fssai_no && !/^\d{14}$/.test(f.fssai_no)) e.fssai_no = "FSSAI number is 14 digits.";
    if (f.gst_no && !/^[0-9A-Z]{15}$/.test(f.gst_no.toUpperCase())) e.gst_no = "GSTIN is 15 letters/digits.";
    if (f.pan_no && !/^[A-Z]{5}\d{4}[A-Z]$/.test(f.pan_no.toUpperCase())) e.pan_no = "PAN looks like ABCDE1234F.";
    if (f.bank_account_no && !/^\d{9,18}$/.test(f.bank_account_no)) e.bank_account_no = "9–18 digits.";
    if (f.bank_ifsc && !/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(f.bank_ifsc)) e.bank_ifsc = "IFSC looks like HDFC0001234.";
    return e;
  };
  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const e = validate();
    setErrs(e);
    if (Object.keys(e).length) return toast.error(Object.values(e)[0]);
    const body: Record<string, unknown> = {
      name: f.name.trim(), description: f.description.trim(), owner_name: f.owner_name.trim() || undefined, phone: f.phone || null, email: f.email || null, cuisines: f.cuisines, tags: f.tags, emoji: f.emoji, cover_image: f.cover_image || null, logo_url: f.logo_url || null,
      address_line: f.address_line.trim(), area: f.area.trim() || undefined, city: f.city.trim() || undefined, pincode: f.pincode || null, lat: f.lat ? Number(f.lat) : undefined, lng: f.lng ? Number(f.lng) : undefined,
      opens_at: f.always ? "00:00" : f.opens_at, closes_at: f.always ? "00:00" : f.closes_at, price_for_two: f.price_for_two ? Number(f.price_for_two) : undefined, is_veg_only: f.is_veg_only,
      fssai_no: f.fssai_no || null, gst_no: f.gst_no ? f.gst_no.toUpperCase() : null, bank_ifsc: f.bank_ifsc ? f.bank_ifsc.toUpperCase() : null, bank_holder: f.bank_holder.trim() || null,
    };
    if (f.pan_no) body.pan_no = f.pan_no.toUpperCase();
    if (f.bank_account_no) body.bank_account_no = f.bank_account_no;
    save.mutate(body, {
      onSuccess: () => { dirty.current = false; setIsDirty(false); setF((p) => ({ ...p, pan_no: "", bank_account_no: "" })); toast.success("Profile saved."); },
      onError: (e2) => toast.error(errMsg(e2)),
    });
  };
  const detect = () => {
    if (!navigator.geolocation) return void toast.error("This browser can’t share your location.");
    setDetecting(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { set("lat", p.coords.latitude.toFixed(6)); set("lng", p.coords.longitude.toFixed(6)); setDetecting(false); toast.success("Coordinates filled from your current position."); },
      () => { setDetecting(false); toast.error("Couldn’t read your location. Search for the address instead."); },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };
  if (!can.manage) return <p className="rounded-xl border p-6 text-sm text-muted-foreground">Managers and owners only.</p>;

  const st = r.status;
  return (
    <form onSubmit={submit} noValidate>
      <PageHeader title="Restaurant profile" description="How customers see you, where you cook, and the details we need to pay you." actions={<Button type="submit" loading={save.isPending}>Save changes</Button>} />

      <div className={cn("mb-5 flex items-start gap-3 rounded-2xl border p-4", st === "approved" ? "border-success/30 bg-success-soft" : st === "pending" ? "border-warning/40 bg-warning-soft" : "border-destructive/30 bg-destructive/10")}>
        {st === "approved" ? <BadgeCheck className="mt-0.5 h-5 w-5 text-success" /> : <ShieldAlert className={cn("mt-0.5 h-5 w-5", st === "pending" ? "text-warning" : "text-destructive")} />}
        <div className="text-sm">
          <p className="font-bold">{st === "approved" ? "Approved — you’re live on Chaska" : st === "pending" ? "Awaiting approval" : st === "rejected" ? "Application rejected" : "Account suspended"}</p>
          <p className="text-muted-foreground">{r.status_note || (st === "approved" ? `Commission: ${r.commission_pct}% per delivered order.` : st === "pending" ? "Complete this page and upload your documents. Our team reviews within 1–2 working days." : "Contact support from the Support page for next steps.")}</p>
        </div>
      </div>

      <div className="space-y-5">
        <Card title="Basics" description="Shown at the top of your restaurant page." icon={<BadgeCheck />}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Restaurant name" htmlFor="p-name" error={errs.name} required><Input id="p-name" maxLength={140} value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
            <Field label="Owner name" htmlFor="p-owner"><Input id="p-owner" maxLength={120} value={f.owner_name} onChange={(e) => set("owner_name", e.target.value)} /></Field>
            <Field label="Description" htmlFor="p-desc" className="sm:col-span-2" hint="What makes your food special? 1–3 sentences."><Textarea id="p-desc" rows={3} maxLength={1200} value={f.description} onChange={(e) => set("description", e.target.value)} /></Field>
            <Field label="Contact phone" htmlFor="p-phone" error={errs.phone} hint="Shown to delivery partners only."><Input id="p-phone" inputMode="tel" value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
            <Field label="Contact email" htmlFor="p-email" error={errs.email}><Input id="p-email" type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
          </div>
        </Card>

        <Card title="Look & feel" description="A good cover photo lifts orders. Without one we show your emoji on a colour tile.">
          <div className="flex flex-wrap items-start gap-6">
            <div><p className="mb-2 text-sm font-semibold">Logo</p><ImageUpload purpose="restaurant" value={f.logo_url} onChange={(u) => set("logo_url", u)} label="Logo" shape="circle" /></div>
            <div><p className="mb-2 text-sm font-semibold">Cover photo</p><ImageUpload purpose="restaurant" value={f.cover_image} onChange={(u) => set("cover_image", u)} label="Cover photo" shape="wide" /></div>
          </div>
          <div className="mt-4">
            <p className="mb-2 text-sm font-semibold">Emoji</p>
            <div className="flex flex-wrap gap-1.5">{EMOJIS.map((e) => <button key={e} type="button" aria-label={`Use ${e}`} aria-pressed={f.emoji === e} onClick={() => set("emoji", e)} className={cn("flex h-9 w-9 items-center justify-center rounded-lg border text-xl transition", f.emoji === e ? "border-primary bg-primary-soft" : "hover:bg-accent")}>{e}</button>)}</div>
          </div>
        </Card>

        <Card title="Cuisines & tags" description="Used by search and filters.">
          <p className="mb-2 text-sm font-semibold">Cuisines <span className="font-normal text-muted-foreground">(up to 8)</span></p>
          <div className="flex flex-wrap gap-1.5">
            {[...new Set([...(cuisines.data ?? []), ...f.cuisines])].map((c) => <Chip key={c} active={f.cuisines.includes(c)} onClick={() => (f.cuisines.includes(c) || f.cuisines.length < 8) && toggleIn("cuisines", c)}>{c}</Chip>)}
          </div>
          {errs.cuisines && <p role="alert" className="mt-1 text-xs font-medium text-destructive">{errs.cuisines}</p>}
          <div className="mt-3 flex max-w-sm gap-2">
            <Input aria-label="Add another cuisine" placeholder="Add another cuisine" maxLength={40} value={customCuisine} onChange={(e) => setCustomCuisine(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); const c = customCuisine.trim(); if (c && !f.cuisines.includes(c) && f.cuisines.length < 8) { set("cuisines", [...f.cuisines, c]); setCustomCuisine(""); } } }} />
            <Button type="button" variant="outline" onClick={() => { const c = customCuisine.trim(); if (c && !f.cuisines.includes(c) && f.cuisines.length < 8) { set("cuisines", [...f.cuisines, c]); setCustomCuisine(""); } }}>Add</Button>
          </div>
          <p className="mb-2 mt-5 text-sm font-semibold">Tags</p>
          <div className="flex flex-wrap gap-1.5">{[...new Set([...TAGS, ...f.tags])].map((t) => <Chip key={t} active={f.tags.includes(t)} onClick={() => (f.tags.includes(t) || f.tags.length < 12) && toggleIn("tags", t)}>{humanize(t)}</Chip>)}</div>
        </Card>

        <Card title="Location" description="Delivery distance and fees are calculated from these coordinates." icon={<MapPin />}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Address" htmlFor="p-addr" className="sm:col-span-2"><Input id="p-addr" maxLength={250} value={f.address_line} onChange={(e) => set("address_line", e.target.value)} /></Field>
            <Field label="Area / locality" htmlFor="p-area"><Input id="p-area" value={f.area} onChange={(e) => set("area", e.target.value)} /></Field>
            <Field label="City" htmlFor="p-city"><Input id="p-city" value={f.city} onChange={(e) => set("city", e.target.value)} /></Field>
            <Field label="Pincode" htmlFor="p-pin" error={errs.pincode}><Input id="p-pin" inputMode="numeric" maxLength={6} value={f.pincode} onChange={(e) => set("pincode", e.target.value.replace(/\D/g, ""))} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Latitude" htmlFor="p-lat" error={errs.lat}><Input id="p-lat" inputMode="decimal" value={f.lat} onChange={(e) => set("lat", e.target.value)} /></Field>
              <Field label="Longitude" htmlFor="p-lng" error={errs.lng}><Input id="p-lng" inputMode="decimal" value={f.lng} onChange={(e) => set("lng", e.target.value)} /></Field>
            </div>
          </div>
          <div className="mt-4 rounded-xl bg-muted/50 p-3">
            <p className="mb-2 text-sm font-semibold">Find coordinates</p>
            <div className="flex flex-wrap gap-2">
              <div className="relative min-w-[14rem] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input aria-label="Search a place" className="pl-9" placeholder="Search your street or landmark" value={place} onChange={(e) => setPlace(e.target.value)} />
              </div>
              <Button type="button" variant="outline" loading={detecting} onClick={detect}>Use my current location</Button>
            </div>
            {dq.length >= 2 && (places.data?.items.length ?? 0) > 0 && (
              <ul className="mt-2 max-h-48 divide-y overflow-y-auto rounded-lg border bg-card">
                {places.data!.items.map((p, i) => (
                  <li key={i}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-accent" onClick={() => { set("lat", p.lat.toFixed(6)); set("lng", p.lng.toFixed(6)); if (p.city && !f.city) set("city", p.city); if (p.pincode && !f.pincode) set("pincode", p.pincode); setPlace(""); toast.success("Coordinates updated — remember to save."); }}>{p.name}</button></li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        <Card title="Hours & pricing" icon={<Clock />}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex items-center justify-between gap-3 rounded-xl border p-3 text-sm font-medium sm:col-span-2">Open 24 hours <Switch checked={f.always} onCheckedChange={(v) => set("always", v)} /></label>
            {!f.always && (
              <>
                <Field label="Opens at" htmlFor="p-open"><Input id="p-open" type="time" value={f.opens_at} onChange={(e) => set("opens_at", e.target.value)} /></Field>
                <Field label="Closes at" htmlFor="p-close" hint="If this is earlier than opening time, you close after midnight."><Input id="p-close" type="time" value={f.closes_at} onChange={(e) => set("closes_at", e.target.value)} /></Field>
              </>
            )}
            <Field label="Average cost for two (₹)" htmlFor="p-p2" error={errs.price_for_two}><Input id="p-p2" type="number" min={50} value={f.price_for_two} onChange={(e) => set("price_for_two", e.target.value)} /></Field>
            <label className="flex items-center justify-between gap-3 rounded-xl border p-3 text-sm font-medium">Pure vegetarian kitchen <Switch checked={f.is_veg_only} onCheckedChange={(v) => set("is_veg_only", v)} /></label>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Prep time, radius, minimum order, packaging and auto-accept live under <b>Settings</b>.</p>
        </Card>

        <Card title="Business & payout details" description="Sensitive numbers are masked once saved. Enter a new value only if you want to change it." icon={<Lock />}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="FSSAI licence no." htmlFor="p-fssai" error={errs.fssai_no} hint="14 digits"><Input id="p-fssai" inputMode="numeric" maxLength={14} value={f.fssai_no} onChange={(e) => set("fssai_no", e.target.value.replace(/\D/g, ""))} /></Field>
            <Field label="GSTIN" htmlFor="p-gst" error={errs.gst_no}><Input id="p-gst" maxLength={15} className="uppercase" value={f.gst_no} onChange={(e) => set("gst_no", e.target.value.toUpperCase())} /></Field>
            <Field label="PAN" htmlFor="p-pan" error={errs.pan_no} hint={r.pan_no ? `Saved: ${r.pan_no}` : undefined}><Input id="p-pan" maxLength={10} className="uppercase" placeholder={r.pan_no ?? "ABCDE1234F"} autoComplete="off" value={f.pan_no} onChange={(e) => set("pan_no", e.target.value.toUpperCase())} /></Field>
            <Field label="Account holder" htmlFor="p-holder"><Input id="p-holder" maxLength={120} value={f.bank_holder} onChange={(e) => set("bank_holder", e.target.value)} /></Field>
            <Field label="Bank account no." htmlFor="p-acc" error={errs.bank_account_no} hint={r.bank_account_masked ? `Saved: ${r.bank_account_masked}` : undefined}><Input id="p-acc" inputMode="numeric" maxLength={18} autoComplete="off" placeholder={r.bank_account_masked ?? ""} value={f.bank_account_no} onChange={(e) => set("bank_account_no", e.target.value.replace(/\D/g, ""))} /></Field>
            <Field label="IFSC" htmlFor="p-ifsc" error={errs.bank_ifsc}><Input id="p-ifsc" maxLength={11} className="uppercase" value={f.bank_ifsc} onChange={(e) => set("bank_ifsc", e.target.value.toUpperCase())} /></Field>
          </div>
        </Card>

        <Documents />
      </div>

      <div className="sticky bottom-3 z-10 mt-6 flex justify-end">
        <Badge variant="outline" className={cn("mr-3 self-center bg-card", !isDirty && "hidden")}>Unsaved changes</Badge>
        <Button type="submit" size="lg" loading={save.isPending} className="shadow-lift">Save changes</Button>
      </div>
    </form>
  );
}
