"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Repeat, UserRound, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader, StatCard } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { useRestaurant } from "@/components/restaurant/context";
import { api } from "@/lib/api";
import { cn, downloadCsv, formatDate, inr, timeAgo } from "@/lib/utils";

interface Customer { id: string; name: string; orders: number; total_spent: number; average_order: number; last_order_at: string; first_order_at: string; favorite_dish: string | null; is_repeat: boolean }
interface Resp { items: Customer[]; total: number; page: number; page_size: number; summary: { customers: number; repeat: number; repeat_rate: number } }

export default function CustomersPage() {
  const { can } = useRestaurant();
  const [sort, setSort] = React.useState<"spent" | "orders" | "recent">("spent");
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [sort]);
  const q = useQuery({ queryKey: ["rp-customers", sort, page], queryFn: () => api.get<Resp>("/restaurant-portal/customers", { sort, page, page_size: 15 }), placeholderData: (p) => p, enabled: can.manage });
  if (!can.manage) return <EmptyState icon={<Users className="h-7 w-7" />} title="Managers and owners only" description="Ask your manager for customer insights." />;
  if (q.isLoading) return <div className="skeleton h-96 rounded-2xl" />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const exportCsv = () =>
    downloadCsv("chaska-customers.csv", d.items.map((c) => ({ Customer: c.name, Orders: c.orders, "Total spent (INR)": c.total_spent, "Average order (INR)": c.average_order, "Favourite dish": c.favorite_dish ?? "", "First order": c.first_order_at, "Last order": c.last_order_at })));
  return (
    <div>
      <PageHeader
        title="Customers"
        description="People who’ve ordered from you. We show first name and initial only — contact details stay private."
        actions={<Button variant="outline" size="sm" onClick={exportCsv} disabled={d.items.length === 0}><Download /> Export this page</Button>}
      />
      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label="Customers" value={d.summary.customers} icon={<Users />} />
        <StatCard label="Repeat customers" value={d.summary.repeat} icon={<Repeat />} tone="success" hint="Ordered 2+ times" />
        <StatCard label="Repeat rate" value={`${d.summary.repeat_rate}%`} icon={<UserRound />} tone={d.summary.repeat_rate >= 40 ? "success" : "warning"} hint="Healthy is 30–40%+" />
      </div>
      <Segmented className="mb-4" label="Sort customers" value={sort} onChange={setSort} options={[{ value: "spent", label: "Top spenders" }, { value: "orders", label: "Most orders" }, { value: "recent", label: "Most recent" }]} />
      {d.items.length === 0 ? (
        <EmptyState emoji="👥" title="No customers yet" description="Once orders are delivered, your regulars will show up here." />
      ) : (
        <div className={cn("overflow-x-auto rounded-2xl border bg-card transition-opacity", q.isFetching && "opacity-80")}>
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
              <tr><th className="px-4 py-2.5 font-semibold">Customer</th><th className="px-4 py-2.5 text-right font-semibold">Orders</th><th className="px-4 py-2.5 text-right font-semibold">Spent</th><th className="px-4 py-2.5 text-right font-semibold">Avg order</th><th className="px-4 py-2.5 font-semibold">Favourite</th><th className="px-4 py-2.5 font-semibold">Last order</th></tr>
            </thead>
            <tbody>
              {d.items.map((c) => (
                <tr key={c.id} className="border-b last:border-0">
                  <td className="px-4 py-3"><span className="font-semibold">{c.name}</span> {c.is_repeat ? <Badge variant="success" className="ml-1">Regular</Badge> : <Badge variant="secondary" className="ml-1">New</Badge>}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{c.orders}</td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">{inr(c.total_spent)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{inr(c.average_order)}</td>
                  <td className="px-4 py-3 text-muted-foreground">{c.favorite_dish ?? "—"}</td>
                  <td className="px-4 py-3 text-muted-foreground" title={formatDate(c.last_order_at, true)}>{timeAgo(c.last_order_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
    </div>
  );
}
