"use client";
import * as React from "react";
import { Minus, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function QtyStepper({ value, onChange, min = 0, max = 20, size = "md", busy, className, label = "item" }: { value: number; onChange: (n: number) => void; min?: number; max?: number; size?: "sm" | "md"; busy?: boolean; className?: string; label?: string }) {
  const h = size === "sm" ? "h-8" : "h-10";
  const btn = "flex w-8 items-center justify-center transition-colors hover:bg-primary/10 disabled:opacity-40 disabled:hover:bg-transparent";
  return (
    <div className={cn("inline-flex items-center overflow-hidden rounded-lg border-2 border-primary/70 bg-card font-bold text-primary", h, className)} role="group" aria-label={`Quantity of ${label}`}>
      <button type="button" className={cn(btn, size === "sm" ? "h-8" : "h-10")} onClick={() => onChange(value - 1)} disabled={busy || value <= min} aria-label={value <= 1 && min === 0 ? `Remove ${label}` : `Decrease ${label}`}>
        {value <= 1 && min === 0 ? <Trash2 className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}
      </button>
      <span className="min-w-6 select-none text-center text-sm tabular-nums" aria-live="polite">
        {value}
      </span>
      <button type="button" className={cn(btn, size === "sm" ? "h-8" : "h-10")} onClick={() => onChange(value + 1)} disabled={busy || value >= max} aria-label={`Increase ${label}`}>
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
