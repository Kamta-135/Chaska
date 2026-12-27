"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { Bell, ChevronDown, Heart, HelpCircle, Home, LayoutDashboard, LogIn, LogOut, MapPin, Receipt, Search, Settings, ShoppingBag, Stamp, UserRound, CreditCard, Coins } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Avatar } from "@/components/ui/avatar";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { roleHome, useAuth } from "@/lib/auth";
import { DISCLAIMER, TAGLINE } from "@/lib/config";
import { useCart, useConfig, useUnread } from "@/lib/hooks";
import { useLocation } from "@/lib/location";
import { cn, inr } from "@/lib/utils";
import { DishSheetProvider } from "./dish-sheet";
import { LocationPicker } from "./location-picker";
import { SearchBox } from "./search-box";

const NAV = [
  { href: "/home", label: "Home" },
  { href: "/restaurants", label: "Restaurants" },
  { href: "/offers", label: "Offers" },
  { href: "/group-order", label: "Group order" },
  { href: "/ai-assistant", label: "AI assistant" },
];

function CartButton() {
  const { user } = useAuth();
  const { data } = useCart();
  const n = user?.role === "customer" ? data?.quote.item_count ?? 0 : 0;
  return (
    <Button asChild variant="ghost" size="icon" className="relative" aria-label={`Cart${n ? `, ${n} items` : ""}`}>
      <Link href="/cart">
        <ShoppingBag className="h-[18px] w-[18px]" />
        {n > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-mango px-1 text-[10px] font-extrabold text-mango-foreground">{n}</span>}
      </Link>
    </Button>
  );
}

function Bell_() {
  const unread = useUnread();
  return (
    <Button asChild variant="ghost" size="icon" className="relative" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}>
      <Link href="/notifications">
        <Bell className="h-[18px] w-[18px]" />
        {unread > 0 && <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border-2 border-background bg-destructive" />}
      </Link>
    </Button>
  );
}

export function UserMenu() {
  const { user, logout } = useAuth();
  const router = useRouter();
  if (!user)
    return (
      <div className="flex items-center gap-1.5">
        <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
          <Link href="/login">Log in</Link>
        </Button>
        <Button asChild size="sm">
          <Link href="/signup">
            <LogIn className="sm:hidden" />
            <span>Sign up</span>
          </Link>
        </Button>
      </div>
    );
  const items = [
    { href: "/profile", label: "My profile", icon: UserRound },
    { href: "/orders", label: "My orders", icon: Receipt },
    { href: "/favorites", label: "Favourites", icon: Heart },
    { href: "/food-passport", label: "Food Passport", icon: Stamp },
    { href: "/foodcoins", label: "FoodCoins", icon: Coins },
    { href: "/addresses", label: "Addresses", icon: MapPin },
    { href: "/payments", label: "Payments & wallet", icon: CreditCard },
    { href: "/settings", label: "Settings", icon: Settings },
    { href: "/help", label: "Help & support", icon: HelpCircle },
  ];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex items-center gap-1.5 rounded-full p-0.5 pr-1.5 transition hover:bg-accent" aria-label="Account menu">
          <Avatar src={user.avatar_url} name={user.full_name} className="h-8 w-8" />
          <ChevronDown className="hidden h-3.5 w-3.5 text-muted-foreground sm:block" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <div className="px-2.5 py-2">
          <p className="truncate text-sm font-bold">{user.full_name}</p>
          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
        </div>
        <DropdownMenuSeparator />
        {user.role !== "customer" && (
          <>
            <DropdownMenuItem asChild>
              <Link href={roleHome(user.role)}>
                <LayoutDashboard className="h-4 w-4" /> Open {user.role} portal
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {user.role === "customer" && (
          <>
            <DropdownMenuLabel>Account</DropdownMenuLabel>
            {items.map((i) => (
              <DropdownMenuItem key={i.href} asChild>
                <Link href={i.href}>
                  <i.icon className="h-4 w-4" /> {i.label}
                </Link>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem
          destructive
          onSelect={() => {
            logout();
            router.push("/");
          }}
        >
          <LogOut className="h-4 w-4" /> Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Header() {
  const { loc, openPicker } = useLocation();
  const { user } = useAuth();
  const path = usePathname();
  return (
    <header className="sticky top-0 z-40 border-b glass">
      <div className="container flex h-14 items-center gap-2 sm:h-16 sm:gap-4">
        <Link href={user?.role === "customer" ? "/home" : "/"} aria-label="Chaska home" className="shrink-0">
          <Logo markClassName="h-8 w-8" />
        </Link>
        <button onClick={() => openPicker(true)} className="flex min-w-0 max-w-[10.5rem] items-center gap-1.5 rounded-full border bg-card px-2.5 py-1.5 text-left text-xs transition hover:border-primary sm:max-w-[15rem] sm:px-3" aria-label={`Delivering to ${loc.label}. Change location`}>
          <MapPin className="h-4 w-4 shrink-0 text-primary" />
          <span className="min-w-0 truncate font-semibold">{loc.label}</span>
          <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
        </button>
        <SearchBox className="ml-2 hidden max-w-xl flex-1 md:block" />
        <nav className="ml-auto hidden items-center gap-0.5 xl:flex" aria-label="Main">
          {NAV.slice(2).map((n) => (
            <Link key={n.href} href={n.href} className={cn("rounded-lg px-2.5 py-1.5 text-sm font-semibold transition hover:bg-accent", path.startsWith(n.href) && "bg-accent text-primary")}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-0.5 xl:ml-0">
          <Button asChild variant="ghost" size="icon" className="md:hidden" aria-label="Search">
            <Link href="/search">
              <Search className="h-[18px] w-[18px]" />
            </Link>
          </Button>
          <ThemeToggle />
          {user?.role === "customer" && <Bell_ />}
          <CartButton />
          <UserMenu />
        </div>
      </div>
    </header>
  );
}

const TABS = [
  { href: "/home", label: "Home", icon: Home },
  { href: "/search", label: "Search", icon: Search },
  { href: "/cart", label: "Cart", icon: ShoppingBag },
  { href: "/orders", label: "Orders", icon: Receipt },
  { href: "/profile", label: "You", icon: UserRound },
];

export function BottomNav() {
  const path = usePathname();
  const { data } = useCart();
  const { user } = useAuth();
  const n = user?.role === "customer" ? data?.quote.item_count ?? 0 : 0;
  return (
    <nav aria-label="Primary" className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t glass md:hidden">
      <ul className="grid grid-cols-5">
        {TABS.map((t) => {
          const active = path === t.href || (t.href !== "/home" && path.startsWith(t.href));
          return (
            <li key={t.href}>
              <Link href={t.href} aria-current={active ? "page" : undefined} className={cn("relative flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition", active ? "text-primary" : "text-muted-foreground")}>
                <t.icon className={cn("h-5 w-5", active && "scale-110")} />
                {t.label}
                {t.href === "/cart" && n > 0 && <span className="absolute right-[28%] top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-mango px-1 text-[10px] font-extrabold text-mango-foreground">{n}</span>}
                {active && <span className="absolute inset-x-6 top-0 h-0.5 rounded-full bg-primary" />}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Sticky "view cart" strip that appears whenever the cart has items (above the bottom nav on phones). */
function CartBar() {
  const path = usePathname();
  const { user } = useAuth();
  const { data } = useCart();
  const show = user?.role === "customer" && !!data && data.quote.item_count > 0 && !["/cart", "/checkout"].some((p) => path.startsWith(p)) && !path.startsWith("/group-order");
  return (
    <AnimatePresence>
      {show && data && (
        <motion.div initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 60, opacity: 0 }} transition={{ type: "spring", stiffness: 380, damping: 32 }} className="fixed inset-x-3 bottom-[4.25rem] z-30 md:inset-x-auto md:bottom-5 md:right-5 md:w-96">
          <Link href="/cart" className="flex items-center justify-between gap-3 rounded-2xl bg-primary px-4 py-3 text-primary-foreground shadow-lift transition hover:brightness-110">
            <span className="min-w-0 text-sm">
              <span className="block font-bold">
                {data.quote.item_count} item{data.quote.item_count > 1 ? "s" : ""} · {inr(data.quote.subtotal)}
              </span>
              <span className="block truncate text-xs opacity-80">{data.cart.restaurant?.name}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-sm font-bold">
              View cart <ShoppingBag className="h-4 w-4" />
            </span>
          </Link>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Footer() {
  return (
    <footer className="mt-16 border-t bg-card/60 pb-24 md:pb-0">
      <div className="container grid gap-8 py-10 sm:grid-cols-2 lg:grid-cols-4">
        <div className="grid content-start gap-3">
          <Logo />
          <p className="max-w-xs text-sm text-muted-foreground">{TAGLINE}</p>
          <p className="max-w-xs text-xs text-muted-foreground">{DISCLAIMER}</p>
        </div>
        <FooterCol title="Explore" links={[["/restaurants", "Restaurants"], ["/categories", "Categories"], ["/offers", "Offers & coupons"], ["/search", "Smart search"], ["/ai-assistant", "AI assistant"]]} />
        <FooterCol title="Rewards" links={[["/food-passport", "Food Passport"], ["/foodcoins", "FoodCoins"], ["/group-order", "Group order"], ["/favorites", "Favourites"]]} />
        <FooterCol title="Partner with Chaska" links={[["/signup?role=restaurant", "List your restaurant"], ["/signup?role=delivery", "Deliver with us"], ["/help", "Help & support"], ["/login", "Partner login"]]} />
      </div>
      <div className="border-t">
        <div className="container flex flex-wrap items-center justify-between gap-2 py-4 text-xs text-muted-foreground">
          <span>© {new Date().getFullYear()} Chaska. Made in India for hungry people on a budget.</span>
          <span className="flex gap-3">
            <Link href="/help#privacy" className="hover:text-primary">Privacy</Link>
            <Link href="/help#terms" className="hover:text-primary">Terms</Link>
            <Link href="/help#refunds" className="hover:text-primary">Refund policy</Link>
          </span>
        </div>
      </div>
    </footer>
  );
}
function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <h3 className="mb-3 text-sm font-bold">{title}</h3>
      <ul className="grid gap-2 text-sm text-muted-foreground">
        {links.map(([href, label]) => (
          <li key={href}>
            <Link href={href} className="transition hover:text-primary">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Full chrome for every customer-facing page. */
function MaintenanceBanner() {
  const cfg = useConfig();
  if (!cfg.data?.platform?.maintenance) return null;
  return (
    <div role="status" className="border-b border-warning/40 bg-warning-soft px-4 py-2 text-center text-sm font-semibold text-warning">
      Chaska is taking a short break for maintenance — you can browse, but new orders are paused. Please check back soon.
    </div>
  );
}

export function CustomerShell({ children, bare }: { children: React.ReactNode; bare?: boolean }) {
  return (
    <DishSheetProvider>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-lg focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        Skip to content
      </a>
      <MaintenanceBanner />
      <Header />
      <main id="main" className="container min-h-[60dvh] pb-28 pt-5 md:pb-10">
        {children}
      </main>
      {!bare && <Footer />}
      <CartBar />
      <BottomNav />
      <LocationPicker />
    </DishSheetProvider>
  );
}
