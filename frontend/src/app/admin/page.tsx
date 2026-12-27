"use client";
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Bike, CircleDollarSign, Clock, IndianRupee, Percent, Receipt, RotateCcw, Store, Timer, Users, Wallet, MessageSquare, LifeBuoy, Hourglass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AreaChart, BarChart, Donut, HBars } from "@/components/common/charts";
import { PageHeader, StatCard } from "@/components/common/page-header";
import { Segmented } from "@/components/common/segmented";
import { ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { DataTable, Panel, PageSkeleton } from "@/components/admin/kit";
import { dayLabel, type AdminAnalytics, type Attention } from "@/components/admin/types";
import { api } from "@/lib/api";
import { cn, compact, formatDate, inr, timeAgo } from "@/lib/utils";

type Range = "today" | "7d" | "30d" | "90d";
interface Dashboard extends AdminAnalytics {
  attention: Attention;
  live: { active_orders: number; online_partners: number; open_restaurants: number; customers: number };
  recent_orders: { id: string; order_number: string; status: string; status_label: string; payment_method: string; payment_status: string; restaurant: { name: string; emoji: string }; total: number; placed_at: string | null; created_at: string; customer_name: string }[];
}

function Attn({ href, icon, label, n, urgent }: { href: string; icon: React.ReactNode; label: string; n: number; urgent?: boolean }) {
  return (
    <Link href={href} className={cn("group flex items-center gap-3 rounded-xl border p-3 text-sm transition hover:bg-accent/50", n > 0 && (urgent ? "border-destructive/40 bg-destructive/5" : "border-mango/50 bg-mango-soft/50"))}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-card text-muted-foreground [&_svg]:h-4 [&_svg]:w-4">{icon}</span>
      <span className="min-w-0 flex-1 font-semibold">{label}</span>
      <span className={cn("font-display text-2xl font-semibold tabular-nums", n === 0 && "text-muted-foreground/60")}>{n}</span>
      <ArrowRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5" />
    </Link>
  );
}

export default function AdminDashboard() {
  const [range, setRange] = React.useState<Range>("7d");
  const q = useQuery({ queryKey: ["admin", "dashboard", range], queryFn: () => api.get<Dashboard>("/admin/dashboard", { range }), placeholderData: (p) => p, refetchInterval: 60_000 });
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const k = d.kpis;
  const many = d.range.days > 8;
  const a = d.attention;
  const totalAttention = a.pending_restaurants + a.pending_partners + a.open_tickets + a.pending_refunds + a.pending_payouts + a.flagged_reviews + a.stuck_orders;
  const rangeText = range === "today" ? "today" : `last ${d.range.days} days`;

  return (
    <div>
      <PageHeader
        eyebrow="Operations console"
        title="Dashboard"
        description={`Platform health for ${rangeText}. Figures count delivered orders unless noted.`}
        actions={<Segmented label="Period" size="sm" value={range} onChange={setRange} options={[{ value: "today", label: "Today" }, { value: "7d", label: "7 days" }, { value: "30d", label: "30 days" }, { value: "90d", label: "90 days" }]} />}
      />

      <section aria-label="Live platform" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Link href="/admin/orders?status=active" className="rounded-xl border bg-card p-3.5 transition hover:shadow-soft"><p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Live orders</p><p className="font-display text-3xl font-semibold tabular-nums">{d.live.active_orders}</p></Link>
        <Link href="/admin/partners" className="rounded-xl border bg-card p-3.5 transition hover:shadow-soft"><p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Partners online</p><p className="font-display text-3xl font-semibold tabular-nums">{d.live.online_partners}</p></Link>
        <Link href="/admin/restaurants?status=approved" className="rounded-xl border bg-card p-3.5 transition hover:shadow-soft"><p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Kitchens open</p><p className="font-display text-3xl font-semibold tabular-nums">{d.live.open_restaurants}</p></Link>
        <Link href="/admin/users?role=customer" className="rounded-xl border bg-card p-3.5 transition hover:shadow-soft"><p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Customers</p><p className="font-display text-3xl font-semibold tabular-nums">{d.live.customers}</p></Link>
      </section>

      <section aria-label="Key numbers" className={cn("mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4", q.isFetching && "opacity-80")}>
        <StatCard label="GMV" value={inr(Math.round(k.gmv))} icon={<IndianRupee />} hint={`${k.completed} delivered orders`} />
        <StatCard label="Net platform revenue" value={inr(Math.round(k.net_revenue))} icon={<CircleDollarSign />} tone="success" hint="Commission + fees + delivery margin − discounts" />
        <StatCard label="Commission earned" value={inr(Math.round(k.commission))} icon={<Percent />} tone="warning" hint={`Plus ${inr(Math.round(k.platform_fees))} platform fees`} />
        <StatCard label="Avg order value" value={inr(Math.round(k.aov))} icon={<Receipt />} />
        <StatCard label="Orders placed" value={k.orders} icon={<Receipt />} hint={`${k.cancelled} cancelled`} />
        <StatCard label="Cancellation rate" value={`${k.cancellation_rate}%`} icon={<AlertTriangle />} tone={k.cancellation_rate > 10 ? "danger" : "default"} hint={k.cancellation_rate > 10 ? "Above the 10% target" : "Within target"} />
        <StatCard label="Avg delivery time" value={`${Math.round(k.avg_delivery_min)} min`} icon={<Timer />} hint={`${k.on_time_pct}% arrived within ETA`} tone={k.on_time_pct >= 70 ? "success" : "warning"} />
        <StatCard label="Repeat customers" value={`${k.repeat_customer_pct}%`} icon={<Users />} hint={`${k.new_customers} new this period`} tone="success" />
      </section>

      <div className="mb-6 grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        <Panel title="Gross merchandise value" action={<span className="text-xs text-muted-foreground">Delivered orders, per day</span>}>
          <AreaChart data={d.gmv_by_day.map((x) => ({ label: dayLabel(x.date, many), value: x.value }))} height={220} format={(n) => (n >= 1000 ? `₹${compact(n)}` : inr(Math.round(n)))} />
        </Panel>
        <Panel title={<span className="flex items-center gap-2">Needs attention {totalAttention > 0 && <span className="rounded-full bg-destructive px-2 py-0.5 text-xs font-bold text-destructive-foreground">{totalAttention}</span>}</span>}>
          <div className="grid gap-2">
            <Attn href="/admin/orders?status=placed" icon={<Clock />} label="Orders waiting 10+ min for the restaurant" n={a.stuck_orders} urgent />
            <Attn href="/admin/support?status=active" icon={<LifeBuoy />} label={a.urgent_tickets ? `Open tickets (${a.urgent_tickets} urgent)` : "Open tickets"} n={a.open_tickets} urgent={a.urgent_tickets > 0} />
            <Attn href="/admin/refunds?status=requested" icon={<RotateCcw />} label="Refunds to review" n={a.pending_refunds} />
            <Attn href="/admin/restaurants?status=pending" icon={<Store />} label="Restaurants awaiting approval" n={a.pending_restaurants} />
            <Attn href="/admin/partners?status=pending" icon={<Bike />} label="Delivery partners awaiting approval" n={a.pending_partners} />
            <Attn href="/admin/payouts?status=requested" icon={<Wallet />} label="Partner payouts requested" n={a.pending_payouts} />
            <Attn href="/admin/reviews?status=flagged" icon={<MessageSquare />} label="Reviews flagged for moderation" n={a.flagged_reviews} />
          </div>
          {totalAttention === 0 && <p className="mt-3 flex items-center gap-2 text-sm text-success"><Hourglass className="h-4 w-4" /> Nothing is waiting on you.</p>}
        </Panel>
      </div>

      <div className="mb-6 grid gap-5 lg:grid-cols-3">
        <Panel title="Orders per day">
          <BarChart data={d.orders_by_day.map((x) => ({ label: dayLabel(x.date, many), value: x.value }))} height={180} />
        </Panel>
        <Panel title="Where revenue comes from">
          {d.revenue_breakdown.some((r) => r.value > 0) ? (
            <Donut data={d.revenue_breakdown.filter((r) => r.value > 0)} format={(n) => inr(Math.round(n))} center={<span className="text-center text-xs font-semibold text-muted-foreground">Platform<br />income</span>} />
          ) : <p className="text-sm text-muted-foreground">No completed orders in this period yet.</p>}
        </Panel>
        <Panel title="Top restaurants" action={<Button asChild variant="ghost" size="sm"><Link href="/admin/restaurants">All <ArrowRight /></Link></Button>}>
          {d.top_restaurants.length ? <HBars data={d.top_restaurants.slice(0, 6).map((r) => ({ label: r.name, value: r.gmv }))} format={(n) => inr(Math.round(n))} /> : <p className="text-sm text-muted-foreground">No completed orders in this period yet.</p>}
        </Panel>
      </div>

      <Panel title="Latest orders" action={<Button asChild variant="ghost" size="sm"><Link href="/admin/orders">All orders <ArrowRight /></Link></Button>}>
        <DataTable
          caption="Latest orders"
          rows={d.recent_orders}
          rowKey={(o) => o.id}
          minWidth="40rem"
          cols={[
            { key: "n", header: "Order", cell: (o) => <Link href={`/admin/orders?order=${o.id}`} className="font-bold text-primary hover:underline">#{o.order_number}</Link> },
            { key: "c", header: "Customer", cell: (o) => o.customer_name || "—" },
            { key: "r", header: "Restaurant", cell: (o) => <span>{o.restaurant.emoji} {o.restaurant.name}</span> },
            { key: "s", header: "Status", cell: (o) => <StatusBadge status={o.status} label={o.status_label} /> },
            { key: "t", header: "Total", align: "right", cell: (o) => <span className="font-semibold">{inr(o.total, { always2: true })}</span> },
            { key: "w", header: "Placed", cell: (o) => <span className="text-muted-foreground" title={formatDate(o.placed_at ?? o.created_at, true)}>{timeAgo(o.placed_at ?? o.created_at)}</span> },
          ]}
        />
      </Panel>
    </div>
  );
}
