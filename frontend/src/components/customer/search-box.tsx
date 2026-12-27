"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Clock, Search, Sparkles, Store, Utensils, X } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useDebounced } from "@/lib/hooks";
import { useLocation } from "@/lib/location";
import { cn } from "@/lib/utils";

interface Suggestion { type: "dish" | "restaurant" | "cuisine" | "query" | string; label: string; sub?: string; id?: string; slug?: string; emoji?: string }

/** Search field with live suggestions; Enter runs the natural-language search page. */
export function SearchBox({ className, initial = "", autoFocus, size = "md", onSubmitted }: { className?: string; initial?: string; autoFocus?: boolean; size?: "md" | "lg"; onSubmitted?: () => void }) {
  const router = useRouter();
  const { user } = useAuth();
  const { q: coords } = useLocation();
  const [value, setValue] = React.useState(initial);
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(-1);
  const wrap = React.useRef<HTMLDivElement>(null);
  const dq = useDebounced(value.trim(), 200);
  React.useEffect(() => setValue(initial), [initial]);

  const sugg = useQuery({ queryKey: ["suggest", dq, coords.lat.toFixed(2), coords.lng.toFixed(2)], queryFn: () => api.get<{ items: Suggestion[] }>("/search/suggest", { q: dq, ...coords }), enabled: open && dq.length >= 2, staleTime: 60_000 });
  const hist = useQuery({ queryKey: ["search-history"], queryFn: () => api.get<{ items: string[] }>("/search/history"), enabled: open && !!user && user.role === "customer" && dq.length < 2, staleTime: 30_000 });

  React.useEffect(() => {
    const h = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  const go = (q: string) => {
    const t = q.trim();
    if (!t) return;
    setOpen(false);
    router.push(`/search?q=${encodeURIComponent(t)}`);
    onSubmitted?.();
  };
  const pick = (s: Suggestion) => {
    setOpen(false);
    if (s.type === "restaurant" && (s.slug || s.id)) router.push(`/restaurant/${s.slug || s.id}`);
    else if (s.type === "dish" && s.id) router.push(`/food/${s.id}`);
    else go(s.label);
    onSubmitted?.();
  };
  const items: Suggestion[] = dq.length >= 2 ? sugg.data?.items ?? [] : (hist.data?.items ?? []).slice(0, 6).map((h) => ({ type: "query", label: h }));

  return (
    <div ref={wrap} className={cn("relative", className)}>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (active >= 0 && items[active]) pick(items[active]);
          else go(value);
        }}
      >
        <Search className={cn("pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground", size === "lg" ? "h-5 w-5" : "h-4 w-4")} />
        <input
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(items.length - 1, a + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(-1, a - 1));
            } else if (e.key === "Escape") setOpen(false);
          }}
          autoFocus={autoFocus}
          maxLength={200}
          role="combobox"
          aria-expanded={open && items.length > 0}
          aria-controls="search-suggestions"
          aria-label="Search dishes, restaurants or a craving"
          autoComplete="off"
          placeholder={size === "lg" ? "Try “spicy paneer under ₹300 for 2”" : "Search dishes, restaurants…"}
          className={cn("w-full rounded-full border border-input bg-card pl-10 pr-10 shadow-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-ring/30", size === "lg" ? "h-12 py-3 text-base" : "h-10 text-sm")}
        />
        {value && (
          <button type="button" aria-label="Clear search" onClick={() => setValue("")} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-accent">
            <X className="h-4 w-4" />
          </button>
        )}
      </form>
      {open && items.length > 0 && (
        <ul id="search-suggestions" role="listbox" className="absolute inset-x-0 top-full z-50 mt-2 max-h-[60dvh] overflow-y-auto rounded-2xl border bg-popover p-1.5 shadow-lift">
          {dq.length < 2 && <li className="px-2.5 pb-1 pt-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Recent searches</li>}
          {items.map((s, i) => {
            const Icon = s.type === "restaurant" ? Store : s.type === "dish" ? Utensils : s.type === "query" ? Clock : Sparkles;
            return (
              <li key={`${s.type}-${s.label}-${i}`} role="option" aria-selected={i === active}>
                <button type="button" onMouseEnter={() => setActive(i)} onClick={() => pick(s)} className={cn("flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm transition", i === active ? "bg-accent" : "hover:bg-accent/60")}>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-base">{s.emoji || <Icon className="h-4 w-4 text-primary" />}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{s.label}</span>
                    {s.sub && <span className="block truncate text-xs text-muted-foreground">{s.sub}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
