"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, EyeOff, Flag, MessageSquareReply } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/common/confirm";
import { RatingPill } from "@/components/common/marks";
import { PageHeader } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { Chip, Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { api, errMsg } from "@/lib/api";
import { useUrlParams } from "@/lib/hooks";
import type { Paged } from "@/lib/types";
import { cn, formatDate, humanize, mediaUrl, timeAgo } from "@/lib/utils";

interface Review {
  id: string; author: string; rating: number; food: number | null; packaging: number | null; restaurant: number | null; delivery: number | null; comment: string; images: string[];
  response: string | null; responded_at: string | null; created_at: string; status: string; restaurant_name: string | null; moderation_note: string | null; customer_email: string;
}
type Resp = Paged<Review> & { status_counts: Record<string, number> };
const STATUSES = ["all", "flagged", "published", "hidden"];

function Sub({ label, v }: { label: string; v: number | null }) {
  return v ? <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground">{label} {v}★</span> : null;
}

function Inner() {
  const { get, patch } = useUrlParams();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const status = STATUSES.includes(get("status")) ? get("status") : "all";
  const rating = ["1", "2", "3", "4", "5"].includes(get("rating")) ? get("rating") : "";
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [status, rating]);
  const list = useQuery({ queryKey: ["admin", "reviews", status, rating, page], queryFn: () => api.get<Resp>("/admin/reviews", { status, rating: rating || undefined, page, page_size: 15 }), placeholderData: (p) => p, refetchInterval: 45_000 });
  const mod = useMutation({
    mutationFn: (v: { id: string; status: "published" | "flagged" | "hidden"; note?: string }) => api.post(`/admin/reviews/${v.id}/moderate`, { status: v.status, note: v.note }),
    onSuccess: (_d, v) => { toast.success(v.status === "hidden" ? "Review hidden. The restaurant rating was recalculated." : v.status === "flagged" ? "Review flagged for a second look." : "Review is public again."); qc.invalidateQueries({ queryKey: ["admin"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const d = list.data;
  const total = d ? Object.values(d.status_counts).reduce((a, b) => a + b, 0) : undefined;

  const hide = async (r: Review) => {
    const c = await confirm({ title: "Hide this review?", description: `It disappears from ${r.restaurant_name ?? "the restaurant"}’s page and no longer counts towards its rating. Only hide reviews that break the rules (abuse, spam, personal details, unrelated to the order).`, confirmLabel: "Hide review", destructive: true, reason: { label: "Moderation note", required: true, minLength: 3, placeholder: "e.g. Contains a phone number." } });
    if (c.ok) mod.mutate({ id: r.id, status: "hidden", note: c.reason });
  };
  const busy = (id: string) => mod.isPending && mod.variables?.id === id;

  return (
    <div>
      <PageHeader title="Review moderation" description="Restaurants can report reviews and members can flag them. Keep honest criticism visible — hide only what breaks the rules." />
      <Segmented className="mb-3" label="Review status" size="sm" value={status} onChange={(v) => patch({ status: v === "all" ? "" : v })} options={STATUSES.map((s) => ({ value: s, label: s === "all" ? "All" : humanize(s), count: s === "all" ? total : d?.status_counts[s] }))} />
      <div className="no-scrollbar mb-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Rating">
        <Chip active={!rating} onClick={() => patch({ rating: "" })}>Any rating</Chip>
        {[1, 2, 3, 4, 5].map((n) => <Chip key={n} active={rating === String(n)} onClick={() => patch({ rating: n })}>{n}★</Chip>)}
      </div>
      {list.isLoading ? <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-36 rounded-2xl" />)}</div> : list.isError || !d ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : d.items.length === 0 ? (
        <EmptyState emoji="✅" title={status === "flagged" ? "Nothing flagged" : "No reviews here"} description={status === "flagged" ? "Flagged reviews will wait for you here." : "Try another filter."} />
      ) : (
        <>
          <ul className={cn("grid gap-3 transition-opacity", list.isFetching && "opacity-80")}>
            {d.items.map((r) => (
              <li key={r.id} className={cn("rounded-2xl border bg-card p-4", r.status === "flagged" && "border-warning/50", r.status === "hidden" && "opacity-75")}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">{r.restaurant_name ?? "Restaurant"} <RatingPill value={r.rating} /> <StatusBadge status={r.status} /></p>
                    <p className="text-xs text-muted-foreground">{r.author} · {r.customer_email} · <span title={formatDate(r.created_at, true)}>{timeAgo(r.created_at)}</span></p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {r.status !== "published" && <Button size="sm" variant="outline" onClick={() => mod.mutate({ id: r.id, status: "published" })} loading={busy(r.id) && mod.variables?.status === "published"} disabled={mod.isPending}><CheckCircle2 /> {r.status === "flagged" ? "Keep public" : "Restore"}</Button>}
                    {r.status === "published" && <Button size="sm" variant="outline" onClick={() => mod.mutate({ id: r.id, status: "flagged" })} disabled={mod.isPending}><Flag /> Flag</Button>}
                    {r.status !== "hidden" && <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => hide(r)} disabled={mod.isPending}><EyeOff /> Hide</Button>}
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5"><Sub label="Food" v={r.food} /><Sub label="Packaging" v={r.packaging} /><Sub label="Restaurant" v={r.restaurant} /><Sub label="Delivery" v={r.delivery} /></div>
                {r.comment ? <p className="mt-2 whitespace-pre-wrap break-words text-sm">{r.comment}</p> : <p className="mt-2 text-sm italic text-muted-foreground">No written comment.</p>}
                {r.images.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{r.images.map((src, i) => <a key={i} href={mediaUrl(src) || undefined} target="_blank" rel="noreferrer noopener"><img src={mediaUrl(src) || undefined} alt={`Photo ${i + 1} from ${r.author}`} className="h-16 w-16 rounded-lg object-cover" /></a>)}</div>}
                {r.response && <p className="mt-3 flex items-start gap-2 rounded-xl bg-muted/60 p-3 text-sm"><MessageSquareReply className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><span><b>Restaurant replied:</b> {r.response}</span></p>}
                {r.moderation_note && <p className="mt-2 text-xs text-muted-foreground"><b>Moderation note:</b> {r.moderation_note}</p>}
              </li>
            ))}
          </ul>
          <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

export default function AdminReviewsPage() {
  return (
    <React.Suspense fallback={<div className="skeleton h-96 rounded-2xl" />}>
      <Inner />
    </React.Suspense>
  );
}
