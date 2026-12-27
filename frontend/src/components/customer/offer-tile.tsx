"use client";
import * as React from "react";
import Link from "next/link";
import { BadgePercent, Check, Copy, Clock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { CouponCard, OfferCard } from "@/lib/types";
import { cn, formatDate, inr } from "@/lib/utils";

const KIND_HUE: Record<string, number> = { flat: 268, percent: 28, combo: 152, bogo: 340, free_delivery: 205, time_based: 45 };

export function OfferTile({ offer, className }: { offer: OfferCard; className?: string }) {
  const hue = KIND_HUE[offer.kind] ?? 268;
  const to = offer.restaurant ? `/restaurant/${offer.restaurant.slug}` : "/restaurants?offers=1";
  return (
    <Link href={to} style={{ ["--h" as any]: hue }} className={cn("group relative flex h-full flex-col justify-between gap-3 overflow-hidden rounded-2xl border p-4 text-foreground transition hover:-translate-y-0.5 hover:shadow-lift", "bg-[linear-gradient(135deg,hsl(var(--h)_90%_94%),hsl(calc(var(--h)+30)_90%_88%))] dark:bg-[linear-gradient(135deg,hsl(var(--h)_35%_20%),hsl(calc(var(--h)+30)_35%_14%))]", className)}>
      <BadgePercent className="absolute -right-3 -top-3 h-20 w-20 rotate-12 text-[hsl(var(--h)_70%_50%/0.14)]" aria-hidden />
      <div>
        <p className="font-display text-2xl font-semibold leading-tight">{offer.headline}</p>
        <p className="mt-1 text-sm font-semibold">{offer.title}</p>
        {offer.restaurant && <p className="text-xs text-muted-foreground">at {offer.restaurant.name}</p>}
        {!offer.restaurant && <p className="text-xs text-muted-foreground">On selected restaurants</p>}
      </div>
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" /> {offer.expires_at ? `Ends ${formatDate(offer.expires_at)}` : "No expiry"}</span>
        <span className="font-bold text-foreground group-hover:underline">Order now →</span>
      </div>
    </Link>
  );
}

export function CouponTile({ c, onApply, applying }: { c: CouponCard; onApply?: (code: string) => void; applying?: boolean }) {
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(c.code);
      setCopied(true);
      toast.success(`Code ${c.code} copied`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.info(`Your code is ${c.code}`);
    }
  };
  const value = c.kind === "percent" ? `${c.value}% off${c.max_discount ? ` up to ${inr(c.max_discount)}` : ""}` : c.kind === "free_delivery" ? "Free delivery" : `${inr(c.value)} off`;
  return (
    <div className="ticket-edge relative flex flex-col gap-3 rounded-2xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-display text-xl font-semibold">{value}</p>
          <p className="text-sm font-medium">{c.title}</p>
          <p className="text-xs text-muted-foreground">{c.description}</p>
        </div>
        <span className="rounded-lg border-2 border-dashed border-primary/50 bg-primary-soft px-2.5 py-1 font-mono text-sm font-bold tracking-wider text-primary">{c.code}</span>
      </div>
      <ul className="grid gap-0.5 text-xs text-muted-foreground">
        {c.min_order > 0 && <li>• Min order {inr(c.min_order)}</li>}
        {c.restaurant && <li>• Valid at {c.restaurant.name}</li>}
        {c.expires_at && <li>• Valid till {formatDate(c.expires_at)}</li>}
        {c.terms.slice(0, 2).map((t) => (
          <li key={t}>• {t}</li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={copy}>
          {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy code"}
        </Button>
        {onApply && (
          <Button size="sm" loading={applying} onClick={() => onApply(c.code)}>
            Apply to cart
          </Button>
        )}
      </div>
    </div>
  );
}
