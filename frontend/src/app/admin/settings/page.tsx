"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, CircleCheck, Coins, Percent, Receipt, RotateCcw, Save, Settings2, Truck } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useConfirm } from "@/components/common/confirm";
import { Field, PageHeader } from "@/components/common/page-header";
import { PasswordCard } from "@/components/common/password-card";
import { Segmented } from "@/components/common/segmented";
import { ErrorState } from "@/components/common/states";
import { Panel } from "@/components/admin/kit";
import { api, errMsg } from "@/lib/api";
import { humanize, isEmail } from "@/lib/utils";

type Group = "fees" | "tax" | "commission" | "foodcoins" | "delivery" | "platform";
type Values = Record<string, number | boolean | string>;
interface SettingsResp { settings: Record<Group, Values>; demo_mode: boolean; integrations: Record<string, string> }
interface FieldDef { key: string; label: string; unit?: string; hint: string; min?: number; max?: number; step?: number; kind?: "number" | "text" | "email" | "bool" }

const GROUPS: { id: Group; label: string; icon: React.ReactNode; blurb: string; fields: FieldDef[] }[] = [
  {
    id: "fees", label: "Fees & delivery", icon: <Truck />, blurb: "What customers pay on top of the food. New prices apply to carts priced after you save.",
    fields: [
      { key: "base_delivery_fee", label: "Base delivery fee", unit: "₹", hint: "Charged on every delivered order.", max: 500 },
      { key: "per_km_fee", label: "Fee per extra km", unit: "₹/km", hint: "Added for each km beyond the free distance.", max: 100 },
      { key: "free_km", label: "Free distance", unit: "km", hint: "Distance covered by the base fee.", max: 20, step: 0.5 },
      { key: "free_delivery_above", label: "Free delivery above", unit: "₹", hint: "Order value at which delivery becomes free. 0 = never.", max: 20000 },
      { key: "platform_fee", label: "Platform fee", unit: "₹", hint: "Flat fee per order.", max: 100 },
      { key: "max_delivery_km", label: "Maximum delivery distance", unit: "km", hint: "Customers further than this can’t order.", min: 1, max: 60 },
    ],
  },
  {
    id: "tax", label: "Taxes", icon: <Receipt />, blurb: "GST rates used on invoices. Check current rates with your accountant before changing.",
    fields: [
      { key: "food_gst_pct", label: "GST on food", unit: "%", hint: "Applied to the item total after discounts.", max: 40, step: 0.5 },
      { key: "service_gst_pct", label: "GST on fees", unit: "%", hint: "Applied to delivery, packaging and platform fees.", max: 40, step: 0.5 },
    ],
  },
  {
    id: "commission", label: "Commission", icon: <Percent />, blurb: "What Chaska keeps from each order. You can override this for a single restaurant on the Restaurants page.",
    fields: [{ key: "default_pct", label: "Default commission for new restaurants", unit: "%", hint: "Applied when a restaurant signs up. Existing restaurants keep their own rate.", max: 50, step: 0.5 }],
  },
  {
    id: "foodcoins", label: "FoodCoins", icon: <Coins />, blurb: "The rewards economy. One coin is worth the value below when redeemed at checkout.",
    fields: [
      { key: "coin_value_inr", label: "Value of one coin", unit: "₹", hint: "Redemption value. Changing it changes what every existing balance is worth.", min: 0.01, max: 10, step: 0.05 },
      { key: "earn_per_100", label: "Coins earned per ₹100", unit: "coins", hint: "Earned on delivered orders.", max: 100, step: 1 },
      { key: "max_redeem_pct", label: "Max redeemable per order", unit: "% of bill", hint: "Cap so coins can’t zero out an order.", max: 100 },
      { key: "max_redeem_coins", label: "Max coins per order", unit: "coins", hint: "Hard cap regardless of the percentage.", max: 100000, step: 1 },
      { key: "welcome_bonus", label: "Welcome bonus", unit: "coins", hint: "Given at signup.", max: 10000, step: 1 },
      { key: "first_order_bonus", label: "First-order bonus", unit: "coins", hint: "After a customer’s first delivered order.", max: 10000, step: 1 },
      { key: "referral_bonus", label: "Referral bonus", unit: "coins", hint: "For the referrer when a friend orders.", max: 10000, step: 1 },
      { key: "review_bonus", label: "Review bonus", unit: "coins", hint: "For a written review.", max: 1000, step: 1 },
      { key: "photo_review_bonus", label: "Photo review bonus", unit: "coins", hint: "Extra when the review includes a photo.", max: 1000, step: 1 },
      { key: "group_organizer_bonus", label: "Group organiser bonus", unit: "coins", hint: "For completing a group order.", max: 1000, step: 1 },
      { key: "group_member_bonus", label: "Group member bonus", unit: "coins", hint: "For each member who joins.", max: 1000, step: 1 },
    ],
  },
  {
    id: "delivery", label: "Partner pay", icon: <Bike />, blurb: "How delivery partners are paid. Applies to deliveries offered after you save.",
    fields: [
      { key: "base_pay", label: "Base pay per delivery", unit: "₹", hint: "Fixed part of every delivery.", max: 500 },
      { key: "per_km_pay", label: "Pay per km", unit: "₹/km", hint: "For the full pickup + drop distance.", max: 100 },
      { key: "min_pay", label: "Minimum pay", unit: "₹", hint: "A delivery never pays less than this.", max: 500 },
      { key: "peak_bonus", label: "Peak-hour bonus", unit: "₹", hint: "Added during lunch and dinner peaks.", max: 500 },
      { key: "daily_incentive_target", label: "Daily incentive target", unit: "deliveries", hint: "Deliveries needed in a day to earn the incentive.", max: 100, step: 1 },
      { key: "daily_incentive_amount", label: "Daily incentive", unit: "₹", hint: "Paid once when the target is met.", max: 5000 },
      { key: "offer_timeout_sec", label: "Request timeout", unit: "seconds", hint: "How long a partner has to accept before it moves on.", min: 15, max: 600, step: 5 },
      { key: "avg_speed_kmh", label: "Average speed", unit: "km/h", hint: "Used to estimate travel time and ETAs.", min: 5, max: 60, step: 1 },
      { key: "min_withdrawal", label: "Minimum withdrawal", unit: "₹", hint: "Smallest payout a partner can request.", max: 10000 },
    ],
  },
];

