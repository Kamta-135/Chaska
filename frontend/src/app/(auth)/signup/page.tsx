"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Bike, Check, ChefHat, Eye, EyeOff, UtensilsCrossed, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/common/page-header";
import { PageLoader } from "@/components/common/states";
import { Pick } from "@/components/ui/select";
import { ApiError, errMsg } from "@/lib/api";
import { roleHome, useAuth } from "@/lib/auth";
import { cn, isEmail, isValidPhone, safeNext } from "@/lib/utils";

type SignupRole = "customer" | "restaurant" | "delivery";
const ROLES: { value: SignupRole; label: string; sub: string; icon: React.ElementType }[] = [
  { value: "customer", label: "I'm hungry", sub: "Order food", icon: UtensilsCrossed },
  { value: "restaurant", label: "I run a restaurant", sub: "Sell on Chaska", icon: ChefHat },
  { value: "delivery", label: "I want to deliver", sub: "Earn per trip", icon: Bike },
];

function Rule({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className={cn("flex items-center gap-1.5 text-xs", ok ? "text-success" : "text-muted-foreground")}>
      {ok ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />} {children}
    </li>
  );
}

function SignupForm() {
  const { user, loading, signup } = useAuth();
  const router = useRouter();
  const sp = useSearchParams();
  const next = safeNext(sp.get("next"));
  const initialRole = (["customer", "restaurant", "delivery"].includes(sp.get("role") || "") ? sp.get("role") : "customer") as SignupRole;
  const [role, setRole] = React.useState<SignupRole>(initialRole);
  const [f, setF] = React.useState({ full_name: "", email: "", phone: "", password: "", referral: (sp.get("ref") || "").toUpperCase().slice(0, 24), rname: "", raddress: "", rarea: "", rcuisines: "", vtype: "bike", vnum: "" });
  const [show, setShow] = React.useState(false);
  const [agree, setAgree] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const [formErr, setFormErr] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: e.target.value }));

  React.useEffect(() => {
    if (!loading && user) router.replace(next && user.role === "customer" ? next : roleHome(user.role));
  }, [loading, user, next, router]);

  const pw = f.password;
  const rules = { len: pw.length >= 8, upper: /[A-Z]/.test(pw), digit: /\d/.test(pw) };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (f.full_name.trim().length < 2) er.full_name = "Enter your full name.";
    if (!isEmail(f.email)) er.email = "Enter a valid email address.";
    if (f.phone && !isValidPhone(f.phone)) er.phone = "Enter a valid 10-digit mobile number.";
    if (role !== "customer" && !f.phone) er.phone = "A phone number is required for partners.";
    if (!(rules.len && rules.upper && rules.digit)) er.password = "Password doesn't meet all the rules yet.";
    if (role === "restaurant") {
      if (f.rname.trim().length < 2) er.rname = "Enter your restaurant's name.";
      if (f.raddress.trim().length < 5) er.raddress = "Enter the street address.";
    }
    if (role === "delivery" && f.vnum.trim().length < 4) er.vnum = "Enter your vehicle registration number.";
    if (!agree) er.agree = "Please accept the terms to continue.";
    setErrs(er);
    setFormErr(null);
    if (Object.keys(er).length) return;
    setBusy(true);
    try {
      const payload: Record<string, unknown> = { email: f.email.trim(), password: pw, full_name: f.full_name.trim(), phone: f.phone || undefined, role, referral_code: f.referral.trim() || undefined };
      if (role === "restaurant") payload.restaurant = { name: f.rname.trim(), address_line: f.raddress.trim(), area: f.rarea.trim() || undefined, cuisines: f.rcuisines.split(",").map((s) => s.trim()).filter(Boolean) };
      if (role === "delivery") payload.partner = { vehicle_type: f.vtype, vehicle_number: f.vnum.trim().toUpperCase() };
      const r = await signup(payload);
      if (r.needsConfirmation) return setNotice(r.message || "Check your email to confirm your account, then log in.");
      toast.success("Welcome to Chaska!");
      router.replace(next && r.user?.role === "customer" ? next : roleHome(r.user?.role));
    } catch (e2) {
      if (e2 instanceof ApiError && e2.status === 422) setErrs(e2.fields);
      setFormErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  }

  if (loading || user) return <PageLoader label="Setting things up…" />;
  if (notice)
    return (
      <div className="text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-success-soft text-3xl">📬</div>
        <h1 className="font-display text-2xl font-semibold">Confirm your email</h1>
        <p className="mt-2 text-sm text-muted-foreground">{notice}</p>
        <Button asChild className="mt-5">
          <Link href="/login">Go to login</Link>
        </Button>
      </div>
    );

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold">Create your account</h1>
      <p className="mt-1 text-sm text-muted-foreground">Takes under a minute. No card needed.</p>

      <div role="radiogroup" aria-label="Account type" className="mt-5 grid grid-cols-3 gap-2">
        {ROLES.map((r) => (
          <button key={r.value} type="button" role="radio" aria-checked={role === r.value} onClick={() => setRole(r.value)} className={cn("flex flex-col items-center gap-1 rounded-xl border p-2.5 text-center transition", role === r.value ? "border-primary bg-primary-soft text-primary shadow-soft" : "hover:bg-accent/50")}>
            <r.icon className="h-5 w-5" />
            <span className="text-[13px] font-bold leading-tight">{r.label}</span>
            <span className="text-[11px] text-muted-foreground">{r.sub}</span>
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="mt-5 grid gap-4" noValidate>
        <Field label="Full name" htmlFor="full_name" error={errs.full_name} required>
          <Input id="full_name" autoComplete="name" value={f.full_name} onChange={set("full_name")} aria-invalid={!!errs.full_name} />
        </Field>
        <Field label="Email" htmlFor="email" error={errs.email} required>
          <Input id="email" type="email" autoComplete="email" inputMode="email" value={f.email} onChange={set("email")} aria-invalid={!!errs.email} />
        </Field>
        <Field label="Mobile number" htmlFor="phone" error={errs.phone} required={role !== "customer"} hint={role === "customer" ? "Optional – helps the rider reach you." : undefined}>
          <div className="flex gap-2">
            <span className="flex h-10 items-center rounded-lg border bg-muted px-3 text-sm font-semibold">+91</span>
            <Input id="phone" type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={10} value={f.phone} onChange={(e) => setF((s) => ({ ...s, phone: e.target.value.replace(/\D/g, "") }))} aria-invalid={!!errs.phone} />
          </div>
        </Field>

        {role === "restaurant" && (
          <fieldset className="grid gap-4 rounded-xl border bg-muted/30 p-4">
            <legend className="px-1 text-xs font-bold uppercase tracking-wide text-primary">Restaurant details</legend>
            <Field label="Restaurant name" htmlFor="rname" error={errs.rname} required>
              <Input id="rname" value={f.rname} onChange={set("rname")} />
            </Field>
            <Field label="Street address" htmlFor="raddress" error={errs.raddress} required>
              <Input id="raddress" value={f.raddress} onChange={set("raddress")} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Area" htmlFor="rarea">
                <Input id="rarea" value={f.rarea} onChange={set("rarea")} placeholder="e.g. Vijay Nagar" />
              </Field>
              <Field label="Cuisines" htmlFor="rcuisines" hint="Comma separated">
                <Input id="rcuisines" value={f.rcuisines} onChange={set("rcuisines")} placeholder="North Indian, Biryani" />
              </Field>
            </div>
            <p className="text-xs text-muted-foreground">Our team reviews new restaurants (FSSAI, GST, bank proof) before they go live. You can upload documents from your dashboard.</p>
          </fieldset>
        )}
        {role === "delivery" && (
          <fieldset className="grid gap-4 rounded-xl border bg-muted/30 p-4">
            <legend className="px-1 text-xs font-bold uppercase tracking-wide text-primary">Vehicle</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Vehicle type" htmlFor="vtype">
                <Pick id="vtype" value={f.vtype} onChange={(v) => setF((s) => ({ ...s, vtype: v }))} options={[{ value: "bike", label: "Motorbike" }, { value: "scooter", label: "Scooter" }, { value: "ev", label: "Electric" }, { value: "bicycle", label: "Bicycle" }]} />
              </Field>
              <Field label="Registration no." htmlFor="vnum" error={errs.vnum} required>
                <Input id="vnum" value={f.vnum} onChange={set("vnum")} placeholder="MP09 AB 1234" className="uppercase" />
              </Field>
            </div>
            <p className="text-xs text-muted-foreground">You'll add your licence and ID from the profile page. Approval usually takes a day.</p>
          </fieldset>
        )}

        <Field label="Password" htmlFor="password" error={errs.password} required>
          <div className="relative">
            <Input id="password" type={show ? "text" : "password"} autoComplete="new-password" value={f.password} onChange={set("password")} className="pr-10" aria-invalid={!!errs.password} />
            <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground">
              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            <Rule ok={rules.len}>8+ characters</Rule>
            <Rule ok={rules.upper}>An uppercase letter</Rule>
            <Rule ok={rules.digit}>A number</Rule>
          </ul>
        </Field>
        {role === "customer" && (
          <Field label="Referral code" htmlFor="ref" hint="Optional – you both earn FoodCoins after your first order.">
            <Input id="ref" value={f.referral} onChange={set("referral")} placeholder="CHASKA-XXXXXXX" className="uppercase" />
          </Field>
        )}

        <div>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <Checkbox checked={agree} onCheckedChange={(v) => setAgree(v === true)} className="mt-0.5" aria-label="Accept terms" />
            <span>
              I agree to Chaska's <Link href="/help#terms" className="font-semibold text-primary hover:underline">Terms</Link> and <Link href="/help#privacy" className="font-semibold text-primary hover:underline">Privacy policy</Link>.
            </span>
          </label>
          {errs.agree && <p role="alert" className="mt-1 text-xs font-medium text-destructive">{errs.agree}</p>}
        </div>

        {formErr && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{formErr}</p>}
        <Button type="submit" size="lg" loading={busy}>
          Create account
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"} className="font-bold text-primary hover:underline">
          Log in
        </Link>
      </p>
    </div>
  );
}

export default function SignupPage() {
  return (
    <React.Suspense fallback={<PageLoader />}>
      <SignupForm />
    </React.Suspense>
  );
}
