"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeIndianRupee, Check, Hourglass, Send, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/common/confirm";
import { PageHeader, StatCard } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { DataTable, SearchInput } from "@/components/admin/kit";
import { api, errMsg } from "@/lib/api";
import { useUrlParams } from "@/lib/hooks";
import type { Paged } from "@/lib/types";
import { formatDate, humanize, inr, timeAgo } from "@/lib/utils";

interface Payout { id: string; partner_id: string; partner: string; amount: number; destination: string; status: string; note: string | null; created_at: string; processed_at: string | null }
const STATUSES = ["all", "requested", "processing", "paid", "rejected"];

function Inner() {
  const { get, patch } = useUrlParams();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const status = STATUSES.includes(get("status")) ? get("status") : "all";
  const [q, setQ] = React.useState(get("q"));
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [status]);
  const list = useQuery({ queryKey: ["admin", "payouts", status, page], queryFn: () => api.get<Paged<Payout>>("/admin/payouts", { status, page, page_size: 20 }), placeholderData: (p) => p, refetchInterval: 30_000 });
  const all = useQuery({ queryKey: ["admin", "payouts", "summary"], queryFn: () => api.get<Paged<Payout>>("/admin/payouts", { status: "all", page: 1, page_size: 100 }), staleTime: 15_000 });
  const act = useMutation({
    mutationFn: (v: { id: string; status: "processing" | "paid" | "rejected"; note?: string }) => api.post(`/admin/payouts/${v.id}/status`, { status: v.status, note: v.note }),
    onSuccess: (_d, v) => { toast.success(v.status === "paid" ? "Marked as paid. The partner has been notified." : v.status === "rejected" ? "Payout rejected and the amount returned to the partner’s wallet." : "Marked as processing."); qc.invalidateQueries({ queryKey: ["admin"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const d = list.data;
  const rows = (d?.items ?? []).filter((r) => !q.trim() || r.partner.toLowerCase().includes(q.trim().toLowerCase()));
  const sum = (st: string) => (all.data?.items ?? []).filter((x) => x.status === st).reduce((a, x) => a + x.amount, 0);
  const cnt = (st: string) => (all.data?.items ?? []).filter((x) => x.status === st).length;

  const reject = async (p: Payout) => {
    const c = await confirm({ title: `Reject ${inr(p.amount)} payout?`, description: `${p.partner} will see your reason and the money goes back to their wallet.`, confirmLabel: "Reject payout", destructive: true, reason: { label: "Reason", required: true, minLength: 3, placeholder: "e.g. UPI ID is invalid." } });
    if (c.ok) act.mutate({ id: p.id, status: "rejected", note: c.reason });
  };
  const paid = async (p: Payout) => {
    const c = await confirm({ title: `Mark ${inr(p.amount)} as paid?`, description: `Only confirm once the money has left your bank account for ${p.partner} (${p.destination}).`, confirmLabel: "Mark as paid", reason: { label: "Bank / UPI reference (optional)" } });
    if (c.ok) act.mutate({ id: p.id, status: "paid", note: c.reason || undefined });
  };

  return (
    <div>
      <PageHeader title="Partner payouts" description="Withdrawals requested by delivery partners. Pay them out from your bank, then mark them as paid." />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Waiting for you" value={inr(sum("requested"))} icon={<Hourglass />} tone="warning" hint={`${cnt("requested")} request${cnt("requested") === 1 ? "" : "s"}`} />
        <StatCard label="In progress" value={inr(sum("processing"))} icon={<Send />} hint={`${cnt("processing")} processing`} />
        <StatCard label="Paid out" value={inr(sum("paid"))} icon={<BadgeIndianRupee />} tone="success" hint={`${cnt("paid")} completed`} className="col-span-2 lg:col-span-1" />
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={q} onChange={setQ} placeholder="Filter by partner name" />
        <Segmented label="Payout status" size="sm" value={status} onChange={(v) => patch({ status: v === "all" ? "" : v })} options={STATUSES.map((s) => ({ value: s, label: s === "all" ? "All" : humanize(s) }))} />
      </div>
      {list.isLoading ? <div className="skeleton h-72 rounded-2xl" /> : list.isError || !d ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <>
          <DataTable
            caption="Payout requests"
            fetching={list.isFetching}
            rows={rows}
            rowKey={(p) => p.id}
            empty={<EmptyState emoji="💰" title="No payout requests" description={q || status !== "all" ? "Nothing matches this filter." : "When partners withdraw earnings, requests appear here."} />}
            cols={[
              { key: "p", header: "Partner", cell: (p) => <span className="font-semibold">{p.partner}</span> },
              { key: "a", header: "Amount", align: "right", cell: (p) => <span className="font-semibold">{inr(p.amount, { always2: true })}</span> },
              { key: "d", header: "Send to", cell: (p) => <span className="text-muted-foreground">{p.destination}</span> },
              { key: "s", header: "Status", cell: (p) => <div><StatusBadge status={p.status === "requested" ? "pending" : p.status} label={humanize(p.status)} />{p.note && <p className="mt-0.5 max-w-[12rem] truncate text-[11px] text-muted-foreground" title={p.note}>{p.note}</p>}</div> },
              { key: "t", header: "Requested", cell: (p) => <span className="whitespace-nowrap text-muted-foreground" title={formatDate(p.created_at, true)}>{timeAgo(p.created_at)}</span> },
              {
                key: "x", header: <span className="sr-only">Actions</span>, align: "right",
                cell: (p) => (
                  <div className="flex justify-end gap-1.5">
                    {p.status === "requested" && <Button size="sm" variant="outline" onClick={() => act.mutate({ id: p.id, status: "processing" })} disabled={act.isPending}><Send /> Start</Button>}
                    {(p.status === "requested" || p.status === "processing") && <><Button size="sm" onClick={() => paid(p)} disabled={act.isPending}><Check /> Paid</Button><Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => reject(p)} disabled={act.isPending}><X /> Reject</Button></>}
                  </div>
                ),
              },
            ]}
          />
          <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

export default function AdminPayoutsPage() {
  return (
    <React.Suspense fallback={<div className="skeleton h-72 rounded-2xl" />}>
      <Inner />
    </React.Suspense>
  );
}
