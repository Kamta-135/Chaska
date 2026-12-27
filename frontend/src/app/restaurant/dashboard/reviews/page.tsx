"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Flag, MessageSquareReply, Star } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { Chip, Segmented } from "@/components/common/segmented";
import { PageHeader } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { RatingPill } from "@/components/common/marks";
import { EmptyState, ErrorState } from "@/components/common/states";
import { useRestaurant } from "@/components/restaurant/context";
import { api, errMsg } from "@/lib/api";
import { cn, formatDate, mediaUrl } from "@/lib/utils";

interface Review {
  id: string; author: string; rating: number; food: number | null; packaging: number | null; restaurant: number | null; delivery: number | null; comment: string; images: string[];
  response: string | null; responded_at: string | null; created_at: string; status: string; order_number: string;
}
interface Resp { items: Review[]; total: number; page: number; page_size: number; summary: { average: number; count: number; distribution: Record<string, number> } }

function Stars({ n }: { n: number }) {
  return <span className="inline-flex" aria-label={`${n} out of 5 stars`}>{[1, 2, 3, 4, 5].map((i) => <Star key={i} className={cn("h-4 w-4", i <= n ? "fill-mango text-mango" : "text-muted-foreground/40")} />)}</span>;
}

function TextDialog({ title, description, initial, label, minLength, cta, open, onClose, onSubmit }: { title: string; description: string; initial?: string; label: string; minLength: number; cta: string; open: boolean; onClose: () => void; onSubmit: (t: string) => Promise<void> }) {
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { if (open) setText(initial ?? ""); }, [open, initial]);
  const bad = text.trim().length < minLength;
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent size="md">
        <form className="grid gap-4" onSubmit={async (e) => { e.preventDefault(); if (bad) return; setBusy(true); try { await onSubmit(text.trim()); onClose(); } catch { /* toast shown by caller */ } finally { setBusy(false); } }}>
          <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
          <div className="grid gap-1.5">
            <label htmlFor="txt-dialog" className="text-sm font-semibold">{label}</label>
            <Textarea id="txt-dialog" rows={5} maxLength={800} value={text} autoFocus onChange={(e) => setText(e.target.value)} />
            <p className="text-right text-xs text-muted-foreground">{text.length}/800</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" loading={busy} disabled={bad}>{cta}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function RestaurantReviewsPage() {
  const { can } = useRestaurant();
  const qc = useQueryClient();
  const [rating, setRating] = React.useState<number | 0>(0);
  const [unanswered, setUnanswered] = React.useState(false);
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [rating, unanswered]);
  const q = useQuery({ queryKey: ["rp-reviews", rating, unanswered, page], queryFn: () => api.get<Resp>("/restaurant-portal/reviews", { rating: rating || undefined, unanswered: unanswered || undefined, page, page_size: 10 }), placeholderData: (p) => p });
  const [reply, setReply] = React.useState<Review | null>(null);
  const [report, setReport] = React.useState<Review | null>(null);

  const respond = useMutation({
    mutationFn: (v: { id: string; response: string }) => api.post(`/restaurant-portal/reviews/${v.id}/respond`, { response: v.response }),
    onSuccess: () => { toast.success("Reply posted — the customer has been notified."); qc.invalidateQueries({ queryKey: ["rp-reviews"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const reportM = useMutation({
    mutationFn: (v: { id: string; reason: string }) => api.post<{ message: string }>(`/restaurant-portal/reviews/${v.id}/report`, { reason: v.reason }),
    onSuccess: (d) => toast.success(d.message),
    onError: (e) => toast.error(errMsg(e)),
  });

  if (q.isLoading) return <div className="skeleton h-96 rounded-2xl" />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const max = Math.max(1, ...Object.values(d.summary.distribution));
  return (
    <div>
      <PageHeader title="Reviews" description="Customers rate food, packaging and delivery separately. A polite, quick reply builds trust." />
      <div className="mb-5 grid gap-4 rounded-2xl border bg-card p-5 sm:grid-cols-[auto_1fr] sm:items-center">
        <div className="text-center sm:pr-6">
          <p className="font-display text-5xl font-semibold tabular-nums">{d.summary.average ? d.summary.average.toFixed(1) : "—"}</p>
          <Stars n={Math.round(d.summary.average)} />
          <p className="mt-1 text-xs text-muted-foreground">{d.summary.count} rating{d.summary.count === 1 ? "" : "s"}</p>
        </div>
        <div className="grid gap-1.5">
          {[5, 4, 3, 2, 1].map((s) => {
            const n = d.summary.distribution[String(s)] ?? 0;
            return (
              <button key={s} type="button" onClick={() => setRating(rating === s ? 0 : s)} aria-pressed={rating === s} className={cn("flex items-center gap-2 rounded-md px-1 py-0.5 text-xs transition hover:bg-accent", rating === s && "bg-primary-soft")}>
                <span className="flex w-8 items-center gap-0.5 font-semibold">{s}<Star className="h-3 w-3 fill-mango text-mango" /></span>
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-mango" style={{ width: `${(n / max) * 100}%` }} /></span>
                <span className="w-8 text-right tabular-nums text-muted-foreground">{n}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented label="Star filter" value={String(rating)} onChange={(v) => setRating(Number(v))} options={[{ value: "0", label: "All" }, ...[5, 4, 3, 2, 1].map((s) => ({ value: String(s), label: `${s}★` }))]} />
        <Chip active={unanswered} onClick={() => setUnanswered((v) => !v)}>Needs a reply</Chip>
      </div>

      {d.items.length === 0 ? (
        <EmptyState emoji="⭐" title={rating || unanswered ? "No reviews match" : "No reviews yet"} description={rating || unanswered ? "Try clearing the filters." : "Reviews appear after customers rate their delivered orders."} action={rating || unanswered ? { label: "Clear filters", onClick: () => { setRating(0); setUnanswered(false); } } : undefined} />
      ) : (
        <div className="grid gap-3">
          {d.items.map((r) => (
            <article key={r.id} className="rounded-2xl border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="flex items-center gap-2 font-semibold">{r.author} <RatingPill value={r.rating} /></p>
                  <p className="text-xs text-muted-foreground">{formatDate(r.created_at, true)} · order #{r.order_number}</p>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {([["Food", r.food], ["Packaging", r.packaging], ["Delivery", r.delivery]] as const).filter(([, v]) => v).map(([k, v]) => <span key={k}>{k} <b className="text-foreground">{v}/5</b></span>)}
                </div>
              </div>
              {r.comment ? <p className="mt-2 text-sm leading-relaxed">{r.comment}</p> : <p className="mt-2 text-sm italic text-muted-foreground">No written comment.</p>}
              {r.images.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{r.images.map((src, i) => <a key={i} href={mediaUrl(src) || undefined} target="_blank" rel="noreferrer noopener"><img src={mediaUrl(src) || undefined} alt={`Photo ${i + 1} from ${r.author}`} className="h-16 w-16 rounded-lg object-cover" /></a>)}</div>}
              {r.response && (
                <div className="mt-3 rounded-xl bg-primary-soft p-3 text-sm">
                  <p className="mb-0.5 text-xs font-bold text-primary">Your reply · {formatDate(r.responded_at)}</p>
                  {r.response}
                </div>
              )}
              {can.manage && (
                <div className="mt-3 flex flex-wrap gap-2 border-t pt-3">
                  <Button size="sm" variant={r.response ? "outline" : "default"} onClick={() => setReply(r)}><MessageSquareReply /> {r.response ? "Edit reply" : "Reply"}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setReport(r)}><Flag /> Report review</Button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
      <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />

      <TextDialog open={!!reply} onClose={() => setReply(null)} title={`Reply to ${reply?.author ?? ""}`} description="Be warm and specific. Your reply is public and the customer gets a notification." label="Your reply" minLength={2} cta="Post reply" initial={reply?.response ?? ""} onSubmit={async (t) => { await respond.mutateAsync({ id: reply!.id, response: t }); }} />
      <TextDialog open={!!report} onClose={() => setReport(null)} title="Report this review" description="Tell our moderators why it breaks the rules (abuse, spam, unrelated to the order…). The review stays visible until they decide." label="What’s wrong with it?" minLength={5} cta="Send report" onSubmit={async (t) => { await reportM.mutateAsync({ id: report!.id, reason: t }); }} />
    </div>
  );
}
