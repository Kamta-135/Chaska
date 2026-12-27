"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Eye, EyeOff, KeyRound, Palette, Salad, ShieldCheck, Trash2, UserX, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useConfirm } from "@/components/common/confirm";
import { Field, PageHeader } from "@/components/common/page-header";
import { Chip, Segmented } from "@/components/common/segmented";
import { ErrorState } from "@/components/common/states";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { Protected } from "@/components/customer/protected";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCuisines } from "@/lib/hooks";
import { cn, passwordProblem } from "@/lib/utils";

interface Prefs {
  diet: "any" | "veg" | "non_veg" | "vegan" | "egg";
  jain: boolean;
  spice_level: number;
  favorite_cuisines: string[];
  default_budget: number | null;
  allergies: string[];
  personalization: boolean;
  notify: { order_updates: boolean; promotions: boolean; ai_recommendations: boolean; channels: { in_app: boolean; push: boolean; email: boolean; sms: boolean; whatsapp: boolean } };
}

const SPICE = ["Mild", "Medium-mild", "Medium", "Hot", "Extra hot"];
const ALLERGENS = ["Peanuts", "Tree nuts", "Dairy", "Gluten", "Eggs", "Soy", "Shellfish", "Sesame"];

function Card({ icon: Icon, title, description, children, id }: { icon: React.ElementType; title: string; description?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="rounded-2xl border bg-card p-5">
      <h2 id={`${id}-h`} className="flex items-center gap-2 font-bold"><Icon className="h-4 w-4 text-primary" /> {title}</h2>
      {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      <div className="mt-4 grid gap-4">{children}</div>
    </section>
  );
}
function ToggleRow({ id, label, hint, checked, onChange, disabled }: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <label htmlFor={id} className="min-w-0 cursor-pointer"><span className="block text-sm font-semibold">{label}</span>{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</label>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ preferences + notifications */
function PrefsForm({ initial }: { initial: Prefs }) {
  const qc = useQueryClient();
  const cuisines = useCuisines();
  const [p, setP] = React.useState<Prefs>(initial);
  const [budget, setBudget] = React.useState(initial.default_budget ? String(initial.default_budget) : "");
  const [extra, setExtra] = React.useState("");
  const dirty = JSON.stringify({ ...p, default_budget: budget ? Number(budget) : null }) !== JSON.stringify(initial);
  const save = useMutation({
    mutationFn: () => api.put("/me/preferences", { ...p, default_budget: budget ? Number(budget) : 0 }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["prefs"] }); qc.invalidateQueries({ queryKey: ["ai-suggestions"] }); toast.success("Preferences saved"); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const setNotify = (patch: Partial<Prefs["notify"]>) => setP((s) => ({ ...s, notify: { ...s.notify, ...patch } }));
  const setChannel = (k: keyof Prefs["notify"]["channels"], v: boolean) => setNotify({ channels: { ...p.notify.channels, [k]: v } });
  const addAllergy = () => {
    const v = extra.trim();
    if (!v) return;
    if (p.allergies.length >= 12) return void toast.error("You can list up to 12 items.");
    if (!p.allergies.some((a) => a.toLowerCase() === v.toLowerCase())) setP({ ...p, allergies: [...p.allergies, v.slice(0, 40)] });
    setExtra("");
  };
  const cuisineOptions = React.useMemo(() => [...new Set([...(cuisines.data ?? []).slice(0, 24), ...p.favorite_cuisines])], [cuisines.data, p.favorite_cuisines]);

  return (
    <div className="grid gap-6">
      <Card id="food" icon={Salad} title="Food preferences" description="Used to personalise recommendations, search and Chaska AI. You can turn this off any time.">
        <Field label="Diet"><Segmented label="Diet" value={p.diet} onChange={(v) => setP({ ...p, diet: v })} options={[{ value: "any", label: "Anything" }, { value: "veg", label: "Veg" }, { value: "egg", label: "Eggetarian" }, { value: "non_veg", label: "Non-veg" }, { value: "vegan", label: "Vegan" }]} /></Field>
        <ToggleRow id="jain" label="Jain-friendly only" hint="No onion, garlic or root vegetables — where restaurants offer it." checked={p.jain} onChange={(v) => setP({ ...p, jain: v })} />
        <Field label={`Usual spice level — ${SPICE[p.spice_level - 1] ?? "Medium"}`}>
          <div className="flex gap-1.5" role="radiogroup" aria-label="Spice level">
            {SPICE.map((s, i) => <button key={s} type="button" role="radio" aria-checked={p.spice_level === i + 1} onClick={() => setP({ ...p, spice_level: i + 1 })} className={cn("flex-1 rounded-lg border px-1 py-2 text-xs font-semibold transition", p.spice_level === i + 1 ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent")}>{"🌶️".repeat(i + 1)}<span className="sr-only"> {s}</span></button>)}
          </div>
        </Field>
        <Field label="Favourite cuisines" hint="Pick up to 12.">
          <div className="flex flex-wrap gap-2">{cuisineOptions.map((c) => <Chip key={c} active={p.favorite_cuisines.includes(c)} onClick={() => (p.favorite_cuisines.includes(c) || p.favorite_cuisines.length < 12) ? setP({ ...p, favorite_cuisines: toggle(p.favorite_cuisines, c) }) : toast.error("You can pick up to 12 cuisines.")}>{c}</Chip>)}</div>
        </Field>
        <Field label="Default budget per meal" htmlFor="s-budget" hint="Chaska AI and Budget Mode start from this. Leave empty for no limit.">
          <div className="flex max-w-[14rem] items-center gap-2"><span className="flex h-10 items-center rounded-lg border bg-muted px-3 text-sm font-semibold">₹</span><Input id="s-budget" inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/\D/g, "").slice(0, 5))} placeholder="No limit" /></div>
        </Field>
        <Field label="Allergies & things to avoid" hint="We use this to warn you and filter suggestions. It is not a guarantee — always verify ingredients with the restaurant.">
          <div className="flex flex-wrap gap-2">{ALLERGENS.map((a) => <Chip key={a} active={p.allergies.some((x) => x.toLowerCase() === a.toLowerCase())} onClick={() => setP({ ...p, allergies: p.allergies.some((x) => x.toLowerCase() === a.toLowerCase()) ? p.allergies.filter((x) => x.toLowerCase() !== a.toLowerCase()) : [...p.allergies, a] })}>{a}</Chip>)}</div>
          {p.allergies.filter((a) => !ALLERGENS.some((x) => x.toLowerCase() === a.toLowerCase())).length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1.5">{p.allergies.filter((a) => !ALLERGENS.some((x) => x.toLowerCase() === a.toLowerCase())).map((a) => <li key={a} className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning">{a}<button type="button" aria-label={`Remove ${a}`} onClick={() => setP({ ...p, allergies: p.allergies.filter((x) => x !== a) })}><X className="h-3 w-3" /></button></li>)}</ul>
          )}
          <div className="mt-2 flex max-w-sm gap-2"><Input value={extra} onChange={(e) => setExtra(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addAllergy(); } }} placeholder="Something else, e.g. mustard" aria-label="Add another allergy" maxLength={40} /><Button type="button" variant="outline" onClick={addAllergy}>Add</Button></div>
        </Field>
        <ToggleRow id="personal" label="Personalised recommendations" hint="Use my orders, favourites and searches to tailor what I see." checked={p.personalization} onChange={(v) => setP({ ...p, personalization: v })} />
      </Card>

      <Card id="notif" icon={Bell} title="Notifications" description="Order updates about an active order are always delivered in the app.">
        <ToggleRow id="n-orders" label="Order updates" hint="Accepted, on the way, delivered, delays." checked={p.notify.order_updates} onChange={(v) => setNotify({ order_updates: v })} />
        <ToggleRow id="n-promos" label="Offers & promotions" hint="Coupons and restaurant deals." checked={p.notify.promotions} onChange={(v) => setNotify({ promotions: v })} />
        <ToggleRow id="n-ai" label="Recommendations" hint="Picks based on your taste and budget." checked={p.notify.ai_recommendations} onChange={(v) => setNotify({ ai_recommendations: v })} />
        <div className="border-t pt-4">
          <p className="mb-3 text-sm font-semibold">Channels</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <ToggleRow id="c-app" label="In-app" checked={p.notify.channels.in_app} onChange={(v) => setChannel("in_app", v)} />
            <ToggleRow id="c-push" label="Push" checked={p.notify.channels.push} onChange={(v) => setChannel("push", v)} />
            <ToggleRow id="c-email" label="Email" checked={p.notify.channels.email} onChange={(v) => setChannel("email", v)} />
            <ToggleRow id="c-sms" label="SMS" checked={p.notify.channels.sms} onChange={(v) => setChannel("sms", v)} />
            <ToggleRow id="c-wa" label="WhatsApp" checked={p.notify.channels.whatsapp} onChange={(v) => setChannel("whatsapp", v)} />
          </div>
        </div>
      </Card>

      <div className="sticky bottom-[4.5rem] z-10 flex items-center justify-between gap-3 rounded-2xl border bg-card/95 p-3 shadow-lift backdrop-blur lg:bottom-4">
        <p className="text-sm text-muted-foreground">{dirty ? "You have unsaved changes." : "All changes saved."}</p>
        <div className="flex gap-2"><Button variant="ghost" disabled={!dirty} onClick={() => { setP(initial); setBudget(initial.default_budget ? String(initial.default_budget) : ""); }}>Discard</Button><Button loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>Save preferences</Button></div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ security */
function PasswordCard() {
  const [cur, setCur] = React.useState("");
  const [next, setNext] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [err, setErr] = React.useState<Record<string, string>>({});
  const change = useMutation({
    mutationFn: () => api.post("/auth/password", { current_password: cur, new_password: next }),
    onSuccess: () => { toast.success("Password changed"); setCur(""); setNext(""); setErr({}); },
    onError: (e) => setErr({ form: errMsg(e) }),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!cur) er.cur = "Enter your current password.";
    const pw = passwordProblem(next);
    if (pw) er.next = pw;
    else if (next === cur) er.next = "Choose a password different from the current one.";
    setErr(er);
    if (!Object.keys(er).length) change.mutate();
  };
  return (
    <Card id="security" icon={KeyRound} title="Password" description="Use a strong password you don't use anywhere else.">
      <form onSubmit={submit} className="grid max-w-md gap-4">
        {err.form && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{err.form}</p>}
        <Field label="Current password" htmlFor="pw-cur" error={err.cur}><Input id="pw-cur" type={show ? "text" : "password"} value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></Field>
        <Field label="New password" htmlFor="pw-new" error={err.next} hint="8+ characters with an uppercase letter and a number.">
          <div className="relative"><Input id="pw-new" type={show ? "text" : "password"} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" className="pr-10" /><button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide passwords" : "Show passwords"} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground">{show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div>
        </Field>
        <div><Button type="submit" loading={change.isPending}>Change password</Button></div>
      </form>
    </Card>
  );
}

function SettingsInner() {
  const router = useRouter();
  const confirm = useConfirm();
  const { logout } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["prefs"], queryFn: () => api.get<Prefs>("/me/preferences") });
  const clear = useMutation({ mutationFn: () => api.del("/me/history"), onSuccess: () => { qc.invalidateQueries({ queryKey: ["search-history"] }); qc.invalidateQueries({ queryKey: ["recommendations"] }); toast.success("Search history and cached recommendations cleared"); }, onError: (e) => toast.error(errMsg(e)) });
  const deactivate = useMutation({ mutationFn: () => api.post("/me/deactivate"), onSuccess: () => { logout(); toast.success("Your account has been deactivated."); router.replace("/"); }, onError: (e) => toast.error(errMsg(e)) });

  const askClear = async () => { const { ok } = await confirm({ title: "Clear search history?", description: "This forgets what you've searched and resets personalised suggestions. Your orders and favourites are not affected.", confirmLabel: "Clear history" }); if (ok) clear.mutate(); };
  const askDeactivate = async () => {
    const { ok, reason } = await confirm({ title: "Deactivate your account?", description: "You'll be signed out and won't be able to order. Active orders must be completed first. Contact support to reactivate.", confirmLabel: "Deactivate", destructive: true, reason: { label: "Type DEACTIVATE to confirm", placeholder: "DEACTIVATE", required: true, minLength: 10 } });
    if (!ok) return;
    if (reason.trim().toUpperCase() !== "DEACTIVATE") return void toast.error("Type DEACTIVATE exactly to confirm.");
    deactivate.mutate();
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Settings" description="Tune Chaska to your taste, control notifications and manage your account." />
      <div className="grid gap-6">
        <Card id="appearance" icon={Palette} title="Appearance" description="Choose light, dark or follow your device.">
          <div><ThemeToggle /></div>
        </Card>
        {q.isLoading && <div className="skeleton h-96 rounded-2xl" />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data && <PrefsForm key={JSON.stringify(q.data)} initial={q.data} />}
        <PasswordCard />
        <Card id="privacy" icon={ShieldCheck} title="Privacy & data" description="You're in control of what Chaska remembers.">
          <div className="flex flex-wrap items-center justify-between gap-3"><p className="max-w-md text-sm text-muted-foreground">Delete your search history and the recommendations built from it.</p><Button variant="outline" loading={clear.isPending} onClick={askClear}><Trash2 /> Clear history</Button></div>
        </Card>
        <section aria-labelledby="danger-h" className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5">
          <h2 id="danger-h" className="flex items-center gap-2 font-bold text-destructive"><UserX className="h-4 w-4" /> Deactivate account</h2>
          <p className="mt-1 text-sm text-muted-foreground">Signs you out everywhere and stops all activity on your account.</p>
          <Button className="mt-3" variant="destructive" loading={deactivate.isPending} onClick={askDeactivate}>Deactivate my account</Button>
        </section>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Protected>
      <SettingsInner />
    </Protected>
  );
}
