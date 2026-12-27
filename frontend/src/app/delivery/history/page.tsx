"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import type { Assignment } from "@/components/delivery/context";
import { api } from "@/lib/api";
import { cn, formatDate, inr } from "@/lib/utils";

interface Resp { items: Assignment[]; total: number; page: number; page_size: number }

export default function DeliveryHistoryPage() {
  const [page, setPage] = React.useState(1);
  const q = useQuery({ queryKey: ["dp", "history", page], queryFn: () => api.get<Resp>("/delivery/history", { page, page_size: 15 }), placeholderData: (p) => p });
  if (q.isLoading) return <div className="skeleton mx-auto h-96 max-w-3xl rounded-2xl" />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Delivery history" description="Every delivery you’ve completed, declined or missed." />
      {d.items.length === 0 ? (
        <EmptyState emoji="🧾" title="No deliveries yet" description="Completed deliveries will be listed here with what you earned." action={{ label: "Find requests", href: "/delivery/requests" }} />
      ) : (
        <ul className={cn("divide-y overflow-hidden rounded-2xl border bg-card transition-opacity", q.isFetching && "opacity-80")}>
          {d.items.map((a) => (
            <li key={a.id} className="grid gap-1 p-4 text-sm sm:grid-cols-[1fr_auto] sm:items-center">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-semibold">{a.restaurant.emoji} {a.restaurant.name} <StatusBadge status={a.status} /></p>
                <p className="text-xs text-muted-foreground">#{a.order_number} · {formatDate(a.delivered_at || a.offered_at, true)} · {(a.pickup_distance_km + a.drop_distance_km).toFixed(1)} km · {a.item_count} item{a.item_count === 1 ? "" : "s"}</p>
                <p className="truncate text-xs text-muted-foreground">To {a.drop.address}</p>
              </div>
              <p className={cn("text-right font-bold tabular-nums", a.status === "delivered" ? "text-success" : "text-muted-foreground")}>{a.status === "delivered" ? inr(a.total_earning, { always2: true }) : "—"}</p>
            </li>
          ))}
        </ul>
      )}
      <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
    </div>
  );
}
