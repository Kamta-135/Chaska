"use client";
import * as React from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/common/states";
import { useDebounced } from "@/lib/hooks";
import { cn } from "@/lib/utils";

/** Debounced search box state: `q` is what the person typed, `dq` is what should be sent to the API. */
export function useSearch(ms = 350) {
  const [q, setQ] = React.useState("");
  const dq = useDebounced(q.trim(), ms);
  return { q, setQ, dq };
}

export function SearchInput({ value, onChange, placeholder = "Search…", className, label }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; label?: string }) {
  return (
    <div className={cn("relative w-full sm:max-w-xs", className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input type="search" aria-label={label ?? placeholder} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="pl-9 pr-9" maxLength={80} />
      {value && (
        <button type="button" onClick={() => onChange("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Clear search">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export interface Col<T> {
  key: string;
  header: React.ReactNode;
  cell: (row: T) => React.ReactNode;
  align?: "right" | "center";
  className?: string;
}

/** Responsive data table (scrolls horizontally on phones). Rows may be made clickable / keyboard-activatable. */
export function DataTable<T>({ cols, rows, rowKey, onRowClick, fetching, minWidth = "44rem", empty, caption }: { cols: Col<T>[]; rows: T[]; rowKey: (r: T) => string; onRowClick?: (r: T) => void; fetching?: boolean; minWidth?: string; empty?: React.ReactNode; caption?: string }) {
  if (rows.length === 0) return <>{empty ?? <EmptyState emoji="🔎" title="Nothing here" description="No records match these filters." />}</>;
  return (
    <div className={cn("overflow-x-auto rounded-2xl border bg-card transition-opacity", fetching && "opacity-80")}>
      <table className="w-full text-left text-sm" style={{ minWidth }}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="border-b bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            {cols.map((c) => (
              <th key={c.key} scope="col" className={cn("whitespace-nowrap px-4 py-2.5 font-semibold", c.align === "right" && "text-right", c.align === "center" && "text-center", c.className)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={rowKey(r)}
              className={cn("border-b last:border-0", onRowClick && "cursor-pointer transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none")}
              tabIndex={onRowClick ? 0 : undefined}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              onKeyDown={onRowClick ? (e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onRowClick(r); } } : undefined}
            >
              {cols.map((c) => (
                <td key={c.key} className={cn("px-4 py-3 align-middle", c.align === "right" && "text-right tabular-nums", c.align === "center" && "text-center", c.className)}>
                  {c.cell(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Label / value pair used in detail drawers. */
export function KV({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid gap-0.5", className)}>
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-sm font-medium">{children ?? "—"}</dd>
    </div>
  );
}

export function Panel({ title, action, children, className }: { title?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-2xl border bg-card p-4 sm:p-5", className)}>
      {(title || action) && (
        <header className="mb-3 flex items-center justify-between gap-3">
          {title && <h2 className="font-display text-lg font-semibold">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

/** Row in a monetary breakdown. */
export function MoneyRow({ label, value, strong, negative, muted }: { label: React.ReactNode; value: React.ReactNode; strong?: boolean; negative?: boolean; muted?: boolean }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4 py-1 text-sm", strong && "border-t pt-2 font-bold", muted && "text-muted-foreground", negative && "text-success")}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/** Loading skeleton for a whole page. */
export function PageSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy aria-label="Loading">
      <div className="skeleton h-10 w-64 rounded-xl" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-24 rounded-xl" />)}</div>
      {Array.from({ length: rows }).map((_, i) => <div key={i} className="skeleton h-12 rounded-xl" />)}
    </div>
  );
}
