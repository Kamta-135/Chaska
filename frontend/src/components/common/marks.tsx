import * as React from "react";
import { Star } from "lucide-react";
import { cn, inr } from "@/lib/utils";

/** Indian FSSAI-style diet mark: square outline with a dot. */
export function VegMark({ diet: dietProp, isVeg, className }: { diet?: string; isVeg?: boolean; className?: string }) {
  const diet = dietProp ?? (isVeg === false ? "non_veg" : "veg");
  const color = diet === "egg" ? "hsl(38 92% 46%)" : diet === "non_veg" ? "hsl(var(--nonveg))" : "hsl(var(--veg))";
  const label = diet === "egg" ? "Contains egg" : diet === "non_veg" ? "Non-vegetarian" : diet === "vegan" ? "Vegan" : "Vegetarian";
  return (
    <span title={label} role="img" aria-label={label} className={cn("inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border-2 bg-white", className)} style={{ borderColor: color }}>
      {diet === "non_veg" ? <span className="h-0 w-0 border-x-[4px] border-b-[7px] border-x-transparent" style={{ borderBottomColor: color }} /> : <span className="h-2 w-2 rounded-full" style={{ background: color }} />}
    </span>
  );
}
export const dietOf = (d: { diet?: string; is_veg?: boolean }) => d.diet || (d.is_veg ? "veg" : "non_veg");

export function RatingPill({ value, count, className }: { value: number; count?: number; className?: string }) {
  if (!value) return <span className={cn("inline-flex items-center rounded-md bg-secondary px-1.5 py-0.5 text-[11px] font-bold text-muted-foreground", className)}>New</span>;
  const tone = value >= 4 ? "bg-success text-success-foreground" : value >= 3 ? "bg-mango text-mango-foreground" : "bg-destructive text-destructive-foreground";
  return (
    <span className={cn("inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-bold", tone, className)} aria-label={`Rated ${value.toFixed(1)} out of 5`}>
      {value.toFixed(1)} <Star className="h-2.5 w-2.5 fill-current" />
      {count !== undefined && <span className="ml-1 font-medium opacity-80">({count})</span>}
    </span>
  );
}

export function Price({ price, mrp, className, size = "md" }: { price: number; mrp?: number | null; className?: string; size?: "sm" | "md" | "lg" }) {
  const text = { sm: "text-sm", md: "text-base", lg: "text-xl" }[size];
  return (
    <span className={cn("inline-flex items-baseline gap-1.5", className)}>
      <span className={cn("font-bold tabular-nums", text)}>{inr(price)}</span>
      {mrp && mrp > price ? <span className="text-xs text-muted-foreground line-through tabular-nums">{inr(mrp)}</span> : null}
    </span>
  );
}

export function SpiceMeter({ level, className }: { level: number; className?: string }) {
  const labels = ["Not spicy", "Mild", "Medium", "Spicy", "Extra hot"];
  if (level <= 0) return null;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-[11px] font-semibold text-destructive", className)} title={labels[Math.min(level, 4)]}>
      {Array.from({ length: Math.min(level, 4) }).map((_, i) => (
        <span key={i} aria-hidden>🌶️</span>
      ))}
      <span className="sr-only">{labels[Math.min(level, 4)]}</span>
    </span>
  );
}

export function RatingInput({ value, onChange, label, size = "md" }: { value: number; onChange: (v: number) => void; label?: string; size?: "sm" | "md" | "lg" }) {
  const sz = { sm: "h-5 w-5", md: "h-7 w-7", lg: "h-9 w-9" }[size];
  return (
    <div className="flex items-center gap-2" role="radiogroup" aria-label={label || "Rating"}>
      {label && <span className="w-24 shrink-0 text-sm font-medium">{label}</span>}
      <div className="flex gap-0.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} star${n > 1 ? "s" : ""}`} onClick={() => onChange(n)} className="rounded p-0.5 transition-transform hover:scale-110">
            <Star className={cn(sz, n <= value ? "fill-mango text-mango" : "text-muted-foreground/40")} />
          </button>
        ))}
      </div>
    </div>
  );
}
