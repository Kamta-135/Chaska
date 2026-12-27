"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, KeyRound, Mail, Phone, ShieldCheck, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/common/page-header";
import { Segmented } from "@/components/common/segmented";
import { PageLoader } from "@/components/common/states";
import { api, errMsg } from "@/lib/api";
import { roleHome, useAuth } from "@/lib/auth";
import { useConfig } from "@/lib/hooks";
import type { Role } from "@/lib/types";
import { isEmail, isValidPhone, safeNext } from "@/lib/utils";

const ROLE_ICON: Record<Role, string> = { customer: "🍽️", restaurant: "👨‍🍳", delivery: "🛵", admin: "🛡️" };

function LoginForm() {
  const { user, loading, login, loginWithOtp, loginWithGoogleDemo } = useAuth();
  const { data: cfg } = useConfig();
  const router = useRouter();
  const sp = useSearchParams();
  const next = safeNext(sp.get("next"));
  const [mode, setMode] = React.useState<"email" | "otp">("email");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [phone, setPhone] = React.useState("");
  const [code, setCode] = React.useState("");
  const [sent, setSent] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!loading && user) router.replace(next && user.role === "customer" ? next : roleHome(user.role));
  }, [loading, user, next, router]);

  const done = (u: { role: Role; full_name: string }) => {
    toast.success(`Welcome back, ${u.full_name.split(" ")[0]}!`);
    router.replace(next && u.role === "customer" ? next : roleHome(u.role));
  };

  async function submitEmail(e?: React.FormEvent, creds?: { email: string; password: string }) {
    e?.preventDefault();
    const em = creds?.email ?? email, pw = creds?.password ?? password;
    if (!isEmail(em)) return setErr("Enter a valid email address.");
    if (!pw) return setErr("Enter your password.");
    setErr(null);
    setBusy(creds ? `demo-${em}` : "email");
    try {
      done(await login(em, pw));
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(null);
    }
  }

  async function requestOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!isValidPhone(phone)) return setErr("Enter a valid 10-digit mobile number.");
    setErr(null);
    setBusy("otp-send");
    try {
      const r = await api.post<{ sent: boolean; hint?: string }>("/auth/otp/request", { phone });
      setSent(r.hint || "We've sent a 6-digit code by SMS.");
      toast.success("Code sent");
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(null);
    }
  }
  async function verifyOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) return setErr("Enter the 6-digit code.");
    setErr(null);
    setBusy("otp-verify");
    try {
      done(await loginWithOtp(phone, code));
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(null);
    }
  }
  async function google() {
    setBusy("google");
    setErr(null);
    try {
      if (cfg?.auth_provider === "supabase") {
        const r = await api.get<{ url: string }>("/auth/google/url", { redirect_to: `${window.location.origin}/auth/callback` });
        window.location.href = r.url;
        return;
      }
      done(await loginWithGoogleDemo());
    } catch (e2) {
      setErr(errMsg(e2));
      setBusy(null);
    }
  }

  if (loading || user) return <PageLoader label="Signing you in…" />;

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold">Welcome back</h1>
      <p className="mt-1 text-sm text-muted-foreground">Log in to order, track and earn FoodCoins — or to manage your restaurant, deliveries or platform.</p>

      <Segmented className="mt-6 w-full [&>button]:flex-1 [&>button]:justify-center" label="Login method" value={mode} onChange={(v) => { setMode(v); setErr(null); }} options={[{ value: "email", label: <><Mail className="h-4 w-4" /> Email</> }, { value: "otp", label: <><Phone className="h-4 w-4" /> Mobile OTP</> }]} />

      {mode === "email" ? (
        <form onSubmit={submitEmail} className="mt-5 grid gap-4" noValidate>
          <Field label="Email" htmlFor="email">
            <Input id="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" aria-invalid={!!err && !isEmail(email)} />
          </Field>
          <Field label="Password" htmlFor="password">
            <div className="relative">
              <Input id="password" type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your password" className="pr-10" />
              <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground">
                {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </Field>
          {err && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{err}</p>}
          <Button type="submit" size="lg" loading={busy === "email"}>
            Log in
          </Button>
        </form>
      ) : !sent ? (
        <form onSubmit={requestOtp} className="mt-5 grid gap-4" noValidate>
          <Field label="Mobile number" htmlFor="phone" hint="We'll text you a 6-digit code.">
            <div className="flex gap-2">
              <span className="flex h-10 items-center rounded-lg border bg-muted px-3 text-sm font-semibold">+91</span>
              <Input id="phone" type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={10} value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))} placeholder="98270 10001" />
            </div>
          </Field>
          {err && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{err}</p>}
          <Button type="submit" size="lg" loading={busy === "otp-send"}>
            <KeyRound /> Send code
          </Button>
        </form>
      ) : (
        <form onSubmit={verifyOtp} className="mt-5 grid gap-4" noValidate>
          <p className="rounded-lg bg-primary-soft px-3 py-2 text-sm text-primary">{sent}</p>
          <Field label="Enter 6-digit code" htmlFor="code">
            <Input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="123456" className="text-center font-mono text-lg tracking-[0.5em]" autoFocus />
          </Field>
          {err && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{err}</p>}
          <Button type="submit" size="lg" loading={busy === "otp-verify"}>
            Verify & log in
          </Button>
          <button type="button" className="text-sm font-semibold text-primary hover:underline" onClick={() => { setSent(null); setCode(""); setErr(null); }}>
            Use a different number
          </button>
        </form>
      )}

      {cfg?.google_login && (
        <>
          <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
          </div>
          <Button variant="outline" size="lg" className="w-full" loading={busy === "google"} onClick={google}>
            <svg viewBox="0 0 24 24" className="!size-5" aria-hidden>
              <path fill="#4285F4" d="M23 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.2a5.3 5.3 0 0 1-2.3 3.5v2.9h3.7c2.2-2 3.4-5 3.4-8.6z" />
              <path fill="#34A853" d="M12 24c3.1 0 5.7-1 7.6-2.8l-3.7-2.9c-1 .7-2.3 1.1-3.9 1.1-3 0-5.5-2-6.4-4.7H1.8v3A11.5 11.5 0 0 0 12 24z" />
              <path fill="#FBBC05" d="M5.6 14.7a6.9 6.9 0 0 1 0-4.4v-3H1.8a11.5 11.5 0 0 0 0 10.4l3.8-3z" />
              <path fill="#EA4335" d="M12 4.8c1.7 0 3.2.6 4.4 1.7l3.3-3.3A11.5 11.5 0 0 0 1.8 7.3l3.8 3C6.5 6.8 9 4.8 12 4.8z" />
            </svg>
            Continue with Google {cfg.auth_provider !== "supabase" && <span className="text-xs font-normal text-muted-foreground">(demo)</span>}
          </Button>
        </>
      )}

      <p className="mt-6 text-center text-sm text-muted-foreground">
        New to Chaska?{" "}
        <Link href={next ? `/signup?next=${encodeURIComponent(next)}` : "/signup"} className="font-bold text-primary hover:underline">
          Create an account
        </Link>
      </p>

      {cfg?.demo_accounts && (
        <div className="mt-8 rounded-2xl border border-dashed border-mango/60 bg-mango-soft/60 p-4">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-warning">
            <Sparkles className="h-3.5 w-3.5" /> Demo mode · one-tap logins
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Seeded test accounts (password <code className="rounded bg-card px-1 font-mono">Demo@1234</code>). Disabled automatically when DEMO_MODE is off.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {cfg.demo_accounts.map((a) => (
              <button key={a.email} type="button" disabled={!!busy} onClick={() => submitEmail(undefined, { email: a.email, password: a.password })} className="flex items-center gap-2.5 rounded-xl border bg-card p-2.5 text-left transition hover:border-primary hover:shadow-soft disabled:opacity-60">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-lg">{ROLE_ICON[a.role]}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold capitalize">{busy === `demo-${a.email}` ? "Signing in…" : a.role}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{a.email}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="mt-6 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="h-3.5 w-3.5" /> Your session is encrypted in transit. We never store card details.
      </p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <React.Suspense fallback={<PageLoader />}>
      <LoginForm />
    </React.Suspense>
  );
}
