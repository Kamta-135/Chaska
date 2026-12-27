"use client";
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Bike, CreditCard, Hourglass, LogOut, Star } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pick } from "@/components/ui/select";
import { ImageUpload } from "@/components/common/image-upload";
import { PasswordCard } from "@/components/common/password-card";
import { Field, PageHeader } from "@/components/common/page-header";
import { useDelivery } from "@/components/delivery/context";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, formatDate, isValidPhone } from "@/lib/utils";

const VEHICLES = [{ value: "bike", label: "Motorbike" }, { value: "scooter", label: "Scooter" }, { value: "ev", label: "Electric vehicle" }, { value: "bicycle", label: "Bicycle" }];

function Section({ title, description, icon, children }: { title: string; description?: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border bg-card p-4 sm:p-5">
      <header className="mb-4 flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary [&_svg]:h-4 [&_svg]:w-4">{icon}</span>
        <div><h2 className="font-display text-lg font-semibold">{title}</h2>{description && <p className="text-sm text-muted-foreground">{description}</p>}</div>
      </header>
      {children}
    </section>
  );
}

function Verify({ ok, label }: { ok: boolean; label: string }) {
  return <Badge variant={ok ? "success" : "warning"}>{ok ? <BadgeCheck /> : <Hourglass />} {label} {ok ? "verified" : "pending"}</Badge>;
}

