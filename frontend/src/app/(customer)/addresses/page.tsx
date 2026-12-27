"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Briefcase, Home, MapPin, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useConfirm } from "@/components/common/confirm";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState, ErrorState } from "@/components/common/states";
import { AddressForm, addressErrors, emptyAddress, fromAddress, toPayload, validateAddress, type AddressValues } from "@/components/customer/address-form";
import { Protected } from "@/components/customer/protected";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useLocation } from "@/lib/location";
import type { Address } from "@/lib/types";

function AddressDialog({ editing, open, onClose }: { editing: Address | null; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { loc, setLoc } = useLocation();
  const [v, setV] = React.useState<AddressValues>(() => (editing ? fromAddress(editing) : emptyAddress(loc, user?.full_name, (user?.phone ?? "").replace(/\D/g, "").slice(-10))));
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const [formErr, setFormErr] = React.useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => (editing ? api.put<Address>(`/me/addresses/${editing.id}`, toPayload(v)) : api.post<Address>("/me/addresses", toPayload(v))),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["addresses"] });
      toast.success(editing ? "Address updated" : "Address saved");
      if (r.is_default) setLoc({ lat: r.lat, lng: r.lng, label: r.area || r.line1, city: r.city, addressId: r.id });
      onClose();
    },
    onError: (e) => { setErrs(addressErrors(e)); setFormErr(errMsg(e)); },
  });
  const submit = () => {
    const e = validateAddress(v, false);
    setErrs(e);
    setFormErr(null);
    if (Object.keys(e).length) return;
    save.mutate();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent size="lg" className="max-h-[92vh]">
        <DialogHeader><DialogTitle>{editing ? "Edit address" : "Add a new address"}</DialogTitle><DialogDescription>The map pin decides your delivery fee and time — search your area to set it.</DialogDescription></DialogHeader>
        <DialogBody className="py-4">
          {formErr && <p role="alert" className="mb-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{formErr}</p>}
          <AddressForm value={v} onChange={setV} errors={errs} needPhone={false} />
        </DialogBody>
        <DialogFooter className="border-t pt-4"><Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button><Button loading={save.isPending} onClick={submit}>{editing ? "Save changes" : "Save address"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AddressesInner() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { loc, setLoc } = useLocation();
  const q = useQuery({ queryKey: ["addresses"], queryFn: () => api.get<{ items: Address[] }>("/me/addresses") });
  const [dlg, setDlg] = React.useState<{ editing: Address | null } | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);

  const makeDefault = async (a: Address) => {
    setBusy(a.id);
    try {
      await api.put(`/me/addresses/${a.id}`, { ...toPayload(fromAddress(a)), is_default: true });
      await qc.invalidateQueries({ queryKey: ["addresses"] });
      setLoc({ lat: a.lat, lng: a.lng, label: a.area || a.line1, city: a.city, addressId: a.id });
      toast.success("Default address updated");
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  const remove = async (a: Address) => {
    const { ok } = await confirm({ title: `Delete “${a.label}” address?`, description: [a.line1, a.area, a.city].filter(Boolean).join(", "), confirmLabel: "Delete", destructive: true });
    if (!ok) return;
    setBusy(a.id);
    try {
      await api.del(`/me/addresses/${a.id}`);
      if (loc.addressId === a.id) setLoc({ ...loc, addressId: null });
      await qc.invalidateQueries({ queryKey: ["addresses"] });
      toast.success("Address deleted");
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  const items = q.data?.items ?? [];
  return (
    <div>
      <PageHeader title="Saved addresses" description="Pick one at checkout — or add a new one on the go." actions={<Button onClick={() => setDlg({ editing: null })}><Plus /> Add address</Button>} />
      {q.isLoading && <div className="grid gap-3 sm:grid-cols-2">{[0, 1].map((i) => <div key={i} className="skeleton h-36 rounded-2xl" />)}</div>}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isSuccess && items.length === 0 && <EmptyState emoji="📍" title="No saved addresses" description="Add your home or work address to check out faster." action={{ label: "Add your first address", onClick: () => setDlg({ editing: null }) }} />}
      <ul className="grid gap-3 sm:grid-cols-2">
        {items.map((a) => {
          const Icon = a.label === "home" ? Home : a.label === "work" ? Briefcase : MapPin;
          return (
            <li key={a.id} className="flex flex-col rounded-2xl border bg-card p-4">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary"><Icon className="h-5 w-5" /></span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-bold capitalize">{a.label}{a.is_default && <span className="rounded bg-success-soft px-1.5 py-0.5 text-[10px] font-bold uppercase text-success">Default</span>}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{[a.line1, a.line2, a.landmark && `Near ${a.landmark}`, a.area, a.city, a.pincode].filter(Boolean).join(", ")}</p>
                  {(a.contact_name || a.contact_phone) && <p className="mt-1 text-xs text-muted-foreground">{[a.contact_name, a.contact_phone && `+91 ${a.contact_phone}`].filter(Boolean).join(" · ")}</p>}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2 border-t pt-3">
                <Button size="sm" variant="outline" onClick={() => setDlg({ editing: a })}><Pencil /> Edit</Button>
                {!a.is_default && <Button size="sm" variant="soft" loading={busy === a.id} onClick={() => makeDefault(a)}><Star /> Make default</Button>}
                <Button size="sm" variant="ghost" className="ml-auto text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={busy === a.id} onClick={() => remove(a)}><Trash2 /> Delete</Button>
              </div>
            </li>
          );
        })}
      </ul>
      {dlg && <AddressDialog key={dlg.editing?.id ?? "new"} editing={dlg.editing} open onClose={() => setDlg(null)} />}
    </div>
  );
}

export default function AddressesPage() {
  return (
    <Protected>
      <AddressesInner />
    </Protected>
  );
}
