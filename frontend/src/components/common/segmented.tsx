"use client";
import * as React from "react";
import { cn } from "@/lib/utils";

/** Single-select pill group (radio semantics). */
export function Segmented<T extends string>({ value, onChange, options, className, size = "md", label }: { value: T; onChange: (v: T) => void; options: { value: T; label: React.ReactNode; count?: number }[]; className?: string; size?: "sm" | "md"; label?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("no-scrollbar inline-flex max-w-full gap-1 overflow-x-auto rounded-xl bg-muted p-1", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg font-semibold transition-all",
            size === "sm" ? "px-2.5 py-1 text-xs" : "px-3.5 py-1.5 text-sm",
            value === o.value ? "bg-card text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
          {o.count !== undefined && <span className={cn("rounded-full px-1.5 text-[10px] font-bold", value === o.value ? "bg-primary text-primary-foreground" : "bg-background/70")}>{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Toggle chip (checkbox semantics) used for filters. */
export function Chip({ active, onClick, children, className, icon }: { active?: boolean; onClick?: () => void; children: React.ReactNode; className?: string; icon?: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={!!active}
      onClick={onClick}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition-all sm:text-sm",
        active ? "border-primary bg-primary text-primary-foreground shadow-soft" : "border-input bg-card hover:border-primary/50 hover:bg-accent",
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
}
