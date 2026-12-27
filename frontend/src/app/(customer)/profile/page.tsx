"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { Bell, Compass, CreditCard, Heart, HelpCircle, LogOut, MapPin, Receipt, Settings, Sparkles, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ImageUpload } from "@/components/common/image-upload";
import { Field, PageHeader } from "@/components/common/page-header";
import { Protected } from "@/components/customer/protected";
import { api, ApiError, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate, inr, isValidPhone } from "@/lib/utils";

const LINKS = [
  { href: "/orders", label: "My orders", sub: "Track & reorder", icon: Receipt },
  { href: "/addresses", label: "Addresses", sub: "Where we deliver", icon: MapPin },
  { href: "/payments", label: "Payments & wallet", sub: "Methods, top-ups", icon: CreditCard },
  { href: "/favorites", label: "Favourites", sub: "Saved places & dishes", icon: Heart },
  { href: "/foodcoins", label: "FoodCoins", sub: "Rewards & referrals", icon: Sparkles },
  { href: "/food-passport", label: "Food Passport", sub: "Your taste story", icon: Compass },
  { href: "/notifications", label: "Notifications", sub: "Order & offer updates", icon: Bell },
  { href: "/settings", label: "Settings", sub: "Diet, budget, privacy", icon: Settings },
  { href: "/help", label: "Help & support", sub: "FAQs and tickets", icon: HelpCircle },
];

function ProfileInner() {
  const { user, refresh, logout } = useAuth();
  const router = useRouter();
  const [name, setName] = React.useState(user?.full_name ?? "");
  const [phone, setPhone] = React.useState((user?.phone ?? "").replace(/\D/g, "").slice(-10));
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  React.useEffect(() => { if (user) { setName(user.full_name); setPhone((user.phone ?? "").replace(/\D/g, "").slice(-10)); } }, [user?.full_name, user?.phone]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: (b: { full_name?: string; phone?: string | null; avatar_url?: string | null }) => api.patch("/me/profile", b),
    onSuccess: async () => { await refresh(); toast.success("Profile updated"); },
    onError: (e) => { if (e instanceof ApiError && e.status === 422) setErrs(e.fields); toast.error(errMsg(e)); },
  });
  if (!user) return null;
  const dirty = name.trim() !== user.full_name || phone !== (user.phone ?? "").replace(/\D/g, "").slice(-10);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (name.trim().length < 2) er.full_name = "Enter your full name.";
    if (phone && !isValidPhone(phone)) er.phone = "Enter a valid 10-digit mobile number.";
    setErrs(er);
    if (Object.keys(er).length) return;
    save.mutate({ full_name: name.trim(), phone: phone || null });
  };

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Your profile" description="Manage your details and jump to everything in your account." />
      <div className="grid gap-6 md:grid-cols-[16rem_1fr]">
        <aside className="grid content-start gap-4">
          <div className="flex flex-col items-center rounded-2xl border bg-card p-5 text-center">
            <ImageUpload shape="circle" purpose="avatar" label="Add photo" value={user.avatar_url} onChange={(url) => save.mutate({ avatar_url: url })} />
            <p className="mt-3 font-display text-xl font-semibold">{user.full_name}</p>
            <p className="max-w-full truncate text-sm text-muted-foreground">{user.email}</p>
            <p className="mt-1 text-xs text-muted-foreground">Member since {formatDate(user.created_at)}</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Link href="/payments" className="rounded-2xl border bg-card p-3 transition hover:shadow-soft"><Wallet className="mb-1 h-4 w-4 text-primary" /><p className="text-xs text-muted-foreground">Wallet</p><p className="font-display text-lg font-semibold tabular-nums">{inr(user.wallet_balance)}</p></Link>
            <Link href="/foodcoins" className="rounded-2xl border bg-card p-3 transition hover:shadow-soft"><Sparkles className="mb-1 h-4 w-4 text-primary" /><p className="text-xs text-muted-foreground">FoodCoins</p><p className="font-display text-lg font-semibold tabular-nums">{(user.foodcoins ?? 0).toLocaleString("en-IN")}</p></Link>
          </div>
        </aside>
        <div className="grid content-start gap-6">
          <form onSubmit={submit} className="grid gap-4 rounded-2xl border bg-card p-5" aria-label="Edit profile">
            <h2 className="font-bold">Personal details</h2>
            <Field label="Full name" htmlFor="p-name" error={errs.full_name} required><Input id="p-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoComplete="name" aria-invalid={!!errs.full_name} /></Field>
            <Field label="Email" htmlFor="p-email" hint="Your sign-in email can't be changed here."><Input id="p-email" value={user.email} readOnly disabled /></Field>
            <Field label="Mobile number" htmlFor="p-phone" error={errs.phone} hint="Used for delivery updates and OTP sign-in.">
              <div className="flex gap-2"><span className="flex h-10 items-center rounded-lg border bg-muted px-3 text-sm font-semibold">+91</span><Input id="p-phone" type="tel" inputMode="numeric" maxLength={10} value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))} autoComplete="tel-national" aria-invalid={!!errs.phone} /></div>
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" disabled={!dirty} onClick={() => { setName(user.full_name); setPhone((user.phone ?? "").replace(/\D/g, "").slice(-10)); setErrs({}); }}>Reset</Button>
              <Button type="submit" loading={save.isPending} disabled={!dirty}>Save changes</Button>
            </div>
          </form>
          <nav aria-label="Account shortcuts" className="grid gap-3 sm:grid-cols-2">
            {LINKS.map((l) => (
              <Link key={l.href} href={l.href} className="flex items-center gap-3 rounded-2xl border bg-card p-3.5 transition hover:border-primary/40 hover:shadow-soft">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-soft text-primary"><l.icon className="h-5 w-5" /></span>
                <span><span className="block text-sm font-bold">{l.label}</span><span className="block text-xs text-muted-foreground">{l.sub}</span></span>
              </Link>
            ))}
          </nav>
          <Button variant="outline" className="justify-self-start text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => { logout(); toast.success("Signed out"); router.replace("/"); }}><LogOut /> Sign out</Button>
        </div>
      </div>
    </div>
  );
}

export default function ProfilePage() {
  return (
    <Protected>
      <ProfileInner />
    </Protected>
  );
}
