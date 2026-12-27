"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Banknote, CircleDollarSign, Clock, Download, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Donut } from "@/components/common/charts";
import { Chip } from "@/components/common/segmented";
import { PageHeader, StatCard } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { DataTable, Panel } from "@/components/admin/kit";
import { OrderDrawer } from "@/components/admin/order-drawer";
import { api } from "@/lib/api";
import { useUrlParams } from "@/lib/hooks";
import type { Paged } from "@/lib/types";
import { downloadCsv, formatDate, humanize, inr, timeAgo } from "@/lib/utils";

interface Payment { id: string; order_id: string; order_number: string | null; provider: string; method: string; amount: number; status: string; provider_order_id: string | null; provider_payment_id: string | null; failure_reason: string | null; created_at: string }
type Resp = Paged<Payment> & { summary: Record<string, { count: number; amount: number }>; by_method: Record<string, number>; gateway: string };
const STATUSES = ["all", "captured", "pending", "failed", "refunded", "partially_refunded"];
const METHODS = ["upi", "card", "netbanking", "wallet", "cod"];

function Inner() {
  const { get, patch } = useUrlParams();
  const status = STATUSES.includes(get("status")) ? get("status") : "all";
  const method = METHODS.includes(get("method")) ? get("method") : "";
  const [page, setPage] = React.useState(1);
  const [order, setOrder] = React.useState<string | null>(null);
  React.useEffect(() => setPage(1), [status, method]);
  const list = useQuery({ queryKey: ["admin", "payments", status, method, page], queryFn: () => api.get<Resp>("/admin/payments", { status, method: method || undefined, page, page_size: 20 }), placeholderData: (p) => p });
  if (list.isLoading) return <div className="skeleton h-96 rounded-2xl" />;
  if (list.isError || !list.data) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  const d = list.data;
  const s = d.summary;
  const sum = (...k: string[]) => k.reduce((a, x) => a + (s[x]?.amount ?? 0), 0);
  const mixData = Object.entries(d.by_method).filter(([, v]) => v > 0).map(([label, value]) => ({ label: humanize(label), value }));
  const exportCsv = () => downloadCsv("chaska-payments.csv", d.items.map((p) => ({ Date: p.created_at, Order: p.order_number ?? "", Method: p.method, "Amount (INR)": p.amount, Status: p.status, Provider: p.provider, "Payment id": p.provider_payment_id ?? "", "Failure reason": p.failure_reason ?? "" })));

  return (
    <div>
      <PageHeader
        title="Payments"
        description="Every payment attempt for orders. Wallet top-ups are not included."
        actions={<><Badge variant={d.gateway === "mock" ? "warning" : "success"}>{d.gateway === "mock" ? "Demo gateway (no real money)" : `Live · ${humanize(d.gateway)}`}</Badge><Button variant="outline" size="sm" onClick={exportCsv} disabled={!d.items.length}><Download /> Export this page</Button></>}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Collected" value={inr(Math.round(sum("captured", "partially_refunded", "refunded")))} icon={<CircleDollarSign />} tone="success" hint={`${(s.captured?.count ?? 0) + (s.partially_refunded?.count ?? 0) + (s.refunded?.count ?? 0)} payments (incl. refunded)`} />
        <StatCard label="Awaiting payment / cash" value={inr(Math.round(sum("pending", "created")))} icon={<Clock />} tone="warning" hint={`${(s.pending?.count ?? 0) + (s.created?.count ?? 0)} open`} />
        <StatCard label="Refunded" value={inr(Math.round(sum("refunded")))} icon={<RotateCcw />} hint={`${s.refunded?.count ?? 0} fully refunded`} />
        <StatCard label="Failed" value={s.failed?.count ?? 0} icon={<Banknote />} tone="danger" hint={inr(Math.round(sum("failed"))) + " attempted"} />
      </div>

      <div className="mb-5 grid gap-5 lg:grid-cols-[1fr_1.4fr]">
        <Panel title="Revenue by payment method">
          {mixData.length ? <Donut data={mixData} format={(n) => inr(Math.round(n))} center={<span className="text-center text-xs font-semibold text-muted-foreground">Collected<br />by method</span>} /> : <p className="text-sm text-muted-foreground">No captured payments yet.</p>}
        </Panel>
        <Panel title="Filters">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Status</p>
          <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Payment status">
            {STATUSES.map((x) => <Chip key={x} active={status === x} onClick={() => patch({ status: x === "all" ? "" : x })}>{x === "all" ? "All" : humanize(x)}</Chip>)}
          </div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Method</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Payment method">
            <Chip active={!method} onClick={() => patch({ method: "" })}>Any</Chip>
            {METHODS.map((x) => <Chip key={x} active={method === x} onClick={() => patch({ method: x })}>{x === "upi" ? "UPI" : x === "cod" ? "Cash on delivery" : humanize(x)}</Chip>)}
          </div>
        </Panel>
      </div>

      <DataTable
        caption="Payments"
        fetching={list.isFetching}
        rows={d.items}
        rowKey={(p) => p.id}
        onRowClick={(p) => setOrder(p.order_id)}
        empty={<EmptyState emoji="💳" title="No payments match" description="Try clearing a filter." action={{ label: "Clear filters", onClick: () => patch({ status: "", method: "" }) }} />}
        cols={[
          { key: "d", header: "Date", cell: (p) => <span className="whitespace-nowrap text-muted-foreground" title={formatDate(p.created_at, true)}>{timeAgo(p.created_at)}</span> },
          { key: "o", header: "Order", cell: (p) => <span className="font-mono font-bold">#{p.order_number ?? "—"}</span> },
          { key: "m", header: "Method", cell: (p) => (p.method === "upi" ? "UPI" : p.method === "cod" ? "Cash on delivery" : humanize(p.method)) },
          { key: "a", header: "Amount", align: "right", cell: (p) => <span className="font-semibold">{inr(p.amount, { always2: true })}</span> },
          { key: "s", header: "Status", cell: (p) => <StatusBadge status={p.status} /> },
          { key: "r", header: "Reference", cell: (p) => <span className="block max-w-[14rem] truncate font-mono text-xs text-muted-foreground" title={p.failure_reason ?? p.provider_payment_id ?? undefined}>{p.failure_reason ?? p.provider_payment_id ?? p.provider_order_id ?? "—"}</span> },
        ]}
      />
      <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
      <OrderDrawer id={order} onClose={() => setOrder(null)} />
    </div>
  );
}

export default function AdminPaymentsPage() {
  return (
    <React.Suspense fallback={<div className="skeleton h-96 rounded-2xl" />}>
      <Inner />
    </React.Suspense>
  );
}
