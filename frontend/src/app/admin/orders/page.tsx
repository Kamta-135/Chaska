"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/common/segmented";
import { PageHeader } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { DataTable, SearchInput, useSearch } from "@/components/admin/kit";
import { OrderDrawer } from "@/components/admin/order-drawer";
import { api } from "@/lib/api";
import { useUrlParams } from "@/lib/hooks";
import type { Order, Paged } from "@/lib/types";
import { downloadCsv, formatDate, humanize, inr, timeAgo } from "@/lib/utils";

type Row = Order & { customer_name: string; customer_email: string };
const STATUSES = ["all", "active", "placed", "accepted", "preparing", "ready", "picked_up", "near_you", "delivered", "cancelled", "rejected"];

function Inner() {
  const { get, patch } = useUrlParams();
  const status = STATUSES.includes(get("status")) ? get("status") : "all";
  const restaurantId = get("restaurant_id");
  const openId = get("order") || null;
  const { q, setQ, dq } = useSearch();
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [status, dq, restaurantId]);
  const list = useQuery({
    queryKey: ["admin", "orders", "list", status, dq, restaurantId, page],
    queryFn: () => api.get<Paged<Row>>("/admin/orders", { status, q: dq || undefined, restaurant_id: restaurantId || undefined, page, page_size: 20 }),
    placeholderData: (p) => p,
    refetchInterval: 30_000,
  });
  const d = list.data;
  const exportCsv = () =>
    d && downloadCsv("chaska-orders.csv", d.items.map((o) => ({ Order: o.order_number, Placed: o.placed_at ?? o.created_at, Customer: o.customer_name, Email: o.customer_email, Restaurant: o.restaurant.name, Status: o.status, Payment: `${o.payment_method}/${o.payment_status}`, "Total (INR)": o.total })));

  return (
    <div>
      <PageHeader
        title="Orders"
        description="Every order on the platform. Open one to change its status, assign a delivery partner or issue a refund."
        actions={<Button variant="outline" size="sm" onClick={exportCsv} disabled={!d?.items.length}><Download /> Export this page</Button>}
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} placeholder="Search by order number" />
        {restaurantId && <Chip active onClick={() => patch({ restaurant_id: "" })} icon={<X className="h-3.5 w-3.5" />}>One restaurant only</Chip>}
      </div>
      <div className="no-scrollbar mb-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter by status">
        {STATUSES.map((s) => <Chip key={s} active={status === s} onClick={() => patch({ status: s === "all" ? "" : s })}>{s === "all" ? "All" : humanize(s)}</Chip>)}
      </div>
      {list.isLoading ? <div className="skeleton h-96 rounded-2xl" /> : list.isError || !d ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <>
          <DataTable
            caption="Orders"
            fetching={list.isFetching}
            rows={d.items}
            rowKey={(o) => o.id}
            onRowClick={(o) => patch({ order: o.id })}
            empty={<EmptyState emoji="🧾" title="No orders found" description={dq || status !== "all" ? "Try a different status or search." : "Orders will appear here as customers place them."} action={status !== "all" || dq ? { label: "Clear filters", onClick: () => { setQ(""); patch({ status: "", restaurant_id: "" }); } } : undefined} />}
            cols={[
              { key: "n", header: "Order", cell: (o) => <span className="font-mono font-bold">#{o.order_number}</span> },
              { key: "c", header: "Customer", cell: (o) => <div><p className="font-semibold">{o.customer_name || "—"}</p><p className="text-xs text-muted-foreground">{o.customer_email}</p></div> },
              { key: "r", header: "Restaurant", cell: (o) => <span>{o.restaurant.emoji} {o.restaurant.name}</span> },
              { key: "s", header: "Status", cell: (o) => <StatusBadge status={o.status} label={o.status_label} /> },
              { key: "p", header: "Payment", cell: (o) => <div className="text-xs"><p className="font-semibold">{humanize(o.payment_method)}</p><StatusBadge status={o.payment_status} className="mt-0.5" /></div> },
              { key: "t", header: "Total", align: "right", cell: (o) => <span className="font-semibold">{inr(o.total, { always2: true })}</span> },
              { key: "w", header: "Placed", cell: (o) => <span className="whitespace-nowrap text-muted-foreground" title={formatDate(o.placed_at ?? o.created_at, true)}>{timeAgo(o.placed_at ?? o.created_at)}</span> },
            ]}
          />
          <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
        </>
      )}
      <OrderDrawer id={openId} onClose={() => patch({ order: "" })} />
    </div>
  );
}

export default function AdminOrdersPage() {
  return (
    <React.Suspense fallback={<div className="skeleton h-96 rounded-2xl" />}>
      <Inner />
    </React.Suspense>
  );
}
