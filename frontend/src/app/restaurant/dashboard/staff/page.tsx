"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChefHat, Eye, EyeOff, Plus, ShieldCheck, UserCog, UserX } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Pick } from "@/components/ui/select";
import { useConfirm } from "@/components/common/confirm";
import { Field, PageHeader } from "@/components/common/page-header";
import { EmptyState, ErrorState } from "@/components/common/states";
import { useRestaurant } from "@/components/restaurant/context";
import { api, errMsg } from "@/lib/api";
import { cn, formatDate, initials, isEmail, isValidPhone, passwordProblem } from "@/lib/utils";

interface Member { id: string; user_id: string; name: string; email: string; phone: string | null; role: "owner" | "manager" | "kitchen"; is_active: boolean; is_you: boolean; created_at: string }
const ROLE_INFO = {
  owner: { label: "Owner", desc: "Full access, including staff, payouts and settings." },
  manager: { label: "Manager", desc: "Menu, offers, analytics, reviews and orders. Cannot manage staff." },
  kitchen: { label: "Kitchen", desc: "Orders board and stock only. Can’t see analytics or change the menu." },
} as const;

function AddDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const blank = { full_name: "", email: "", phone: "", password: "", role: "kitchen" as "manager" | "kitchen" };
  const [f, setF] = React.useState(blank);
  const [show, setShow] = React.useState(false);
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  React.useEffect(() => { if (open) { setF(blank); setErrs({}); setShow(false); } // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const m = useMutation({
    mutationFn: () => api.post("/restaurant-portal/staff", { full_name: f.full_name.trim(), email: f.email.trim().toLowerCase(), phone: f.phone.trim() || null, password: f.password, role: f.role }),
    onSuccess: () => { toast.success(`${f.full_name.trim()} can now sign in.`); qc.invalidateQueries({ queryKey: ["rp-staff"] }); onClose(); },
    onError: (e) => setErrs({ form: errMsg(e) }),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (f.full_name.trim().length < 2) er.full_name = "Enter their full name.";
    if (!isEmail(f.email.trim())) er.email = "Enter a valid email address.";
    if (f.phone.trim() && !isValidPhone(f.phone.trim())) er.phone = "Enter a valid 10-digit mobile number.";
    const pw = passwordProblem(f.password);
    if (pw) er.password = pw;
    setErrs(er);
    if (!Object.keys(er).length) m.mutate();
  };
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !m.isPending && onClose()}>
      <DialogContent size="md">
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Add a team member</DialogTitle>
            <DialogDescription>They sign in with this email and password at the normal login page. Share the password securely and ask them to change it.</DialogDescription>
          </DialogHeader>
          {errs.form && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{errs.form}</p>}
          <Field label="Full name" htmlFor="st-name" error={errs.full_name} required><Input id="st-name" maxLength={120} value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} autoComplete="off" /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email" htmlFor="st-email" error={errs.email} required><Input id="st-email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="off" /></Field>
            <Field label="Mobile (optional)" htmlFor="st-phone" error={errs.phone}><Input id="st-phone" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} autoComplete="off" /></Field>
          </div>
          <Field label="Temporary password" htmlFor="st-pw" error={errs.password} hint="8+ characters with an uppercase letter and a number." required>
            <div className="relative">
              <Input id="st-pw" type={show ? "text" : "password"} className="pr-10" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" />
              <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground">{show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
            </div>
          </Field>
          <Field label="Role" htmlFor="st-role" hint={ROLE_INFO[f.role].desc}>
            <Pick id="st-role" value={f.role} onChange={(v) => setF({ ...f, role: v as "manager" | "kitchen" })} options={[{ value: "kitchen", label: "Kitchen" }, { value: "manager", label: "Manager" }]} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={m.isPending}>Cancel</Button>
            <Button type="submit" loading={m.isPending}>Add member</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function StaffPage() {
  const { can } = useRestaurant();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["rp-staff"], queryFn: () => api.get<{ items: Member[]; can_manage: boolean }>("/restaurant-portal/staff"), enabled: can.manage });
  const [adding, setAdding] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const patch = async (m: Member, body: { role?: string; is_active?: boolean }, msg: string) => {
    setBusy(m.id);
    try { await api.patch(`/restaurant-portal/staff/${m.id}`, body); toast.success(msg); qc.invalidateQueries({ queryKey: ["rp-staff"] }); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  const remove = async (m: Member) => {
    const { ok } = await confirm({ title: `Remove ${m.name}?`, description: "They lose access immediately. You can re-activate them later.", confirmLabel: "Remove access", destructive: true });
    if (!ok) return;
    setBusy(m.id);
    try { await api.del(`/restaurant-portal/staff/${m.id}`); toast.success(`${m.name} no longer has access.`); qc.invalidateQueries({ queryKey: ["rp-staff"] }); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  if (!can.manage) return <EmptyState icon={<UserCog className="h-7 w-7" />} title="Managers and owners only" description="Ask the owner if you need access." />;
  if (q.isLoading) return <div className="skeleton h-64 rounded-2xl" />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const owner = q.data.can_manage;
  return (
    <div>
      <PageHeader title="Staff" description="Give your team their own logins — no more sharing the owner password." actions={owner && <Button onClick={() => setAdding(true)}><Plus /> Add member</Button>} />
      {!owner && <p className="mb-4 rounded-xl border bg-muted/50 p-3 text-sm text-muted-foreground">Only the owner can add or change team members.</p>}
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        {(["owner", "manager", "kitchen"] as const).map((r) => (
          <div key={r} className="rounded-xl border bg-card p-3">
            <p className="flex items-center gap-1.5 text-sm font-bold">{r === "owner" ? <ShieldCheck className="h-4 w-4 text-primary" /> : r === "manager" ? <UserCog className="h-4 w-4 text-primary" /> : <ChefHat className="h-4 w-4 text-primary" />} {ROLE_INFO[r].label}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{ROLE_INFO[r].desc}</p>
          </div>
        ))}
      </div>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
        {q.data.items.map((m) => (
          <li key={m.id} className={cn("flex flex-wrap items-center gap-3 p-4", !m.is_active && "bg-muted/40")}>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-bold text-primary" aria-hidden>{initials(m.name)}</span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-semibold">{m.name} {m.is_you && <Badge variant="soft">You</Badge>} {!m.is_active && <Badge variant="secondary">No access</Badge>}</p>
              <p className="truncate text-xs text-muted-foreground">{m.email}{m.phone ? ` · ${m.phone}` : ""} · added {formatDate(m.created_at)}</p>
            </div>
            {m.role === "owner" ? (
              <Badge variant="default">Owner</Badge>
            ) : owner ? (
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-32"><Pick value={m.role} disabled={busy === m.id || !m.is_active} onChange={(v) => v !== m.role && patch(m, { role: v }, `${m.name} is now a ${v}.`)} options={[{ value: "kitchen", label: "Kitchen" }, { value: "manager", label: "Manager" }]} /></div>
                {m.is_active ? (
                  <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" loading={busy === m.id} onClick={() => remove(m)}><UserX /> Remove</Button>
                ) : (
                  <Button size="sm" variant="outline" loading={busy === m.id} onClick={() => patch(m, { is_active: true }, `${m.name} has access again.`)}>Restore access</Button>
                )}
              </div>
            ) : (
              <Badge variant="outline">{ROLE_INFO[m.role].label}</Badge>
            )}
          </li>
        ))}
      </ul>
      <AddDialog open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}
