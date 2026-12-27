"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bell, BellOff, Bike, CheckCheck, ChefHat, CircleDollarSign, Gift, LifeBuoy, Megaphone, MessageSquare, Receipt, Sparkles, Store, Trash2, Users, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/common/confirm";
import { PageHeader } from "@/components/common/page-header";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { api, errMsg } from "@/lib/api";
import type { Notification, Paged, Role } from "@/lib/types";
import { cn, timeAgo } from "@/lib/utils";

type NPage = Paged<Notification> & { unread: number };

const ICONS: Record<string, React.ElementType> = {
  order_update: Receipt, order_placed: Receipt, order_accepted: ChefHat, order_preparing: ChefHat, order_ready: ChefHat, order_picked_up: Bike, order_near: Bike, order_delivered: Receipt, order_cancelled: AlertTriangle,
  payment_success: CircleDollarSign, payment_failed: AlertTriangle, refund: CircleDollarSign, wallet: Wallet, foodcoins: Sparkles, promotion: Gift, group_order: Users, review: MessageSquare, review_response: MessageSquare,
  support: LifeBuoy, announcement: Megaphone, new_order: Receipt, delivery_request: Bike, delivery_cancelled: AlertTriangle, payout: Wallet, restaurant_status: Store, partner_status: Bike, admin_alert: AlertTriangle,
};

/** Where a notification should take the person, depending on which portal they're in. */
export function notificationHref(n: Notification, role: Role): string | null {
  const d = n.data ?? {};
  if (role === "customer") {
    if (d.group_code) return `/group-order/${d.group_code}`;
    if (d.order_id) return `/orders/${d.order_id}`;
    if (n.type === "wallet") return "/payments";
    if (n.type === "foodcoins") return "/foodcoins";
    if (n.type === "promotion") return "/offers";
    if (n.type === "support" || d.ticket_id) return "/help";
    return null;
  }
  if (role === "restaurant") {
    if (n.type === "review" || n.type === "review_response") return "/restaurant/dashboard/reviews";
    if (n.type === "restaurant_status") return "/restaurant/dashboard/profile";
    if (d.order_id || n.type.startsWith("order") || n.type === "new_order") return "/restaurant/dashboard/orders";
    return null;
  }
  if (role === "delivery") {
    if (n.type === "delivery_request") return "/delivery/requests";
    if (n.type === "payout") return "/delivery/earnings";
    if (n.type === "partner_status") return "/delivery/profile";
    if (d.order_id) return "/delivery/active";
    return null;
  }
  if (n.type === "support" || d.ticket_id) return "/admin/support";
  if (d.order_id) return "/admin/orders";
  if (n.type === "restaurant_status") return "/admin/restaurants";
  if (n.type === "partner_status") return "/admin/partners";
  return null;
}

/** Shared notification centre used by all four portals. */
export function NotificationsView({ role }: { role: Role }) {
  const qc = useQueryClient();
  const router = useRouter();
  const confirm = useConfirm();
  const [filter, setFilter] = React.useState<"all" | "unread">("all");
  const q = useInfiniteQuery({
    queryKey: ["notifications", filter],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.get<NPage>("/me/notifications", { page: pageParam as number, page_size: 20, unread: filter === "unread" ? true : undefined }),
    getNextPageParam: (l) => (l.has_more ? l.page + 1 : undefined),
    refetchInterval: 60_000,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = q.data?.pages[0]?.unread ?? 0;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["notifications"] }); qc.invalidateQueries({ queryKey: ["unread"] }); };

  const readAll = useMutation({ mutationFn: () => api.post("/me/notifications/read-all"), onSuccess: () => { refresh(); toast.success("All caught up"); }, onError: (e) => toast.error(errMsg(e)) });
  const clear = useMutation({ mutationFn: () => api.del("/me/notifications"), onSuccess: () => { refresh(); toast.success("Notifications cleared"); }, onError: (e) => toast.error(errMsg(e)) });
  const askClear = async () => { const { ok } = await confirm({ title: "Clear all notifications?", description: "This removes every notification from your list. It can't be undone.", confirmLabel: "Clear all", destructive: true }); if (ok) clear.mutate(); };

  const open = async (n: Notification) => {
    if (!n.is_read) {
      api.post(`/me/notifications/${n.id}/read`).then(refresh).catch(() => undefined);
    }
    const href = notificationHref(n, role);
    if (href) router.push(href);
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Notifications"
        description={unread > 0 ? `${unread} unread` : "You're all caught up."}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={unread === 0} loading={readAll.isPending} onClick={() => readAll.mutate()}><CheckCheck /> Mark all read</Button>
            <Button variant="ghost" size="sm" disabled={items.length === 0} loading={clear.isPending} onClick={askClear}><Trash2 /> Clear</Button>
          </div>
        }
      />
      <Segmented className="mb-4" label="Filter" value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "unread", label: "Unread", count: unread || undefined }]} />
      {q.isLoading && <div className="grid gap-2">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-16 rounded-xl" />)}</div>}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isSuccess && items.length === 0 && <EmptyState icon={<BellOff className="h-7 w-7" />} title={filter === "unread" ? "No unread notifications" : "Nothing here yet"} description="Order updates, offers and account alerts will show up here." />}
      <ul className="grid gap-2">
        {items.map((n) => {
          const Icon = ICONS[n.type] ?? Bell;
          const href = notificationHref(n, role);
          return (
            <li key={n.id}>
              <button type="button" onClick={() => open(n)} className={cn("flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition hover:bg-accent/50", !n.is_read ? "border-primary/30 bg-primary-soft/60" : "bg-card")} aria-label={`${n.title}. ${n.body}${n.is_read ? "" : " (unread)"}`}>
                <span className={cn("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full", !n.is_read ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}><Icon className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2"><span className={cn("truncate text-sm", !n.is_read ? "font-bold" : "font-semibold")}>{n.title}</span><span className="shrink-0 text-[11px] text-muted-foreground">{timeAgo(n.created_at)}</span></span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">{n.body}</span>
                  {href && <span className="mt-1 inline-block text-xs font-semibold text-primary">View →</span>}
                </span>
                {!n.is_read && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
      {q.hasNextPage && <div className="mt-5 flex justify-center"><Button variant="outline" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load older</Button></div>}
    </div>
  );
}
