"use client";
import * as React from "react";
import Link from "next/link";
import { useInfiniteQuery } from "@tanstack/react-query";
import { CreditCard, RefreshCw, Star, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FoodArt } from "@/components/common/food-art";
import { PageHeader } from "@/components/common/page-header";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { Protected } from "@/components/customer/protected";
import { api } from "@/lib/api";
import { useUrlParams } from "@/lib/hooks";
import type { Order, Paged } from "@/lib/types";
import { formatDate, inr } from "@/lib/utils";
import { useAddMealLike } from "@/components/customer/use-reorder";

type OrdersPage = Paged<Order> & { awaiting_payment: Order[] };

function OrderCard({ o }: { o: Order }) {
  const reorder = useAddMealLike();
  const [busy, setBusy] = React.useState(false);
  const items = o.items.map((i) => `${i.quantity}× ${i.name}`).join(", ");
  return (
    <article className="rounded-2xl border bg-card p-4 transition hover:shadow-soft">
      <div className="flex items-start gap-3">
        <FoodArt emoji={o.restaurant.emoji} hue={o.restaurant.brand_hue} size="sm" className="h-14 w-14" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link href={`/orders/${o.id}`} className="min-w-0 truncate font-bold hover:text-primary">{o.restaurant.name}</Link>
            <StatusBadge status={o.status} label={o.status_label} />
          </div>
          <p className="text-xs text-muted-foreground">#{o.order_number} · {formatDate(o.placed_at || o.created_at, true)}</p>
          <p className="mt-1.5 line-clamp-2 text-sm text-muted-foreground">{items}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <p className="text-sm"><span className="font-bold tabular-nums">{inr(o.total, { always2: o.total % 1 !== 0 })}</span> <span className="text-muted-foreground">· {o.item_count} item{o.item_count === 1 ? "" : "s"}</span></p>
        <div className="flex flex-wrap gap-2">
          {o.is_active && <Button asChild size="sm"><Link href={`/orders/${o.id}`}><Truck /> Track order</Link></Button>}
          {o.status === "delivered" && !o.has_review && <Button asChild size="sm" variant="soft"><Link href={`/orders/${o.id}?review=1`}><Star /> Rate</Link></Button>}
          {!o.is_active && <Button size="sm" variant="outline" loading={busy} onClick={async () => { setBusy(true); await reorder(o.id); setBusy(false); }}><RefreshCw /> Reorder</Button>}
          <Button asChild size="sm" variant="ghost"><Link href={`/orders/${o.id}`}>Details</Link></Button>
        </div>
      </div>
    </article>
  );
}

function OrdersInner() {
  const { get, patch } = useUrlParams();
  const status = (get("status") || "all") as "all" | "active" | "past";
  const q = useInfiniteQuery({
    queryKey: ["orders", status],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.get<OrdersPage>("/orders", { status, page: pageParam as number, page_size: 10 }),
    getNextPageParam: (l) => (l.has_more ? l.page + 1 : undefined),
    refetchInterval: status === "past" ? false : 30_000,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const awaiting = q.data?.pages[0]?.awaiting_payment ?? [];
  return (
    <div>
      <PageHeader title="My orders" description="Track live orders, reorder favourites and rate past meals." />
      <Segmented className="mb-5" label="Order filter" value={status} onChange={(v) => patch({ status: v === "all" ? "" : v })} options={[{ value: "all", label: "All" }, { value: "active", label: "Active" }, { value: "past", label: "Past" }]} />
      {awaiting.length > 0 && (
        <section className="mb-5 grid gap-3" aria-label="Awaiting payment">
          {awaiting.map((o) => (
            <div key={o.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/40 bg-warning-soft p-4">
              <div className="text-sm"><p className="font-bold text-warning">Payment pending · #{o.order_number}</p><p className="text-muted-foreground">{o.restaurant.name} · {inr(o.total)}. Unpaid orders are released automatically after a short while.</p></div>
              <Button asChild size="sm"><Link href={`/orders/${o.id}`}><CreditCard /> Complete payment</Link></Button>
            </div>
          ))}
        </section>
      )}
      {q.isLoading && <div className="grid gap-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-36 rounded-2xl" />)}</div>}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isSuccess && items.length === 0 && awaiting.length === 0 && <EmptyState emoji="🧾" title={status === "active" ? "No active orders" : "No orders yet"} description="When you order, it shows up here with live tracking." action={{ label: "Find something to eat", href: "/home" }} />}
      <div className="grid gap-3 lg:grid-cols-2">{items.map((o) => <OrderCard key={o.id} o={o} />)}</div>
      {q.hasNextPage && <div className="mt-6 flex justify-center"><Button variant="outline" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load more orders</Button></div>}
    </div>
  );
}

export default function OrdersPage() {
  return (
    <Protected>
      <React.Suspense fallback={null}>
        <OrdersInner />
      </React.Suspense>
    </Protected>
  );
}
