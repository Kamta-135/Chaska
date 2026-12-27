"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Ban, Clock, Download, IndianRupee, Receipt, Repeat, ShoppingBag, Star, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AreaChart, BarChart, HBars } from "@/components/common/charts";
import { Field, PageHeader, SectionTitle, StatCard } from "@/components/common/page-header";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { useRestaurant } from "@/components/restaurant/context";
import { api } from "@/lib/api";
import { downloadCsv, inr, num } from "@/lib/utils";

interface Day { date: string; value: number }
interface Analytics {
  range: { start: string; end: string; days: number };
  kpis: { orders: number; completed: number; cancelled: number; revenue: number; gross_sales: number; average_order_value: number; cancellation_rate: number; avg_prep_time_min: number; rating: number; unique_customers: number; retention_rate: number; repeat_customers: number };
  revenue_by_day: Day[]; orders_by_day: Day[]; aov_by_day: Day[];
  top_dishes: { name: string; quantity: number; revenue: number }[];
  peak_hours: { hour: number; orders: number }[];
}
type Range = "today" | "7d" | "30d" | "90d" | "custom";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hourLabel = (h: number) => (h === 0 ? "12a" : h < 12 ? `${h}a` : h === 12 ? "12p" : `${h - 12}p`);

export default function AnalyticsPage() {
  const { can } = useRestaurant();
  const today = iso(new Date());
  const [range, setRange] = React.useState<Range>("30d");
  const [from, setFrom] = React.useState(() => iso(new Date(Date.now() - 13 * 864e5)));
  const [to, setTo] = React.useState(today);
  const customOk = range !== "custom" || (from && to && from <= to && (new Date(to).getTime() - new Date(from).getTime()) / 864e5 <= 365);
  const q = useQuery({
    queryKey: ["rp-analytics", range, range === "custom" ? from : "", range === "custom" ? to : ""],
    queryFn: () => api.get<Analytics>("/restaurant-portal/analytics", range === "custom" ? { range, start: from, end: to } : { range }),
    enabled: can.manage && !!customOk,
    placeholderData: (p) => p,
  });
  if (!can.manage) return <EmptyState icon={<IndianRupee className="h-7 w-7" />} title="Managers and owners only" description="Ask your manager for sales analytics." />;

  const d = q.data;
  const label = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString("en-IN", d && d.range.days > 14 ? { day: "numeric", month: "short" } : { weekday: "short", day: "numeric" });
  const exportCsv = () =>
    d && downloadCsv(`chaska-analytics-${range}.csv`, d.revenue_by_day.map((r, i) => ({ Date: r.date, "Revenue (INR)": r.value, Orders: d.orders_by_day[i]?.value ?? 0, "Average order (INR)": d.aov_by_day[i]?.value ?? 0 })));
  const peak = d ? [...d.peak_hours].sort((a, b) => b.orders - a.orders)[0] : null;

  return (
    <div>
      <PageHeader
        title="Analytics"
        description="Revenue is your net sales (after discounts, before the platform commission)."
        actions={<Button variant="outline" size="sm" onClick={exportCsv} disabled={!d}><Download /> Export daily CSV</Button>}
      />
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Segmented label="Date range" value={range} onChange={setRange} options={[{ value: "today", label: "Today" }, { value: "7d", label: "7 days" }, { value: "30d", label: "30 days" }, { value: "90d", label: "90 days" }, { value: "custom", label: "Custom" }]} />
        {range === "custom" && (
          <div className="flex flex-wrap items-end gap-2">
            <Field label="From" htmlFor="an-from"><Input id="an-from" type="date" max={to || today} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="To" htmlFor="an-to"><Input id="an-to" type="date" min={from} max={today} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          </div>
        )}
      </div>
      {!customOk && <p role="alert" className="mb-4 rounded-xl bg-warning-soft p-3 text-sm font-medium text-warning">Pick a valid range — the start must be before the end, and within one year.</p>}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {!d && q.isLoading && <div className="grid gap-4"><div className="skeleton h-28 rounded-2xl" /><div className="skeleton h-72 rounded-2xl" /></div>}
      {d && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Net revenue" value={inr(Math.round(d.kpis.revenue))} icon={<IndianRupee />} tone="success" hint={`Gross ${inr(Math.round(d.kpis.gross_sales))}`} />
            <StatCard label="Orders" value={num(d.kpis.orders)} icon={<ShoppingBag />} hint={`${d.kpis.completed} delivered`} />
            <StatCard label="Avg order value" value={inr(Math.round(d.kpis.average_order_value))} icon={<Receipt />} />
            <StatCard label="Cancellation rate" value={`${d.kpis.cancellation_rate}%`} icon={<Ban />} tone={d.kpis.cancellation_rate > 10 ? "danger" : "default"} hint={`${d.kpis.cancelled} cancelled/rejected`} />
            <StatCard label="Rating" value={d.kpis.rating ? d.kpis.rating.toFixed(2) : "—"} icon={<Star />} tone="warning" />
            <StatCard label="Avg prep time" value={`${Math.round(d.kpis.avg_prep_time_min)} min`} icon={<Clock />} />
            <StatCard label="Customers" value={num(d.kpis.unique_customers)} icon={<Users />} hint={`${d.kpis.repeat_customers} repeat`} />
            <StatCard label="Retention" value={`${d.kpis.retention_rate}%`} icon={<Repeat />} tone={d.kpis.retention_rate >= 40 ? "success" : "default"} />
          </div>

          <section className="rounded-2xl border bg-card p-4 sm:p-5">
            <SectionTitle title="Revenue" description={`${label(d.range.start.slice(0, 10))} – ${label(d.revenue_by_day[d.revenue_by_day.length - 1]?.date ?? d.range.end.slice(0, 10))}`} />
            <AreaChart data={d.revenue_by_day.map((r) => ({ label: label(r.date), value: r.value }))} format={(n) => inr(Math.round(n))} />
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border bg-card p-4 sm:p-5">
              <SectionTitle title="Orders per day" />
              <BarChart data={d.orders_by_day.map((r) => ({ label: label(r.date), value: r.value }))} height={220} format={(n) => String(Math.round(n))} />
            </section>
            <section className="rounded-2xl border bg-card p-4 sm:p-5">
              <SectionTitle title="Average order value" />
              <AreaChart data={d.aov_by_day.map((r) => ({ label: label(r.date), value: r.value }))} height={220} format={(n) => inr(Math.round(n))} />
            </section>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border bg-card p-4 sm:p-5">
              <SectionTitle title="Peak hours" description={peak && peak.orders > 0 ? `Busiest around ${hourLabel(peak.hour)}–${hourLabel((peak.hour + 1) % 24)} — plan prep and staff for it.` : "No orders in this period."} />
              <BarChart data={d.peak_hours.map((h) => ({ label: hourLabel(h.hour), value: h.orders }))} height={220} format={(n) => String(Math.round(n))} />
            </section>
            <section className="rounded-2xl border bg-card p-4 sm:p-5">
              <SectionTitle title="Best sellers" description="By units sold" />
              {d.top_dishes.length === 0 ? <p className="text-sm text-muted-foreground">No delivered orders in this period.</p> : (
                <>
                  <HBars data={d.top_dishes.slice(0, 8).map((t) => ({ label: t.name, value: t.quantity }))} format={(n) => `${n} sold`} />
                  <div className="mt-4 overflow-x-auto rounded-xl border">
                    <table className="w-full min-w-[20rem] text-left text-sm">
                      <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-3 py-2 font-semibold">Dish</th><th className="px-3 py-2 text-right font-semibold">Sold</th><th className="px-3 py-2 text-right font-semibold">Revenue</th></tr></thead>
                      <tbody>{d.top_dishes.map((t) => <tr key={t.name} className="border-t"><td className="px-3 py-2">{t.name}</td><td className="px-3 py-2 text-right tabular-nums">{t.quantity}</td><td className="px-3 py-2 text-right tabular-nums">{inr(Math.round(t.revenue))}</td></tr>)}</tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
