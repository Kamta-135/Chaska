"use client";
import * as React from "react";
import { PauseCircle, Settings2, Timer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { PasswordCard } from "@/components/common/password-card";
import { Field, PageHeader } from "@/components/common/page-header";
import { AvailabilityToggle } from "@/components/restaurant/availability-toggle";
import { useRestaurant, useSaveProfile } from "@/components/restaurant/context";
import { errMsg } from "@/lib/api";

export default function RestaurantSettingsPage() {
  const { me, can } = useRestaurant();
  const r = me.restaurant;
  const save = useSaveProfile();
  const init = React.useMemo(() => ({ auto: r.auto_accept, prep: String(r.prep_time_min), packaging: String(r.packaging_charge), min: String(r.min_order), radius: String(r.delivery_radius_km) }), [r]);
  const [f, setF] = React.useState(init);
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const dirty = JSON.stringify(f) !== JSON.stringify(init);
  const touched = React.useRef(false);
  React.useEffect(() => { if (!touched.current) setF(init); }, [init]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => { touched.current = true; setF((p) => ({ ...p, [k]: v })); };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!(Number(f.prep) >= 5 && Number(f.prep) <= 120)) er.prep = "Between 5 and 120 minutes.";
    if (!(Number(f.packaging) >= 0 && Number(f.packaging) <= 200)) er.packaging = "Between ₹0 and ₹200.";
    if (!(Number(f.min) >= 0 && Number(f.min) <= 5000)) er.min = "Between ₹0 and ₹5,000.";
    if (!(Number(f.radius) >= 1 && Number(f.radius) <= 25)) er.radius = "Between 1 and 25 km.";
    setErrs(er);
    if (Object.keys(er).length) return toast.error(Object.values(er)[0]);
    save.mutate({ auto_accept: f.auto, prep_time_min: Number(f.prep), packaging_charge: Number(f.packaging), min_order: Number(f.min), delivery_radius_km: Number(f.radius) }, {
      onSuccess: () => { touched.current = false; toast.success("Settings saved."); },
      onError: (e2) => toast.error(errMsg(e2)),
    });
  };

  return (
    <div>
      <PageHeader title="Settings" description="Order handling, fees and account security." />
      <div className="space-y-5">
        {can.manage && r.status === "approved" && (
          <section className="rounded-2xl border bg-card p-4 sm:p-5">
            <header className="mb-3 flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary"><PauseCircle className="h-4 w-4" /></span>
              <div><h2 className="font-display text-lg font-semibold">Accepting orders</h2><p className="text-sm text-muted-foreground">Pause when the kitchen is overwhelmed. Customers see “{r.is_paused ? r.pause_reason || "Temporarily paused" : "Open"}”.</p></div>
            </header>
            <AvailabilityToggle className="w-fit" />
          </section>
        )}

        {can.manage ? (
          <form onSubmit={submit} noValidate className="rounded-2xl border bg-card p-4 sm:p-5">
            <header className="mb-4 flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary"><Settings2 className="h-4 w-4" /></span>
              <div><h2 className="font-display text-lg font-semibold">Orders &amp; fees</h2><p className="text-sm text-muted-foreground">These apply to every new order.</p></div>
            </header>
            <label className="mb-4 flex items-start justify-between gap-4 rounded-xl border p-3">
              <span><span className="flex items-center gap-1.5 text-sm font-bold"><Timer className="h-4 w-4 text-primary" /> Auto-accept orders</span><span className="text-xs text-muted-foreground">New paid orders are accepted automatically, no tap needed. Great for busy kitchens; you can still cancel with a reason.</span></span>
              <Switch checked={f.auto} onCheckedChange={(v) => set("auto", v)} aria-label="Auto-accept orders" />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Default prep time (minutes)" htmlFor="s-prep" error={errs.prep} hint="Used to estimate delivery time before you accept."><Input id="s-prep" type="number" min={5} max={120} value={f.prep} onChange={(e) => set("prep", e.target.value)} /></Field>
              <Field label="Delivery radius (km)" htmlFor="s-rad" error={errs.radius} hint="Customers farther than this can’t order."><Input id="s-rad" type="number" min={1} max={25} step="0.5" value={f.radius} onChange={(e) => set("radius", e.target.value)} /></Field>
              <Field label="Minimum order (₹)" htmlFor="s-min" error={errs.min}><Input id="s-min" type="number" min={0} max={5000} value={f.min} onChange={(e) => set("min", e.target.value)} /></Field>
              <Field label="Packaging charge (₹ per order)" htmlFor="s-pack" error={errs.packaging}><Input id="s-pack" type="number" min={0} max={200} step="0.5" value={f.packaging} onChange={(e) => set("packaging", e.target.value)} /></Field>
            </div>
            <div className="mt-5 flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">{dirty ? "You have unsaved changes." : "All changes saved."}</p>
              <div className="flex gap-2">
                <Button type="button" variant="ghost" disabled={!dirty} onClick={() => { touched.current = false; setF(init); setErrs({}); }}>Discard</Button>
                <Button type="submit" loading={save.isPending} disabled={!dirty}>Save settings</Button>
              </div>
            </div>
          </form>
        ) : (
          <p className="rounded-xl border bg-muted/50 p-4 text-sm text-muted-foreground">Kitchen access: only your manager or owner can change order settings.</p>
        )}
        <PasswordCard />
      </div>
    </div>
  );
}
