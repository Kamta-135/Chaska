"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Briefcase, Crosshair, Home, MapPin, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/common/page-header";
import { api, ApiError, errMsg } from "@/lib/api";
import { useDebounced } from "@/lib/hooks";
import { useLocation } from "@/lib/location";
import type { Address } from "@/lib/types";
import { cn, isValidPhone } from "@/lib/utils";

export interface AddressValues {
  label: string;
  contact_name: string;
  contact_phone: string;
  line1: string;
  line2: string;
  landmark: string;
  area: string;
  city: string;
  state: string;
  pincode: string;
  lat: number;
  lng: number;
  is_default: boolean;
}

export const emptyAddress = (loc: { lat: number; lng: number; label?: string; city?: string }, name = "", phone = ""): AddressValues => ({
  label: "home", contact_name: name, contact_phone: phone, line1: "", line2: "", landmark: "", area: loc.label || "", city: loc.city || "Indore", state: "Madhya Pradesh", pincode: "", lat: loc.lat, lng: loc.lng, is_default: false,
});
export const fromAddress = (a: Address): AddressValues => ({ label: a.label, contact_name: a.contact_name ?? "", contact_phone: a.contact_phone ?? "", line1: a.line1, line2: a.line2 ?? "", landmark: a.landmark ?? "", area: a.area ?? "", city: a.city, state: a.state, pincode: a.pincode ?? "", lat: a.lat, lng: a.lng, is_default: a.is_default });
export const toPayload = (v: AddressValues) => ({
  label: v.label, contact_name: v.contact_name.trim() || null, contact_phone: v.contact_phone.trim() || null, line1: v.line1.trim(), line2: v.line2.trim() || null, landmark: v.landmark.trim() || null,
  area: v.area.trim() || null, city: v.city.trim() || "Indore", state: v.state.trim() || "Madhya Pradesh", pincode: v.pincode.trim() || null, lat: v.lat, lng: v.lng, is_default: v.is_default,
});

export function validateAddress(v: AddressValues, needPhone = true): Record<string, string> {
  const e: Record<string, string> = {};
  if (v.line1.trim().length < 3) e.line1 = "Enter your house / flat / building.";
  if (needPhone && !isValidPhone(v.contact_phone)) e.contact_phone = "Enter a valid 10-digit mobile number.";
  if (v.pincode && !/^\d{6}$/.test(v.pincode)) e.pincode = "Pincode must be 6 digits.";
  return e;
}

export function AddressForm({ value, onChange, errors = {}, needPhone = true, showDefault = true }: { value: AddressValues; onChange: (v: AddressValues) => void; errors?: Record<string, string>; needPhone?: boolean; showDefault?: boolean }) {
  const { detect } = useLocation();
  const [term, setTerm] = React.useState("");
  const dq = useDebounced(term.trim(), 250);
  const [detecting, setDetecting] = React.useState(false);
  const places = useQuery({ queryKey: ["places", dq], queryFn: () => api.get<{ items: { name: string; lat: number; lng: number; city?: string; state?: string; pincode?: string }[] }>("/maps/autocomplete", { q: dq }), enabled: dq.length >= 2, staleTime: 5 * 60_000 });
  const set = <K extends keyof AddressValues>(k: K, v: AddressValues[K]) => onChange({ ...value, [k]: v });

  return (
    <div className="grid gap-4">
      <div>
        <p className="mb-1.5 text-sm font-semibold">Find your area <span className="font-normal text-muted-foreground">— sets the map pin used for delivery</span></p>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search area or landmark" className="pl-9" aria-label="Search area" />
          {dq.length >= 2 && places.data && (
            <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-xl border bg-popover p-1 shadow-lift">
              {places.data.items.length === 0 && <li className="p-3 text-sm text-muted-foreground">No matches.</li>}
              {places.data.items.map((p, i) => (
                <li key={i}>
                  <button type="button" className="flex w-full items-start gap-2 rounded-lg p-2 text-left text-sm hover:bg-accent" onClick={() => { onChange({ ...value, lat: p.lat, lng: p.lng, area: p.name, city: p.city || value.city, state: p.state || value.state, pincode: p.pincode || value.pincode }); setTerm(""); }}>
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> <span><span className="font-semibold">{p.name}</span> <span className="text-xs text-muted-foreground">{[p.city, p.pincode].filter(Boolean).join(", ")}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Button type="button" variant="soft" size="sm" loading={detecting} onClick={async () => { setDetecting(true); try { const l = await detect(); onChange({ ...value, lat: l.lat, lng: l.lng, area: l.label, city: l.city || value.city }); } catch (e) { toast.error(errMsg(e)); } finally { setDetecting(false); } }}><Crosshair /> Use current location</Button>
          <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" /> Pin: {value.lat.toFixed(4)}, {value.lng.toFixed(4)}{value.area ? ` · ${value.area}` : ""}</span>
        </div>
      </div>

      <div role="radiogroup" aria-label="Address type" className="flex gap-2">
        {[["home", "Home", Home], ["work", "Work", Briefcase], ["other", "Other", MapPin]].map(([k, l, I]) => {
          const Icon = I as typeof Home;
          return <button key={k as string} type="button" role="radio" aria-checked={value.label === k} onClick={() => set("label", k as string)} className={cn("inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition", value.label === k ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent")}><Icon className="h-4 w-4" /> {l as string}</button>;
        })}
      </div>

      <Field label="House / flat / building" htmlFor="a-line1" error={errors.line1} required><Input id="a-line1" value={value.line1} onChange={(e) => set("line1", e.target.value)} autoComplete="address-line1" aria-invalid={!!errors.line1} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Street / locality" htmlFor="a-line2"><Input id="a-line2" value={value.line2} onChange={(e) => set("line2", e.target.value)} autoComplete="address-line2" /></Field>
        <Field label="Landmark" htmlFor="a-landmark"><Input id="a-landmark" value={value.landmark} onChange={(e) => set("landmark", e.target.value)} placeholder="Near…" /></Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Area" htmlFor="a-area"><Input id="a-area" value={value.area} onChange={(e) => set("area", e.target.value)} /></Field>
        <Field label="City" htmlFor="a-city"><Input id="a-city" value={value.city} onChange={(e) => set("city", e.target.value)} autoComplete="address-level2" /></Field>
        <Field label="Pincode" htmlFor="a-pin" error={errors.pincode}><Input id="a-pin" inputMode="numeric" maxLength={6} value={value.pincode} onChange={(e) => set("pincode", e.target.value.replace(/\D/g, ""))} autoComplete="postal-code" aria-invalid={!!errors.pincode} /></Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Contact name" htmlFor="a-name"><Input id="a-name" value={value.contact_name} onChange={(e) => set("contact_name", e.target.value)} autoComplete="name" /></Field>
        <Field label="Contact phone" htmlFor="a-phone" error={errors.contact_phone} required={needPhone}><Input id="a-phone" type="tel" inputMode="numeric" maxLength={10} value={value.contact_phone} onChange={(e) => set("contact_phone", e.target.value.replace(/\D/g, ""))} autoComplete="tel-national" aria-invalid={!!errors.contact_phone} /></Field>
      </div>
      {showDefault && (
        <label className="flex cursor-pointer items-center gap-2.5 text-sm"><Checkbox checked={value.is_default} onCheckedChange={(c) => set("is_default", c === true)} aria-label="Make default address" /> Make this my default address</label>
      )}
    </div>
  );
}

/** Map a 422 from the API onto the address form's field names. */
export const addressErrors = (e: unknown): Record<string, string> => (e instanceof ApiError && e.status === 422 ? e.fields : {});
