import * as React from "react";
import { Check } from "lucide-react";
import type { TimelineStep } from "@/lib/types";
import { cn, formatTime } from "@/lib/utils";

export function Timeline({ steps, className }: { steps: TimelineStep[]; className?: string }) {
  return (
    <ol className={cn("relative grid gap-0", className)} aria-label="Order progress">
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        return (
          <li key={s.key} className="relative flex gap-3 pb-5 last:pb-0" aria-current={s.current ? "step" : undefined}>
            {!last && <span aria-hidden className={cn("absolute left-[13px] top-7 h-[calc(100%-1.25rem)] w-0.5", s.done && !s.current ? "bg-success" : "bg-border")} />}
            <span
              className={cn(
                "relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold",
                s.done && !s.current && "border-success bg-success text-success-foreground",
                s.current && "border-primary bg-primary text-primary-foreground",
                !s.done && !s.current && "border-border bg-card text-muted-foreground",
              )}
            >
              {s.done && !s.current ? <Check className="h-3.5 w-3.5" /> : s.current ? <span className="h-2 w-2 rounded-full bg-current" /> : i + 1}
              {s.current && <span aria-hidden className="absolute inset-0 -z-10 animate-pulse-ring rounded-full bg-primary/40" />}
            </span>
            <div className="min-w-0 pt-0.5">
              <p className={cn("text-sm font-semibold leading-tight", !s.done && !s.current && "text-muted-foreground")}>{s.label}</p>
              <p className="text-xs text-muted-foreground">{s.at ? formatTime(s.at) : s.current ? "In progress" : "Pending"}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
