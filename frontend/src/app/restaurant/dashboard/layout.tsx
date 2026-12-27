"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BarChart3, Bell, ChefHat, ClipboardList, LayoutDashboard, LifeBuoy, MessageSquare, Package, Settings, Store, Tag, UserCog, Users, UtensilsCrossed, ShieldAlert } from "lucide-react";
import { PortalShell, type NavItem } from "@/components/portal/portal-shell";
import { AvailabilityToggle } from "@/components/restaurant/availability-toggle";
import { RestaurantMeProvider, useRestaurantMeQuery } from "@/components/restaurant/context";
import { ErrorState, PageLoader } from "@/components/common/states";
import { useAuth, useRequireRole } from "@/lib/auth";

const ALWAYS = ["/restaurant/dashboard", "/restaurant/dashboard/profile", "/restaurant/dashboard/settings", "/restaurant/dashboard/support", "/restaurant/dashboard/notifications"];
const KITCHEN = ["/restaurant/dashboard/orders", "/restaurant/dashboard/inventory", "/restaurant/dashboard/reviews", "/restaurant/dashboard/menu", "/restaurant/dashboard/support", "/restaurant/dashboard/notifications"];

function Inner({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const q = useRestaurantMeQuery(user?.role === "restaurant");
  const path = usePathname();
  const router = useRouter();
  const me = q.data;

  // kitchen staff and not-yet-approved restaurants only see the pages the API lets them use
  const status = me?.restaurant.status;
  const staffRole = me?.staff_role;
  const allowedPaths = React.useMemo(() => (!status ? null : status !== "approved" ? ALWAYS : staffRole === "kitchen" ? [...KITCHEN, "/restaurant/dashboard"] : null), [status, staffRole]);
  React.useEffect(() => {
    if (!me || !allowedPaths) return;
    const ok = allowedPaths.some((p) => (p === "/restaurant/dashboard" ? path === p : path === p || path.startsWith(p + "/")));
    if (!ok) router.replace(me.restaurant.status !== "approved" ? "/restaurant/dashboard" : "/restaurant/dashboard/orders");
  }, [me, allowedPaths, path, router]);

  if (q.isLoading) return <PageLoader label="Opening your kitchen…" />;
  if (q.isError || !me) return <div className="mx-auto max-w-lg py-16"><ErrorState error={q.error} onRetry={() => q.refetch()} title="We couldn't open your restaurant" /></div>;

  const approved = me.restaurant.status === "approved";
  const manage = me.staff_role !== "kitchen";
  const all: (NavItem & { manage?: boolean; approved?: boolean })[] = [
    { href: "/restaurant/dashboard", label: "Overview", icon: LayoutDashboard, exact: true },
    { href: "/restaurant/dashboard/orders", label: "Orders", icon: ClipboardList, badge: me.counts.new || undefined, approved: true },
    { href: "/restaurant/dashboard/menu", label: "Menu", icon: UtensilsCrossed, approved: true },
    { href: "/restaurant/dashboard/inventory", label: "Inventory", icon: Package, approved: true },
    { href: "/restaurant/dashboard/offers", label: "Offers & coupons", icon: Tag, manage: true, approved: true },
    { href: "/restaurant/dashboard/reviews", label: "Reviews", icon: MessageSquare, approved: true },
    { href: "/restaurant/dashboard/customers", label: "Customers", icon: Users, manage: true, approved: true },
    { href: "/restaurant/dashboard/analytics", label: "Analytics", icon: BarChart3, manage: true, approved: true },
    { href: "/restaurant/dashboard/staff", label: "Staff", icon: UserCog, manage: true, approved: true },
    { href: "/restaurant/dashboard/profile", label: "Restaurant profile", icon: Store },
    { href: "/restaurant/dashboard/settings", label: "Settings", icon: Settings },
    { href: "/restaurant/dashboard/notifications", label: "Notifications", icon: Bell },
    { href: "/restaurant/dashboard/support", label: "Support", icon: LifeBuoy },
  ];
  const nav: NavItem[] = all.filter((n) => (!n.manage || manage) && (!n.approved || approved));
  const mobile = nav.filter((n) => ["Overview", "Orders", "Menu", "Inventory", "Settings"].includes(n.label));

  return (
    <RestaurantMeProvider me={me} refetch={() => q.refetch()}>
      <PortalShell role="restaurant" nav={nav} subtitle={me.restaurant.name} headerRight={<AvailabilityToggle />} bottomTabs={false}>
        {!approved && (
          <div role="status" className="mb-5 flex items-start gap-3 rounded-2xl border border-warning/40 bg-warning-soft p-4 text-sm">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
            <div>
              <p className="font-bold text-warning">{me.restaurant.status === "pending" ? "Your restaurant is awaiting approval" : me.restaurant.status === "rejected" ? "Your application needs changes" : "Your restaurant is suspended"}</p>
              <p className="text-muted-foreground">{me.restaurant.status_note || "Finish your profile and upload your documents. Orders and menu tools unlock once an admin approves you."}</p>
              <Link href="/restaurant/dashboard/profile" className="mt-1 inline-block font-semibold text-primary hover:underline">Go to restaurant profile</Link>
            </div>
          </div>
        )}
        {me.staff_role === "kitchen" && approved && <p className="mb-4 flex items-center gap-2 text-xs font-medium text-muted-foreground"><ChefHat className="h-4 w-4" /> Signed in as kitchen staff — you can manage orders, stock and reviews.</p>}
        {children}
        {/* mobile quick tabs */}
        <nav aria-label="Quick tabs" className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t glass lg:hidden">
          <ul className="grid" style={{ gridTemplateColumns: `repeat(${mobile.length}, minmax(0, 1fr))` }}>
            {mobile.map((n) => {
              const active = n.exact ? path === n.href : path === n.href || path.startsWith(n.href + "/");
              return (
                <li key={n.href}>
                  <Link href={n.href} aria-current={active ? "page" : undefined} className={`relative flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${active ? "text-primary" : "text-muted-foreground"}`}>
                    <n.icon className="h-5 w-5" />{n.label}
                    {!!n.badge && <span className="absolute right-[22%] top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground">{n.badge}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="h-16 lg:hidden" aria-hidden />
      </PortalShell>
    </RestaurantMeProvider>
  );
}

export default function RestaurantDashboardLayout({ children }: { children: React.ReactNode }) {
  const { allowed } = useRequireRole(["restaurant"]);
  if (!allowed) return <PageLoader label="Checking your access…" />;
  return <Inner>{children}</Inner>;
}
