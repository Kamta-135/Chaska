"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, LogOut, Menu, Radio, type LucideIcon } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PageLoader } from "@/components/common/states";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { api } from "@/lib/api";
import { useRequireRole, useAuth } from "@/lib/auth";
import { useUnread } from "@/lib/hooks";
import { useRealtime } from "@/lib/realtime";
import type { Notification, Paged, Role } from "@/lib/types";
import { cn, timeAgo } from "@/lib/utils";

export interface NavItem { href: string; label: string; icon: LucideIcon; exact?: boolean; badge?: number }

function NotificationBell() {
  const unread = useUnread();
  const qc = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const list = useQuery({ queryKey: ["notifications", "bell"], queryFn: () => api.get<Paged<Notification>>("/me/notifications", { page_size: 8 }), enabled: open });
  const readAll = useMutation({
    mutationFn: () => api.post("/me/notifications/read-all"),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["notifications"] });
      qc.invalidateQueries({ queryKey: ["unread"] });
    },
  });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}>
          <Bell className="h-[18px] w-[18px]" />
          {unread > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground">{unread > 9 ? "9+" : unread}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[22rem] max-w-[calc(100vw-1.5rem)] p-0">
        <div className="flex items-center justify-between border-b px-3.5 py-2.5">
          <p className="text-sm font-bold">Notifications</p>
          <Button variant="ghost" size="sm" onClick={() => readAll.mutate()} disabled={!unread || readAll.isPending}>
            <CheckCheck /> Mark all read
          </Button>
        </div>
        <div className="max-h-80 overflow-y-auto">
          {list.isLoading && <p className="p-4 text-sm text-muted-foreground">Loading…</p>}
          {list.data?.items.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">You're all caught up.</p>}
          {list.data?.items.map((n) => (
            <div key={n.id} className={cn("border-b px-3.5 py-2.5 last:border-0", !n.is_read && "bg-primary-soft/60")}>
              <p className="text-sm font-semibold">{n.title}</p>
              <p className="text-xs text-muted-foreground">{n.body}</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground/80">{timeAgo(n.created_at)}</p>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function LiveDot() {
  const { status } = useRealtime();
  const live = status === "open";
  return (
    <span className={cn("hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold sm:inline-flex", live ? "border-success/30 bg-success-soft text-success" : "text-muted-foreground")} title={live ? "Realtime updates connected" : "Reconnecting to live updates…"}>
      <Radio className={cn("h-3 w-3", live && "animate-pulse")} /> {live ? "Live" : status === "connecting" ? "Connecting" : "Offline"}
    </span>
  );
}

function NavList({ items, onNavigate }: { items: NavItem[]; onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <ul className="grid gap-0.5">
      {items.map((n) => {
        const active = n.exact ? path === n.href : path === n.href || path.startsWith(n.href + "/");
        return (
          <li key={n.href}>
            <Link href={n.href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={cn("flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition", active ? "bg-primary text-primary-foreground shadow-soft" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
              <n.icon className="h-[18px] w-[18px]" />
              <span className="flex-1">{n.label}</span>
              {!!n.badge && <span className={cn("rounded-full px-1.5 text-[11px] font-bold", active ? "bg-primary-foreground/20" : "bg-mango text-mango-foreground")}>{n.badge}</span>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

const ROLE_LABEL: Record<string, string> = { restaurant: "Restaurant", delivery: "Delivery", admin: "Admin" };

export function PortalShell({ role, nav, children, headerRight, subtitle, bottomTabs }: { role: Role; nav: NavItem[]; children: React.ReactNode; headerRight?: React.ReactNode; subtitle?: string; bottomTabs?: boolean }) {
  const { allowed } = useRequireRole([role]);
  const { user, logout } = useAuth();
  const router = useRouter();
  const [drawer, setDrawer] = React.useState(false);
  const path = usePathname();
  React.useEffect(() => setDrawer(false), [path]);

  if (!allowed || !user) return <PageLoader label="Checking your access…" />;

  return (
    <div className="min-h-dvh">
      <a href="#portal-main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-lg focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        Skip to content
      </a>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r bg-card lg:flex" aria-label={`${ROLE_LABEL[role]} navigation`}>
        <div className="flex h-16 items-center gap-2 border-b px-5">
          <Logo markClassName="h-8 w-8" />
        </div>
        <div className="px-5 pb-1 pt-4">
          <Badge variant="soft">{ROLE_LABEL[role]} portal</Badge>
          {subtitle && <p className="mt-1.5 truncate text-sm font-bold">{subtitle}</p>}
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label="Sections">
          <NavList items={nav} />
        </nav>
        <div className="border-t p-3">
          <div className="flex items-center gap-2.5 rounded-xl p-2">
            <Avatar src={user.avatar_url} name={user.full_name} className="h-9 w-9" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{user.full_name}</p>
              <p className="truncate text-xs text-muted-foreground">{user.email}</p>
            </div>
          </div>
          <Button
            variant="ghost"
            className="mt-1 w-full justify-start text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => {
              logout();
              router.push("/login");
            }}
          >
            <LogOut /> Log out
          </Button>
        </div>
      </aside>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b px-3 glass sm:h-16 sm:px-6">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setDrawer(true)} aria-label="Open menu">
            <Menu />
          </Button>
          <Link href="/" className="lg:hidden" aria-label="Chaska">
            <Logo showText={false} markClassName="h-8 w-8" />
          </Link>
          <div className="ml-1 min-w-0 flex-1 truncate text-sm font-bold lg:hidden">{ROLE_LABEL[role]}</div>
          <div className="hidden flex-1 lg:block" />
          <LiveDot />
          {headerRight}
          <ThemeToggle />
          <NotificationBell />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="rounded-full lg:hidden" aria-label="Account">
                <Avatar src={user.avatar_url} name={user.full_name} className="h-8 w-8" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <div className="px-2.5 py-2 text-sm font-bold">{user.full_name}</div>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                destructive
                onSelect={() => {
                  logout();
                  router.push("/login");
                }}
              >
                <LogOut className="h-4 w-4" /> Log out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        <main id="portal-main" className={cn("px-3 py-5 sm:px-6 sm:py-6", bottomTabs && "pb-24 lg:pb-6")}>
          <div className="mx-auto max-w-7xl">{children}</div>
        </main>
      </div>

      {bottomTabs && (
        <nav aria-label="Primary" className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t glass lg:hidden">
          <ul className="grid" style={{ gridTemplateColumns: `repeat(${Math.min(nav.length, 5)}, minmax(0, 1fr))` }}>
            {nav.slice(0, 5).map((n) => {
              const active = n.exact ? path === n.href : path === n.href || path.startsWith(n.href + "/");
              return (
                <li key={n.href}>
                  <Link href={n.href} aria-current={active ? "page" : undefined} className={cn("flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold", active ? "text-primary" : "text-muted-foreground")}>
                    <n.icon className="h-5 w-5" />
                    {n.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}

      <Dialog open={drawer} onOpenChange={setDrawer}>
        <DialogContent side="left" hideClose className="gap-2 p-0">
          <div className="flex h-14 items-center border-b px-5">
            <DialogTitle className="sr-only">Menu</DialogTitle>
            <Logo markClassName="h-8 w-8" />
          </div>
          <div className="flex-1 overflow-y-auto px-3 pb-3">
            <Badge variant="soft" className="mb-2 ml-2">{ROLE_LABEL[role]} portal</Badge>
            <NavList items={nav} onNavigate={() => setDrawer(false)} />
          </div>
          <div className="border-t p-3">
            <Button
              variant="ghost"
              className="w-full justify-start text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => {
                logout();
                router.push("/login");
              }}
            >
              <LogOut /> Log out
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
