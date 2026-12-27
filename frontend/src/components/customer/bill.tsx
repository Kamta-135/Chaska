import * as React from "react";
import { Info, Sparkles } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Quote } from "@/lib/types";
import { cn, inr } from "@/lib/utils";

function Row({ label, value, tone, hint, strike }: { label: React.ReactNode; value: React.ReactNode; tone?: "good"; hint?: string; strike?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 text-sm">
      <dt className="flex items-center gap-1 text-muted-foreground">
        {label}
        {hint && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" aria-label={`About ${typeof label === "string" ? label : "this charge"}`} className="rounded-full text-muted-foreground/70 hover:text-foreground">
                <Info className="h-3.5 w-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-56">{hint}</TooltipContent>
          </Tooltip>
        )}
      </dt>
      <dd className={cn("font-medium tabular-nums", tone === "good" && "text-success")}>
        {strike && <span className="mr-1.5 text-xs text-muted-foreground line-through">{strike}</span>}
        {value}
      </dd>
    </div>
  );
}

/** Itemised bill. Every rupee is explained; TOTAL PAYABLE is the last line. */
export function BillSummary({ q, className, title = "Bill details" }: { q: Quote; className?: string; title?: string }) {
  return (
    <section aria-label={title} className={cn("rounded-2xl border bg-card p-4 sm:p-5", className)}>
      <h2 className="mb-3 font-bold">{title}</h2>
      <dl className="grid gap-2">
        <Row label={`Item total (${q.item_count})`} value={inr(q.subtotal)} />
        {q.offer_discount > 0 && <Row label={`Offer · ${q.offer?.title ?? ""}`} value={`− ${inr(q.offer_discount)}`} tone="good" />}
        {q.coupon_discount > 0 && <Row label={`Coupon · ${q.coupon?.code}`} value={`− ${inr(q.coupon_discount)}`} tone="good" />}
        {q.foodcoins.discount > 0 && <Row label={`FoodCoins (${q.foodcoins.used})`} value={`− ${inr(q.foodcoins.discount)}`} tone="good" />}
        <Row label={`Delivery · ${q.distance_km.toFixed(1)} km`} hint="Based on road distance from the restaurant to your address." value={q.delivery_fee === 0 ? "FREE" : inr(q.delivery_fee)} tone={q.delivery_fee === 0 ? "good" : undefined} strike={q.delivery_fee === 0 && q.delivery_fee_original > 0 ? inr(q.delivery_fee_original) : undefined} />
        {q.packaging_fee > 0 && <Row label="Packaging" hint="Charged by the restaurant for containers and bags." value={inr(q.packaging_fee)} />}
        {q.platform_fee > 0 && <Row label="Platform fee" hint="Helps run Chaska: support, safety and payments." value={inr(q.platform_fee)} />}
        <Row label="Taxes & charges" hint={`Food GST ${inr(q.tax_breakdown.food_gst, { always2: true })} · GST on service fees ${inr(q.tax_breakdown.service_gst, { always2: true })}`} value={inr(q.taxes, { always2: true })} />
        {q.tip > 0 && <Row label="Rider tip" hint="100% goes to your delivery partner." value={inr(q.tip)} />}
      </dl>
      <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-dashed pt-3">
        <span className="font-bold">Total payable</span>
        <span className="font-display text-2xl font-semibold tabular-nums" data-testid="total-payable">{inr(q.total, { always2: q.total % 1 !== 0 })}</span>
      </div>
      {q.savings > 0 && (
        <p className="mt-2 flex items-center gap-1.5 rounded-lg bg-success-soft px-3 py-2 text-sm font-semibold text-success">
          <Sparkles className="h-4 w-4" /> You're saving {inr(q.savings)} on this order
        </p>
      )}
    </section>
  );
}
