import * as React from "react";
import { MessageSquareReply, Star } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import type { Review } from "@/lib/types";
import { cn, mediaUrl, timeAgo } from "@/lib/utils";

export interface ReviewsSummary {
  count: number;
  average: number;
  aspects: { food?: number; packaging?: number; restaurant?: number; delivery?: number };
  distribution: Record<string, number>;
}

export function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("inline-flex", className)} role="img" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={cn("h-3.5 w-3.5", n <= Math.round(value) ? "fill-mango text-mango" : "text-muted-foreground/30")} />
      ))}
    </span>
  );
}

export function ReviewSummary({ summary }: { summary: ReviewsSummary }) {
  const total = Math.max(summary.count, 1);
  return (
    <div className="grid gap-5 rounded-2xl border bg-card p-4 sm:grid-cols-[auto_1fr_1fr] sm:p-5">
      <div className="text-center sm:pr-4">
        <p className="font-display text-5xl font-semibold tabular-nums">{summary.count ? summary.average.toFixed(1) : "—"}</p>
        <Stars value={summary.average} className="mt-1 justify-center" />
        <p className="mt-1 text-xs text-muted-foreground">{summary.count} review{summary.count === 1 ? "" : "s"}</p>
      </div>
      <ul className="grid content-center gap-1.5" aria-label="Rating distribution">
        {[5, 4, 3, 2, 1].map((n) => (
          <li key={n} className="flex items-center gap-2 text-xs">
            <span className="w-3 font-semibold tabular-nums">{n}</span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-mango" style={{ width: `${((summary.distribution?.[String(n)] ?? 0) / total) * 100}%` }} />
            </div>
            <span className="w-6 text-right text-muted-foreground tabular-nums">{summary.distribution?.[String(n)] ?? 0}</span>
          </li>
        ))}
      </ul>
      <dl className="grid content-center gap-1.5 text-sm">
        {(["food", "packaging", "restaurant", "delivery"] as const).map((k) =>
          summary.aspects?.[k] ? (
            <div key={k} className="flex items-center justify-between gap-3">
              <dt className="capitalize text-muted-foreground">{k === "restaurant" ? "Service" : k}</dt>
              <dd className="font-bold tabular-nums">{Number(summary.aspects[k]).toFixed(1)} <span className="text-mango">★</span></dd>
            </div>
          ) : null,
        )}
      </dl>
    </div>
  );
}

export function ReviewItem({ r, actions, showStatus }: { r: Review; actions?: React.ReactNode; showStatus?: boolean }) {
  return (
    <article className="rounded-2xl border bg-card p-4">
      <header className="flex items-start gap-3">
        <Avatar name={r.author} className="h-9 w-9" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-bold">{r.author}</p>
            <Stars value={r.rating} />
            {showStatus && r.status !== "published" && <Badge variant={r.status === "flagged" ? "warning" : "secondary"}>{r.status}</Badge>}
          </div>
          <p className="text-xs text-muted-foreground">{timeAgo(r.created_at)}</p>
        </div>
        {actions}
      </header>
      {r.comment && <p className="mt-2.5 text-sm leading-relaxed">{r.comment}</p>}
      {r.images?.length > 0 && (
        <div className="mt-2.5 flex gap-2">
          {r.images.map((src) => (
            <img key={src} src={mediaUrl(src) || ""} alt="Photo shared with the review" className="h-16 w-16 rounded-lg border object-cover" loading="lazy" />
          ))}
        </div>
      )}
      <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span>Food {r.food}★</span>
        <span>Packaging {r.packaging}★</span>
        <span>Service {r.restaurant}★</span>
        {r.delivery ? <span>Delivery {r.delivery}★</span> : null}
      </div>
      {r.response && (
        <div className="mt-3 rounded-xl bg-primary-soft p-3 text-sm">
          <p className="mb-0.5 flex items-center gap-1.5 text-xs font-bold text-primary">
            <MessageSquareReply className="h-3.5 w-3.5" /> Response from the restaurant
          </p>
          <p>{r.response}</p>
        </div>
      )}
    </article>
  );
}