function NumberForm({ group, values, onSaved }: { group: (typeof GROUPS)[number]; values: Values; onSaved: () => void }) {
  const [draft, setDraft] = React.useState<Record<string, string>>({});
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const serverKey = JSON.stringify(values);
  React.useEffect(() => { setDraft(Object.fromEntries(group.fields.map((f) => [f.key, String(values[f.key] ?? "")]))); setErrs({}); }, [group, serverKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = group.fields.filter((f) => draft[f.key] !== undefined && Number(draft[f.key]) !== Number(values[f.key]));
  const save = useMutation({
    mutationFn: (body: Record<string, number>) => api.put(`/admin/settings/${group.id}`, body),
    onSuccess: () => { toast.success(`${group.label} settings saved.`); onSaved(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    const body: Record<string, number> = {};
    for (const f of group.fields) {
      const raw = (draft[f.key] ?? "").trim();
      const n = Number(raw);
      if (raw === "" || isNaN(n)) er[f.key] = "Enter a number.";
      else if (n < (f.min ?? 0)) er[f.key] = `Must be at least ${f.min ?? 0}.`;
      else if (f.max !== undefined && n > f.max) er[f.key] = `Must be ${f.max} or less.`;
      else if (f.step === 1 && !Number.isInteger(n)) er[f.key] = "Whole numbers only.";
      else if (n !== Number(values[f.key])) body[f.key] = n;
    }
    setErrs(er);
    if (Object.keys(er).length) return toast.error("Please fix the highlighted fields.");
    if (!Object.keys(body).length) return toast.message("Nothing has changed.");
    save.mutate(body);
  };
  return (
    <form onSubmit={submit} noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        {group.fields.map((f) => (
          <Field key={f.key} label={<>{f.label} {f.unit && <span className="font-normal text-muted-foreground">({f.unit})</span>}</>} htmlFor={`set-${f.key}`} error={errs[f.key]} hint={f.hint}>
            <Input id={`set-${f.key}`} type="number" inputMode="decimal" step={f.step ?? "any"} min={f.min ?? 0} max={f.max} value={draft[f.key] ?? ""} onChange={(e) => { setDraft((d) => ({ ...d, [f.key]: e.target.value })); setErrs((x) => ({ ...x, [f.key]: "" })); }} />
          </Field>
        ))}
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        {dirty.length > 0 && <span className="mr-auto text-sm text-muted-foreground">{dirty.length} unsaved change{dirty.length > 1 ? "s" : ""}</span>}
        <Button type="button" variant="outline" disabled={!dirty.length || save.isPending} onClick={() => { setDraft(Object.fromEntries(group.fields.map((f) => [f.key, String(values[f.key] ?? "")]))); setErrs({}); }}><RotateCcw /> Reset</Button>
        <Button type="submit" loading={save.isPending} disabled={!dirty.length}><Save /> Save changes</Button>
      </div>
    </form>
  );
}

function PlatformForm({ values, onSaved }: { values: Values; onSaved: () => void }) {
  const confirm = useConfirm();
  const [phone, setPhone] = React.useState(String(values.support_phone ?? ""));
  const [email, setEmail] = React.useState(String(values.support_email ?? ""));
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const sp = String(values.support_phone ?? ""), se = String(values.support_email ?? "");
  React.useEffect(() => { setPhone(sp); setEmail(se); }, [sp, se]);
  const maintenance = !!values.maintenance;
  const save = useMutation({
    mutationFn: (body: Values) => api.put("/admin/settings/platform", body),
    onSuccess: (_d, b) => { toast.success("maintenance" in b ? (b.maintenance ? "Maintenance mode is ON — new orders are paused." : "Maintenance mode is OFF — orders are open again.") : "Contact details saved."); onSaved(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const toggleMaintenance = async () => {
    if (!maintenance) {
      const c = await confirm({ title: "Turn on maintenance mode?", description: "Customers can still browse and track existing orders, but checkout is blocked and a banner is shown. Restaurants and partners keep working so in-flight orders finish normally.", confirmLabel: "Pause new orders", destructive: true });
      if (!c.ok) return;
    }
    save.mutate({ maintenance: !maintenance });
  };
  const dirty = phone.trim() !== sp || email.trim() !== se;
  return (
    <div className="space-y-6">
      <div className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-4 ${maintenance ? "border-warning/50 bg-warning-soft" : ""}`}>
        <div className="min-w-0">
          <p className="font-bold">Maintenance mode {maintenance && <Badge variant="warning" className="ml-1">ON</Badge>}</p>
          <p className="text-sm text-muted-foreground">Pauses new checkouts platform-wide (for deployments, gateway outages or emergencies). Existing orders continue.</p>
        </div>
        <Switch checked={maintenance} onCheckedChange={toggleMaintenance} disabled={save.isPending} aria-label="Maintenance mode" />
      </div>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const er: Record<string, string> = {};
          if (phone.trim() && !/^[+\d][\d\s()-]{6,19}$/.test(phone.trim())) er.phone = "Enter a valid phone number.";
          if (email.trim() && !isEmail(email.trim())) er.email = "Enter a valid email address.";
          setErrs(er);
          if (!Object.keys(er).length) save.mutate({ support_phone: phone.trim(), support_email: email.trim() });
        }}
      >
        <h3 className="mb-3 font-bold">Support contact</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Support phone" htmlFor="set-phone" error={errs.phone} hint="Shown on the customer Help page."><Input id="set-phone" type="tel" maxLength={20} value={phone} onChange={(e) => { setPhone(e.target.value); setErrs((x) => ({ ...x, phone: "" })); }} /></Field>
          <Field label="Support email" htmlFor="set-email" error={errs.email} hint="Shown on the customer Help page."><Input id="set-email" type="email" maxLength={120} value={email} onChange={(e) => { setEmail(e.target.value); setErrs((x) => ({ ...x, email: "" })); }} /></Field>
        </div>
        <div className="mt-5 flex justify-end border-t pt-4"><Button type="submit" loading={save.isPending} disabled={!dirty}><Save /> Save contact details</Button></div>
      </form>
    </div>
  );
}

export default function AdminSettingsPage() {
  const qc = useQueryClient();
  const [tab, setTab] = React.useState<Group>("fees");
  const q = useQuery({ queryKey: ["admin", "settings"], queryFn: () => api.get<SettingsResp>("/admin/settings") });
  const onSaved = () => { qc.invalidateQueries({ queryKey: ["admin", "settings"] }); qc.invalidateQueries({ queryKey: ["config"] }); };
  if (q.isLoading) return <div className="skeleton h-96 rounded-2xl" />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const group = GROUPS.find((g) => g.id === tab);

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Settings" description="Platform-wide rules. Every change is recorded in the audit log with the old and new values." />
      <div className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border bg-card p-3 text-sm">
        <span className="font-semibold">Environment</span>
        <Badge variant={d.demo_mode ? "warning" : "success"}>{d.demo_mode ? "Demo mode" : "Production"}</Badge>
        {Object.entries(d.integrations).map(([k, v]) => (
          <Badge key={k} variant="outline" className="gap-1">{["mock", "demo", "local"].includes(v) ? null : <CircleCheck className="text-success" />}{humanize(k)}: {v}</Badge>
        ))}
        <span className="basis-full text-xs text-muted-foreground">Integrations are configured through environment variables on the server (see the README), never from the browser.</span>
      </div>
      <Segmented className="mb-4" label="Settings group" size="sm" value={tab} onChange={setTab} options={[...GROUPS.map((g) => ({ value: g.id, label: <>{g.label}</> })), { value: "platform" as Group, label: <>Platform</> }]} />
      {group ? (
        <Panel title={<span className="flex items-center gap-2 [&_svg]:h-5 [&_svg]:w-5 [&_svg]:text-primary">{group.icon} {group.label}</span>}>
          <p className="mb-4 text-sm text-muted-foreground">{group.blurb}</p>
          <NumberForm group={group} values={d.settings[group.id]} onSaved={onSaved} />
        </Panel>
      ) : (
        <Panel title={<span className="flex items-center gap-2 [&_svg]:h-5 [&_svg]:w-5 [&_svg]:text-primary"><Settings2 /> Platform</span>}>
          <PlatformForm values={d.settings.platform} onSaved={onSaved} />
        </Panel>
      )}
      <div className="mt-8"><PasswordCard /></div>
    </div>
  );
}
