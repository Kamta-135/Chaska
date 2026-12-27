"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell, Bike, ClipboardList, Home, LifeBuoy, Navigation, ShieldAlert, Timer, User, Wallet } from "lucide-react";
import { PortalShell, type NavItem } from "@/components/portal/portal-shell";
import { DeliveryMeProvider, useDeliveryMeQuery, useLiveLocation } from "@/components/delivery/context";
import { ErrorState, PageLoader } from "@/components/common/states";
import { useAuth, useRequireRole } from "@/lib/auth";
import { cn } from "@/lib/utils";

const UNAPPROVED_OK = ["/delivery", "/delivery/profile", "/delivery/earnings", "/delivery/history", "/delivery/help", "/delivery/notifications"];

function Inner({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const q = useDeliveryMeQuery(user?.role === "delivery");
  const path = usePathname();
  const router = useRouter();
  const me = q.data;
  const approved = me?.partner.status === "approved";
  useLiveLocation(!!me?.partner.is_online && !!approved);

  React.useEffect(() => {
    if (me && !approved && !UNAPPROVED_OK.some((p) => path === p)) router.replace("/delivery");
  }, [me, approved, path, router]);

  if (q.isLoading) return <PageLoader label="Getting your dashboard ready…" />;
  if (q.isError || !me) return <div className="mx-auto max-w-lg py-16"><ErrorState error={q.error} onRetry={() => q.refetch()} title="We couldn't open your delivery dashboard" /></div>;

  const p = me.partner;
  const all: (NavItem & { approved?: boolean })[] = [
    { href: "/delivery", label: "Home", icon: Home, exact: true },
    { href: "/delivery/requests", label: "Requests", icon: Bell, badge: me.pending_requests || undefined, approved: true },
    { href: "/delivery/active", label: "Active", icon: Navigation, badge: me.has_active ? 1 : undefined, approved: true },
    { href: "/delivery/earnings", label: "Earnings", icon: Wallet },
    { href: "/delivery/profile", label: "Profile", icon: User },
    { href: "/delivery/history", label: "History", icon: ClipboardList },
    { href: "/delivery/help", label: "Help & SOS", icon: LifeBuoy },
    { href: "/delivery/notifications", label: "Notifications", icon: Timer },
  ];
  const nav = all.filter((n) => !n.approved || approved);
  return (
    <DeliveryMeProvider me={me} refetch={() => q.refetch()}>
      <PortalShell role="delivery" nav={nav} subtitle={p.name} bottomTabs headerRight={approved ? <OnlinePill /> : undefined}>
        {!approved && (
          <div role="status" className="mb-5 flex items-start gap-3 rounded-2xl border border-warning/40 bg-warning-soft p-4 text-sm">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
            <div>
              <p className="font-bold text-warning">{p.status === "pending" ? "Your application is under review" : p.status === "rejected" ? "Your application was not approved" : "Your account is suspended"}</p>
              <p className="text-muted-foreground">{p.status_note || "Complete your profile with vehicle, licence and payout details. You can start accepting deliveries once the Chaska team approves you."}</p>
              <Link href="/delivery/profile" className="mt-1 inline-block font-semibold text-primary hover:underline">Complete profile</Link>
            </div>
          </div>
        )}
        {children}
      </PortalShell>
    </DeliveryMeProvider>
  );
}

function OnlinePill() {
  // lightweight header indicator; the real toggle lives on the Home page and Requests page
  const { user } = useAuth();
  const q = useDeliveryMeQuery(user?.role === "delivery");
  const online = !!q.data?.partner.is_online;
  return (
    <Link href="/delivery" className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold", online ? "border-success/30 bg-success-soft text-success" : "text-muted-foreground")} aria-label={online ? "You are online" : "You are offline"}>
      <Bike className="h-3.5 w-3.5" /> {online ? "Online" : "Offline"}
    </Link>
  );
}

export default function DeliveryLayout({ children }: { children: React.ReactNode }) {
  const { allowed } = useRequireRole(["delivery"]);
  if (!allowed) return <PageLoader label="Checking your access…" />;
  return <Inner>{children}</Inner>;
}
