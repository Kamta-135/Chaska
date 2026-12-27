"use client";
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Ban, CircleDollarSign, Download, IndianRupee, Percent, Receipt, Timer, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AreaChart, BarChart, Donut } from "@/components/common/charts";
import { Field, PageHeader, StatCard } from "@/components/common/page-header";
import { Segmented } from "@/components/common/segmented";
import { ErrorState } from "@/components/common/states";
import { DataTable, Panel } from "@/components/admin/kit";
import { dayLabel, type AdminAnalytics } from "@/components/admin/types";
import { api } from "@/lib/api";
import { compact, downloadCsv, inr, num } from "@/lib/utils";

type Range = "today" | "7d" | "30d" | "90d" | "custom";
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export default function AdminAnalyticsPage() {
  const today = iso(new Date());
  const [range, setRange] = React.useState<Range>("30d");
  const [from, setFrom] = React.useState(() => iso(new Date(Date.now() - 13 * 864e5)));
  const [to, setTo] = React.useState(today);
  const customOk = range !== "custom" || (from && to && from <= to && (new Date(to).getTime() - new Date(from).getTime()) / 864e5 <= 365);
  const q = useQuery({
    queryKey: ["admin", "analytics", range, range === "custom" ? from : "", range === "custom" ? to : ""],
    queryFn: () => api.get<AdminAnalytics>("/admin/analytics", range === "custom" ? { range, start: from, end: to } : { range }),
    enabled: !!customOk,
    placeholderData: (p) => p,
  });
  const d = q.data;
  const many = !!d && d.range.days > 8;
  const short = (n: number) => (n >= 1000 ? `₹${compact(n)}` : inr(Math.round(n)));
  const exportCsv = () =>
    d && downloadCsv(`chaska-platform-${range}.csv`, d.gmv_by_day.map((g, i) => ({ Date: g.date, "GMV (INR)": g.value, Orders: d.orders_by_day[i]?.value ?? 0, "Commission (INR)": d.commission_by_day[i]?.value ?? 0, "New customers": d.new_customers_by_day[i]?.value ?? 0 })));
  const totalMix = d ? d.revenue_breakdown.reduce((a, b) => a + Math.max(0, b.value), 0) : 0;

  return (
    <div>
      <PageHeader title="Analytics" description="Marketplace performance for any period. All money figures use delivered orders." actions={<Button variant="outline" size="sm" onClick={exportCsv} disabled={!d}><Download /> Export daily CSV</Button>} />
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Segmented label="Date range" value={range} onChange={setRange} options={[{ value: "today", label: "Today" }, { value: "7d", label: "7 days" }, { value: "30d", label: "30 days" }, { value: "90d", label: "90 days" }, { value: "custom", label: "Custom" }]} />
        {range === "custom" && (
          <div className="flex flex-wrap items-end gap-2">
            <Field label="From" htmlFor="aa-from"><Input id="aa-from" type="date" max={to || today} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="To" htmlFor="aa-to"><Input id="aa-to" type="date" min={from} max={today} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          </div>
        )}
      </div>
      {!customOk && <p role="alert" className="mb-4 rounded-xl bg-warning-soft p-3 text-sm font-medium text-warning">Pick a valid range — the start must be before the end, and within one year.</p>}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {!d && q.isLoading && <div className="grid gap-4"><div className="skeleton h-28 rounded-2xl" /><div className="skeleton h-72 rounded-2xl" /></div>}
      {d && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="GMV" value={inr(Math.round(d.kpis.gmv))} icon={<IndianRupee />} hint={`${num(d.kpis.completed)} delivered orders`} />
            <StatCard label="Net platform revenue" value={inr(Math.round(d.kpis.net_revenue))} icon={<CircleDollarSign />} tone="success" hint="After partner pay & discounts" />
            <StatCard label="Commission" value={inr(Math.round(d.kpis.commission))} icon={<Percent />} tone="warning" hint={`${d.kpis.gmv ? ((d.kpis.commission / d.kpis.gmv) * 100).toFixed(1) : 0}% of GMV`} />
            <StatCard label="Avg order value" value={inr(Math.round(d.kpis.aov))} icon={<Receipt />} />
            <StatCard label="Orders placed" value={num(d.kpis.orders)} icon={<Receipt />} hint={`${d.kpis.cancelled} cancelled`} />
            <StatCard label="Cancellation rate" value={`${d.kpis.cancellation_rate}%`} icon={<Ban />} tone={d.kpis.cancellation_rate > 10 ? "danger" : "default"} />
            <StatCard label="Avg delivery time" value={`${Math.round(d.kpis.avg_delivery_min)} min`} icon={<Timer />} hint={`${d.kpis.on_time_pct}% within ETA (+5 min)`} tone={d.kpis.on_time_pct >= 70 ? "success" : "warning"} />
            <StatCard label="New customers" value={num(d.kpis.new_customers)} icon={<Users />} hint={`${d.kpis.repeat_customer_pct}% of buyers are repeat`} tone="success" />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="GMV per day"><AreaChart data={d.gmv_by_day.map((x) => ({ label: dayLabel(x.date, many), value: x.value }))} height={220} format={short} /></Panel>
            <Panel title="Orders per day"><BarChart data={d.orders_by_day.map((x) => ({ label: dayLabel(x.date, many), value: x.value }))} height={220} /></Panel>
            <Panel title="Commission per day"><AreaChart data={d.commission_by_day.map((x) => ({ label: dayLabel(x.date, many), value: x.value }))} height={220} format={short} /></Panel>
            <Panel title="New customers per day"><BarChart data={d.new_customers_by_day.map((x) => ({ label: dayLabel(x.date, many), value: x.value }))} height={220} /></Panel>
          </div>

          <div className="grid gap-5 lg:grid-cols-[1fr_1.6fr]">
            <Panel title="Platform income mix">
              {totalMix > 0 ? <Donut data={d.revenue_breakdown.filter((r) => r.value > 0)} format={(n) => inr(Math.round(n))} center={<span className="text-center text-xs font-semibold text-muted-foreground">Before<br />discounts</span>} /> : <p className="text-sm text-muted-foreground">No completed orders in this period.</p>}
              <p className="mt-3 text-xs text-muted-foreground">Delivery margin is delivery fees collected minus what partners were paid, so it can be negative.</p>
            </Panel>
            <Panel title="Top restaurants" action={<Button asChild variant="ghost" size="sm"><Link href="/admin/restaurants">Manage</Link></Button>}>
              <DataTable
                caption="Top restaurants by GMV"
                minWidth="30rem"
                rows={d.top_restaurants}
                rowKey={(r) => r.id}
                empty={<p className="text-sm text-muted-foreground">No completed orders in this period.</p>}
                cols={[
                  { key: "n", header: "Restaurant", cell: (r) => <Link href={`/admin/restaurants?open=${r.id}`} className="font-semibold hover:text-primary hover:underline">{r.name}</Link> },
                  { key: "o", header: "Delivered", align: "right", cell: (r) => r.orders },
                  { key: "c", header: "Cancelled", align: "right", cell: (r) => r.cancelled },
                  { key: "g", header: "GMV", align: "right", cell: (r) => <span className="font-semibold">{inr(Math.round(r.gmv))}</span> },
                  { key: "r", header: "Rating", align: "right", cell: (r) => (r.rating ? r.rating.toFixed(1) : "—") },
                ]}
              />
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
