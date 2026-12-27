"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Minus, Plus, Target, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip, Segmented } from "@/components/common/segmented";
import { inr } from "@/lib/utils";

const PRESETS = [150, 250, 400, 600, 1000];

/** "Smart Budget Mode" entry point – results always show the TOTAL payable, never just the food price. */
export function BudgetWidget({ className }: { className?: string }) {
  const router = useRouter();
  const [budget, setBudget] = React.useState(300);
  const [people, setPeople] = React.useState(1);
  const [diet, setDiet] = React.useState<"any" | "veg" | "non_veg">("any");
  const go = (e?: React.FormEvent) => {
    e?.preventDefault();
    const p = new URLSearchParams({ budget: String(budget), people: String(people) });
    if (diet !== "any") p.set("diet", diet);
    router.push(`/search?${p}`);
  };
  return (
    <form onSubmit={go} className={`rounded-2xl border bg-card p-4 shadow-soft sm:p-5 ${className || ""}`} aria-label="Smart budget meal finder">
      <div className="flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-mango-soft text-warning">
          <Wallet className="h-5 w-5" />
        </span>
        <div>
          <h2 className="font-display text-lg font-semibold leading-tight">Smart Budget Mode</h2>
          <p className="text-xs text-muted-foreground">Meals whose total payable — food + delivery + taxes − offers — fits your budget.</p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Budget presets">
        {PRESETS.map((p) => (
          <Chip key={p} active={budget === p} onClick={() => setBudget(p)}>
            {inr(p)}
          </Chip>
        ))}
        <label className="ml-auto flex items-center gap-1.5 text-sm font-semibold">
          <span className="text-muted-foreground">₹</span>
          <input type="number" inputMode="numeric" min={50} max={20000} step={10} value={budget} onChange={(e) => setBudget(Math.max(0, Number(e.target.value) || 0))} aria-label="Custom budget in rupees" className="h-9 w-24 rounded-lg border border-input bg-background px-2 text-right tabular-nums outline-none focus:border-primary" />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center gap-1 rounded-lg border bg-background" role="group" aria-label="Number of people">
          <button type="button" className="p-2 disabled:opacity-40" disabled={people <= 1} onClick={() => setPeople((n) => n - 1)} aria-label="Fewer people">
            <Minus className="h-4 w-4" />
          </button>
          <span className="min-w-16 text-center text-sm font-semibold">{people} {people === 1 ? "person" : "people"}</span>
          <button type="button" className="p-2 disabled:opacity-40" disabled={people >= 12} onClick={() => setPeople((n) => n + 1)} aria-label="More people">
            <Plus className="h-4 w-4" />
          </button>
        </div>
        <Segmented size="sm" label="Diet" value={diet} onChange={setDiet} options={[{ value: "any", label: "Any" }, { value: "veg", label: "🟢 Veg" }, { value: "non_veg", label: "🔴 Non-veg" }]} />
        <Button type="submit" className="ml-auto" disabled={budget < 50}>
          <Target /> Find meals
        </Button>
      </div>
      {budget < 50 && <p role="alert" className="mt-2 text-xs font-medium text-destructive">Budgets start at ₹50.</p>}
    </form>
  );
}
