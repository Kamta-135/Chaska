"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, Bell, Bike, ClipboardList, Coins, CreditCard, Gavel, LayoutDashboard, LifeBuoy, Megaphone, MessageSquare, RotateCcw, ScrollText, Settings, Store, Tag, TicketPercent, Users, Wallet } from "lucide-react";
import { PortalShell, type NavItem } from "@/components/portal/portal-shell";
import { PageLoader } from "@/components/common/states";
import { api } from "@/lib/api";
import { useRequireRole } from "@/lib/auth";
import type { Attention } from "@/components/admin/types";

/** Counts that drive the sidebar badges (also used by the dashboard's "needs attention" panel). */
function useAttention(enabled = true) {
  return useQuery({
    queryKey: ["admin", "dashboard", "attention"],
    queryFn: async () => (await api.get<{ attention: Attention }>("/admin/dashboard", { range: "today" })).attention,
    enabled,
    refetchInterval: 45_000,
    staleTime: 20_000,
  });
}

function Inner({ children }: { children: React.ReactNode }) {
  const a = useAttention().data;
  const nav: NavItem[] = [
    { href: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true },
    { href: "/admin/orders", label: "Orders", icon: ClipboardList, badge: a?.stuck_orders || undefined },
    { href: "/admin/restaurants", label: "Restaurants", icon: Store, badge: a?.pending_restaurants || undefined },
    { href: "/admin/partners", label: "Delivery partners", icon: Bike, badge: a?.pending_partners || undefined },
    { href: "/admin/users", label: "Users", icon: Users },
    { href: "/admin/payments", label: "Payments", icon: CreditCard },
    { href: "/admin/refunds", label: "Refunds", icon: RotateCcw, badge: a?.pending_refunds || undefined },
    { href: "/admin/payouts", label: "Partner payouts", icon: Wallet, badge: a?.pending_payouts || undefined },
    { href: "/admin/coupons", label: "Coupons", icon: TicketPercent },
    { href: "/admin/offers", label: "Offers", icon: Tag },
    { href: "/admin/reviews", label: "Reviews", icon: MessageSquare, badge: a?.flagged_reviews || undefined },
    { href: "/admin/support", label: "Support", icon: LifeBuoy, badge: a?.open_tickets || undefined },
    { href: "/admin/disputes", label: "Disputes", icon: Gavel },
    { href: "/admin/analytics", label: "Analytics", icon: BarChart3 },
    { href: "/admin/foodcoins", label: "FoodCoins & challenges", icon: Coins },
    { href: "/admin/broadcast", label: "Broadcast", icon: Megaphone },
    { href: "/admin/audit", label: "Audit log", icon: ScrollText },
    { href: "/admin/settings", label: "Settings", icon: Settings },
    { href: "/admin/notifications", label: "Notifications", icon: Bell },
  ];
  return (
    <PortalShell role="admin" nav={nav} subtitle="Operations console" bottomTabs>
      {children}
    </PortalShell>
  );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { allowed } = useRequireRole(["admin"]);
  if (!allowed) return <PageLoader label="Checking your access…" />;
  return <Inner>{children}</Inner>;
}
