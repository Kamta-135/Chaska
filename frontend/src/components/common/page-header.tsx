import * as React from "react";
import { cn } from "@/lib/utils";

export function PageHeader({ title, description, actions, className, eyebrow }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; className?: string; eyebrow?: React.ReactNode }) {
  return (
    <div className={cn("mb-5 flex flex-wrap items-end justify-between gap-3", className)}>
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-xs font-bold uppercase tracking-widest text-primary">{eyebrow}</div>}
        <h1 className="font-display text-2xl font-semibold sm:text-3xl">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SectionTitle({ title, description, action, className }: { title: React.ReactNode; description?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("mb-3 flex items-end justify-between gap-3", className)}>
      <div>
        <h2 className="font-display text-xl font-semibold sm:text-2xl">{title}</h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function StatCard({ label, value, hint, icon, tone = "default", className }: { label: string; value: React.ReactNode; hint?: React.ReactNode; icon?: React.ReactNode; tone?: "default" | "primary" | "success" | "warning" | "danger"; className?: string }) {
  const tones = { default: "bg-primary-soft text-primary", primary: "bg-primary text-primary-foreground", success: "bg-success-soft text-success", warning: "bg-mango-soft text-warning", danger: "bg-destructive/10 text-destructive" };
  return (
    <div className={cn("flex items-start justify-between gap-3 rounded-xl border bg-card p-4 shadow-soft", className)}>
      <div className="min-w-0">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
        <div className="mt-1 truncate font-display text-xl font-semibold tabular-nums sm:text-2xl">{value}</div>
        {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
      </div>
      {icon && <div aria-hidden className={cn("hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl sm:flex [&_svg]:h-5 [&_svg]:w-5", tones[tone])}>{icon}</div>}
    </div>
  );
}

export function Field({ label, error, hint, children, className, htmlFor, required }: { label?: React.ReactNode; error?: string | null; hint?: React.ReactNode; children: React.ReactNode; className?: string; htmlFor?: string; required?: boolean }) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      {label && (
        <label htmlFor={htmlFor} className="text-sm font-semibold">
          {label} {required && <span className="text-destructive">*</span>}
        </label>
      )}
      {children}
      {error ? <p role="alert" className="text-xs font-medium text-destructive">{error}</p> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