export default function DeliveryProfilePage() {
  const { me, refetch } = useDelivery();
  const p = me.partner;
  const { refresh, logout } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const init = React.useMemo(() => ({ full_name: p.name, phone: (p.phone ?? "").replace(/\D/g, "").slice(-10), city: p.city ?? "", vehicle_type: p.vehicle_type, vehicle_number: p.vehicle_number ?? "", licence_no: "", bank_account_no: "", bank_ifsc: p.bank_ifsc ?? "", upi_id: p.upi_id ?? "" }), [p]);
  const [f, setF] = React.useState(init);
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const touched = React.useRef(false);
  React.useEffect(() => { if (!touched.current) setF(init); }, [init]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => { touched.current = true; setF((x) => ({ ...x, [k]: v })); };

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put("/delivery/me", body),
    onSuccess: async () => { touched.current = false; setF((x) => ({ ...x, licence_no: "", bank_account_no: "" })); toast.success("Profile saved."); qc.invalidateQueries({ queryKey: ["dp"] }); refetch(); await refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const avatar = useMutation({
    mutationFn: (url: string | null) => api.patch("/me/profile", { avatar_url: url }),
    onSuccess: async () => { toast.success("Photo updated."); await refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (f.full_name.trim().length < 2) er.full_name = "Enter your full name.";
    if (!isValidPhone(f.phone)) er.phone = "Enter a valid 10-digit mobile number.";
    if (f.bank_account_no && !/^\d{9,18}$/.test(f.bank_account_no)) er.bank_account_no = "9–18 digits.";
    if (f.bank_ifsc && !/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(f.bank_ifsc)) er.bank_ifsc = "IFSC looks like SBIN0001234.";
    if (f.upi_id && !/^[\w.\-]{2,}@[A-Za-z]{2,}$/.test(f.upi_id)) er.upi_id = "UPI ID looks like name@bank.";
    setErrs(er);
    if (Object.keys(er).length) return toast.error(Object.values(er)[0]);
    const body: Record<string, unknown> = { full_name: f.full_name.trim(), phone: f.phone, city: f.city.trim() || undefined, vehicle_type: f.vehicle_type, vehicle_number: f.vehicle_number.trim().toUpperCase() || undefined, bank_ifsc: f.bank_ifsc ? f.bank_ifsc.toUpperCase() : undefined, upi_id: f.upi_id || undefined };
    if (f.licence_no.trim()) body.licence_no = f.licence_no.trim().toUpperCase();
    if (f.bank_account_no) body.bank_account_no = f.bank_account_no;
    save.mutate(body);
  };

  return (
    <form onSubmit={submit} noValidate className="mx-auto max-w-3xl">
      <PageHeader title="Profile" description="Keep your vehicle and payout details up to date." actions={<Button type="submit" loading={save.isPending}>Save changes</Button>} />

      <div className="mb-5 flex flex-wrap items-center gap-5 rounded-2xl border bg-card p-4 sm:p-5">
        <ImageUpload shape="circle" purpose="avatar" label="Add photo" value={me.partner.avatar_url} onChange={(u) => avatar.mutate(u)} />
        <div className="min-w-0 flex-1">
          <p className="font-display text-2xl font-semibold">{p.name}</p>
          <p className="text-sm text-muted-foreground">{p.email} · joined {formatDate(p.joined_at)}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge variant="soft"><Star className="fill-current" /> {p.rating ? p.rating.toFixed(2) : "New"} ({p.rating_count})</Badge>
            <Badge variant="outline">{p.total_deliveries} deliveries</Badge>
            <Verify ok={p.licence_verified} label="Licence" />
            <Verify ok={p.id_verified} label={p.id_type ? p.id_type[0].toUpperCase() + p.id_type.slice(1) : "ID"} />
          </div>
        </div>
      </div>

      <div className="space-y-5">
        <Section title="Personal" icon={<BadgeCheck />}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" htmlFor="dp-name" error={errs.full_name} required><Input id="dp-name" maxLength={120} value={f.full_name} onChange={(e) => set("full_name", e.target.value)} /></Field>
            <Field label="Mobile number" htmlFor="dp-phone" error={errs.phone} required><Input id="dp-phone" inputMode="tel" maxLength={10} value={f.phone} onChange={(e) => set("phone", e.target.value.replace(/\D/g, ""))} /></Field>
            <Field label="City" htmlFor="dp-city"><Input id="dp-city" maxLength={100} value={f.city} onChange={(e) => set("city", e.target.value)} /></Field>
            <Field label="ID proof" htmlFor="dp-id" hint="Verified by the Chaska team. Contact support to change."><Input id="dp-id" readOnly value={p.id_number_masked ? `${p.id_type ?? "ID"} · ${p.id_number_masked}` : "Not provided"} /></Field>
          </div>
        </Section>

        <Section title="Vehicle" icon={<Bike />}>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Vehicle type" htmlFor="dp-veh"><Pick id="dp-veh" value={f.vehicle_type} onChange={(v) => set("vehicle_type", v as typeof f.vehicle_type)} options={VEHICLES} /></Field>
            <Field label="Vehicle number" htmlFor="dp-vno"><Input id="dp-vno" maxLength={20} className="uppercase" placeholder="MP09 AB 1234" value={f.vehicle_number} onChange={(e) => set("vehicle_number", e.target.value.toUpperCase())} /></Field>
            <Field label="Driving licence no." htmlFor="dp-lic" hint={p.licence_no ? `Saved: ${p.licence_no}` : "Required for approval."}><Input id="dp-lic" maxLength={30} autoComplete="off" className="uppercase" placeholder={p.licence_no ?? ""} value={f.licence_no} onChange={(e) => set("licence_no", e.target.value.toUpperCase())} /></Field>
          </div>
        </Section>

        <Section title="Payout details" description="Where withdrawals are sent. Saved account numbers are masked." icon={<CreditCard />}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="UPI ID" htmlFor="dp-upi" error={errs.upi_id}><Input id="dp-upi" placeholder="name@bank" value={f.upi_id} onChange={(e) => set("upi_id", e.target.value.trim())} /></Field>
            <div />
            <Field label="Bank account no." htmlFor="dp-acc" error={errs.bank_account_no} hint={p.bank_account_masked ? `Saved: ${p.bank_account_masked}` : undefined}><Input id="dp-acc" inputMode="numeric" maxLength={18} autoComplete="off" placeholder={p.bank_account_masked ?? ""} value={f.bank_account_no} onChange={(e) => set("bank_account_no", e.target.value.replace(/\D/g, ""))} /></Field>
            <Field label="IFSC" htmlFor="dp-ifsc" error={errs.bank_ifsc}><Input id="dp-ifsc" maxLength={11} className="uppercase" value={f.bank_ifsc} onChange={(e) => set("bank_ifsc", e.target.value.toUpperCase())} /></Field>
          </div>
        </Section>

        <PasswordCard />

        <div className={cn("flex justify-end")}>
          <Button type="button" variant="outline" className="text-destructive hover:text-destructive" onClick={() => { logout(); router.push("/login"); }}><LogOut /> Log out</Button>
        </div>
      </div>
    </form>
  );
}
