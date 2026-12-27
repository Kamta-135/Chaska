"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCheck, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Pick } from "@/components/ui/select";
import { useConfirm } from "@/components/common/confirm";
import { Field, PageHeader } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { DataTable } from "@/components/admin/kit";
import { OrderDrawer } from "@/components/admin/order-drawer";
import { api, errMsg } from "@/lib/api";
import { useUrlParams } from "@/lib/hooks";
import type { Paged } from "@/lib/types";
import { formatDate, humanize, inr, timeAgo } from "@/lib/utils";

interface Refund { id: string; order_id: string; order_number: string; amount: number; reason: string; status: string; destination: string; admin_note: string | null; provider_refund_id: string | null; created_at: string; completed_at: string | null; customer: string; order_total: number; payment_method: string }
type Resp = Paged<Refund> & { status_counts: Record<string, number> };
const STATUSES = ["all", "requested", "approved", "processing", "completed", "rejected"];

function ApproveDialog({ r, onClose }: { r: Refund; onClose: () => void }) {
  const qc = useQueryClient();
  const [amount, setAmount] = React.useState(String(r.amount));
  const [dest, setDest] = React.useState<"source" | "wallet">(r.payment_method === "cod" ? "wallet" : (r.destination as "source" | "wallet") || "source");
  const [note, setNote] = React.useState("");
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: () => api.post(`/admin/refunds/${r.id}/approve`, { amount: Number(amount), destination: dest, note: note.trim() || undefined }),
    onSuccess: () => { toast.success(dest === "wallet" ? "Approved — credited to the customer’s wallet." : "Approved — refund sent to the payment gateway."); qc.invalidateQueries({ queryKey: ["admin"] }); onClose(); },
    onError: (e) => setErrs({ form: errMsg(e) }),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    if (!(n > 0)) return setErrs({ amount: "Enter an amount greater than zero." });
    if (n > r.order_total) return setErrs({ amount: `Can’t exceed the order total of ${inr(r.order_total, { always2: true })}.` });
    setErrs({});
    m.mutate();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && !m.isPending && onClose()}>
      <DialogContent size="sm">
        <form onSubmit={submit} noValidate className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Approve refund</DialogTitle>
            <DialogDescription>Order #{r.order_number} · {r.customer} · paid by {humanize(r.payment_method)}. Customer said: “{r.reason}”.</DialogDescription>
          </DialogHeader>
          {errs.form && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{errs.form}</p>}
          <Field label="Refund amount (₹)" htmlFor="ra-amt" error={errs.amount} hint={`Requested ${inr(r.amount, { always2: true })} of ${inr(r.order_total, { always2: true })}. Lower it for a partial refund.`}>
            <Input id="ra-amt" type="number" inputMode="decimal" min={1} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
          </Field>
          <Field label="Refund to" htmlFor="ra-dest" hint={r.payment_method === "cod" ? "Cash orders have no payment to reverse — use the wallet." : dest === "wallet" ? "Instant, usable on the next order." : "Back to the original payment method (3–5 working days)."}>
            <Pick id="ra-dest" value={dest} onChange={(v) => setDest(v as "source" | "wallet")} options={[{ value: "wallet", label: "Chaska wallet (instant)" }, ...(r.payment_method === "cod" ? [] : [{ value: "source", label: "Original payment method" }])]} />
          </Field>
          <Field label="Note to the customer (optional)" htmlFor="ra-note"><Textarea id="ra-note" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={m.isPending}>Cancel</Button>
            <Button type="submit" loading={m.isPending}><Check /> Approve refund</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Inner() {
  const { get, patch } = useUrlParams();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const status = STATUSES.includes(get("status")) ? get("status") : "all";
  const [page, setPage] = React.useState(1);
  const [approving, setApproving] = React.useState<Refund | null>(null);
  const [order, setOrder] = React.useState<string | null>(null);
  React.useEffect(() => setPage(1), [status]);
  const list = useQuery({ queryKey: ["admin", "refunds", status, page], queryFn: () => api.get<Resp>("/admin/refunds", { status, page, page_size: 20 }), placeholderData: (p) => p, refetchInterval: 30_000 });
  const reject = useMutation({
    mutationFn: (v: { id: string; note: string }) => api.post(`/admin/refunds/${v.id}/reject`, { note: v.note }),
    onSuccess: () => { toast.success("Refund declined. The customer has been told why."); qc.invalidateQueries({ queryKey: ["admin"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const complete = useMutation({
    mutationFn: (id: string) => api.post(`/admin/refunds/${id}/complete`),
    onSuccess: () => { toast.success("Refund marked as completed."); qc.invalidateQueries({ queryKey: ["admin"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const d = list.data;
  const total = d ? Object.values(d.status_counts).reduce((a, b) => a + b, 0) : undefined;

  const doReject = async (r: Refund) => {
    const c = await confirm({ title: `Decline refund for #${r.order_number}?`, description: `The customer asked for ${inr(r.amount, { always2: true })}: “${r.reason}”.`, confirmLabel: "Decline", destructive: true, reason: { label: "Explanation for the customer", required: true, minLength: 5, placeholder: "e.g. The restaurant’s photo shows the item was delivered." } });
    if (c.ok) reject.mutate({ id: r.id, note: c.reason });
  };

  return (
    <div>
      <PageHeader title="Refunds" description="Review customer refund requests. Approving sends money to the wallet instantly or back through the gateway." />
      <Segmented className="mb-4" label="Refund status" size="sm" value={status} onChange={(v) => patch({ status: v === "all" ? "" : v })} options={STATUSES.map((s) => ({ value: s, label: s === "all" ? "All" : humanize(s), count: s === "all" ? total : d?.status_counts[s] }))} />
      {list.isLoading ? <div className="skeleton h-96 rounded-2xl" /> : list.isError || !d ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <>
          <DataTable
            caption="Refunds"
            fetching={list.isFetching}
            minWidth="52rem"
            rows={d.items}
            rowKey={(r) => r.id}
            empty={<EmptyState emoji="💸" title={status === "requested" ? "No refunds waiting" : "No refunds here"} description={status === "requested" ? "New requests will show up here." : "Nothing matches this filter."} />}
            cols={[
              { key: "o", header: "Order", cell: (r) => <button type="button" onClick={() => setOrder(r.order_id)} className="font-mono font-bold text-primary hover:underline">#{r.order_number}</button> },
              { key: "c", header: "Customer", cell: (r) => r.customer || "—" },
              { key: "a", header: "Amount", align: "right", cell: (r) => <div><p className="font-semibold">{inr(r.amount, { always2: true })}</p><p className="text-xs text-muted-foreground">of {inr(r.order_total)}</p></div> },
              { key: "y", header: "Reason", cell: (r) => <span className="block max-w-[16rem] text-muted-foreground" title={r.reason}>{r.reason}{r.admin_note ? <span className="block text-xs italic">Admin: {r.admin_note}</span> : null}</span> },
              { key: "m", header: "Paid via", cell: (r) => humanize(r.payment_method) },
              { key: "s", header: "Status", cell: (r) => <div className="flex flex-col items-start gap-0.5"><StatusBadge status={r.status} />{r.status !== "requested" && <span className="text-[11px] text-muted-foreground">→ {r.destination === "wallet" ? "wallet" : "original method"}</span>}</div> },
              { key: "t", header: "Requested", cell: (r) => <span className="whitespace-nowrap text-muted-foreground" title={formatDate(r.created_at, true)}>{timeAgo(r.created_at)}</span> },
              {
                key: "x", header: <span className="sr-only">Actions</span>, align: "right",
                cell: (r) => (
                  <div className="flex justify-end gap-1.5">
                    {r.status === "requested" && <><Button size="sm" onClick={() => setApproving(r)}><Check /> Approve</Button><Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => doReject(r)}><X /> Decline</Button></>}
                    {r.status === "processing" && <Button size="sm" variant="outline" loading={complete.isPending && complete.variables === r.id} onClick={() => complete.mutate(r.id)}><CheckCheck /> Mark completed</Button>}
                  </div>
                ),
              },
            ]}
          />
          <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
        </>
      )}
      {approving && <ApproveDialog r={approving} onClose={() => setApproving(null)} />}
      <OrderDrawer id={order} onClose={() => setOrder(null)} />
    </div>
  );
}

export default function AdminRefundsPage() {
  return (
    <React.Suspense fallback={<div className="skeleton h-96 rounded-2xl" />}>
      <Inner />
    </React.Suspense>
  );
}
