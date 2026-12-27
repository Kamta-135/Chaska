"use client";
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Check, ExternalLink, Eye, EyeOff, FileText, Percent, RotateCcw, Star, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useConfirm } from "@/components/common/confirm";
import { Field, PageHeader } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { DataTable, KV, Panel, SearchInput, useSearch } from "@/components/admin/kit";
import { api, errMsg, openPrivateFile } from "@/lib/api";
import { useUrlParams } from "@/lib/hooks";
import type { Paged } from "@/lib/types";
import { formatDate, humanize, inr, timeAgo } from "@/lib/utils";

interface Row {
  id: string; slug: string; name: string; emoji: string; area: string; city: string; owner_name: string; email: string; phone: string; status: string; status_note: string | null;
  commission_pct: number; orders_delivered: number; gmv: number; rating: number; rating_count: number; document_count: number; created_at: string; is_paused: boolean; cuisines: string[];
}
interface Doc { id: string; doc_type: string; original_name: string; status: string; uploaded_at: string }
interface Detail extends Row {
  description: string; address_line: string; pincode: string; state: string; opens_at: string; closes_at: string; prep_time_min: number; min_order: number; delivery_radius_km: number; is_veg_only: boolean; auto_accept: boolean; pause_reason: string | null;
  fssai_no: string | null; gst_no: string | null; pan_no: string | null; bank_account_no: string | null; bank_account_masked: string | null; bank_ifsc: string | null; bank_holder: string | null;
  documents: Doc[]; menu_items: number; owner: { id: string; email: string; name: string } | null;
}
type Resp = Paged<Row> & { status_counts: Record<string, number> };
const DOC_LABEL: Record<string, string> = { fssai: "FSSAI licence", gst: "GST certificate", pan: "PAN card", bank: "Bank proof / cancelled cheque", menu: "Menu card", other: "Other" };

const mask = (v?: string | null) => (v ? v.slice(0, 2) + "•".repeat(Math.max(2, v.length - 4)) + v.slice(-2) : "—");

function Sensitive({ label, value }: { label: string; value?: string | null }) {
  const [show, setShow] = React.useState(false);
  return (
    <KV label={label}>
      <span className="inline-flex items-center gap-2 font-mono">
        {value ? (show ? value : mask(value)) : "—"}
        {value && <button type="button" onClick={() => setShow((s) => !s)} className="rounded p-0.5 text-muted-foreground hover:text-foreground" aria-label={show ? `Hide ${label}` : `Show ${label}`}>{show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}</button>}
      </span>
    </KV>
  );
}

function CommissionForm({ r }: { r: Detail }) {
  const qc = useQueryClient();
  const [v, setV] = React.useState(String(r.commission_pct));
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => setV(String(r.commission_pct)), [r.commission_pct]);
  const m = useMutation({
    mutationFn: () => api.put(`/admin/restaurants/${r.id}/commission`, { commission_pct: Number(v) }),
    onSuccess: () => { toast.success("Commission updated. It applies to new orders."); qc.invalidateQueries({ queryKey: ["admin"] }); },
    onError: (e) => setErr(errMsg(e)),
  });
  return (
    <form className="flex items-end gap-2" noValidate onSubmit={(e) => { e.preventDefault(); const n = Number(v); if (v.trim() === "" || isNaN(n) || n < 0 || n > 50) return setErr("Enter a percentage between 0 and 50."); setErr(null); m.mutate(); }}>
      <Field label="Commission (%)" htmlFor="rc-pct" error={err} className="flex-1"><Input id="rc-pct" type="number" inputMode="decimal" min={0} max={50} step="0.5" value={v} onChange={(e) => { setV(e.target.value); setErr(null); }} /></Field>
      <Button type="submit" variant="outline" loading={m.isPending} disabled={Number(v) === r.commission_pct}><Percent /> Save</Button>
    </form>
  );
}

function RestaurantDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["admin", "restaurants", "detail", id], queryFn: () => api.get<{ restaurant: Detail }>(`/admin/restaurants/${id}`), enabled: !!id });
  const [busy, setBusy] = React.useState<string | null>(null);
  const done = () => qc.invalidateQueries({ queryKey: ["admin"] });
  const setStatus = useMutation({
    mutationFn: (v: { status: string; note?: string }) => api.post(`/admin/restaurants/${id}/status`, v),
    onSuccess: (_d, v) => { toast.success(`Restaurant ${v.status === "pending" ? "moved back to review" : v.status}. The owner has been notified.`); done(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const review = useMutation({
    mutationFn: (v: { doc: string; status: string }) => api.post(`/admin/documents/${v.doc}/review`, { status: v.status }),
    onSuccess: () => { toast.success("Document updated."); done(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  if (!id) return null;
  const r = q.data?.restaurant;
  const docsOk = !!r && r.documents.length > 0 && r.documents.every((d) => d.status === "verified");

  const act = async (status: "approved" | "rejected" | "suspended" | "pending") => {
    if (!r) return;
    if (status === "approved") {
      const c = await confirm({ title: `Approve ${r.name}?`, description: docsOk ? "It will go live immediately and customers can start ordering." : <>Not every document is verified yet ({r.documents.filter((d) => d.status === "verified").length}/{r.documents.length} verified). Approve anyway?</>, confirmLabel: "Approve", reason: { label: "Note to the owner (optional)" } });
      if (c.ok) setStatus.mutate({ status, note: c.reason || undefined });
    } else if (status === "pending") {
      const c = await confirm({ title: "Move back to review?", description: "The restaurant will stop receiving orders until it is approved again.", confirmLabel: "Move to review", reason: { label: "What should they fix? (optional)" } });
      if (c.ok) setStatus.mutate({ status, note: c.reason || undefined });
    } else {
      const c = await confirm({ title: `${status === "rejected" ? "Reject" : "Suspend"} ${r.name}?`, description: status === "rejected" ? "The owner sees your note and can fix and resubmit." : "It disappears from the customer app immediately. Orders already in progress are not cancelled.", confirmLabel: status === "rejected" ? "Reject" : "Suspend", destructive: true, reason: { label: "Reason (shown to the owner)", required: true, minLength: 5, placeholder: "e.g. FSSAI licence has expired." } });
      if (c.ok) setStatus.mutate({ status, note: c.reason });
    }
  };

  const view = async (d: Doc) => {
    setBusy(d.id);
    try { await openPrivateFile(`/admin/documents/${d.id}/file`); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent side="right" className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">{r ? `${r.emoji} ${r.name}` : "Restaurant"} {r && <StatusBadge status={r.status} />}</DialogTitle>
          <DialogDescription>{r ? `${r.area}, ${r.city} · joined ${formatDate(r.created_at)}` : "Loading…"}</DialogDescription>
        </DialogHeader>
        {q.isLoading && <div className="skeleton h-64 rounded-xl" />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {r && (
          <>
            <div className="flex flex-wrap gap-2">
              {r.status !== "approved" && <Button size="sm" onClick={() => act("approved")} loading={setStatus.isPending && setStatus.variables?.status === "approved"}><Check /> Approve</Button>}
              {r.status === "pending" && <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => act("rejected")}><X /> Reject</Button>}
              {r.status === "approved" && <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => act("suspended")}><Ban /> Suspend</Button>}
              {(r.status === "rejected" || r.status === "suspended") && <Button size="sm" variant="outline" onClick={() => act("pending")}><RotateCcw /> Move to review</Button>}
              <Button size="sm" variant="ghost" asChild><Link href={`/admin/orders?restaurant_id=${r.id}`}>Orders <ExternalLink /></Link></Button>
              <Button size="sm" variant="ghost" asChild><Link href={`/restaurant/${r.slug}`} target="_blank" rel="noopener">Public page <ExternalLink /></Link></Button>
            </div>
            <DialogBody className="space-y-4">
              {r.status_note && <p className="rounded-xl bg-muted/60 p-3 text-sm"><b>Last note:</b> {r.status_note}</p>}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl border p-2.5"><p className="font-display text-xl font-semibold tabular-nums">{r.orders_delivered}</p><p className="text-[11px] font-semibold uppercase text-muted-foreground">Delivered</p></div>
                <div className="rounded-xl border p-2.5"><p className="font-display text-xl font-semibold tabular-nums">{inr(Math.round(r.gmv))}</p><p className="text-[11px] font-semibold uppercase text-muted-foreground">GMV</p></div>
                <div className="rounded-xl border p-2.5"><p className="flex items-center justify-center gap-1 font-display text-xl font-semibold tabular-nums"><Star className="h-4 w-4 fill-mango text-mango" />{r.rating ? r.rating.toFixed(1) : "—"}</p><p className="text-[11px] font-semibold uppercase text-muted-foreground">{r.rating_count} reviews</p></div>
              </div>

              <Panel title="Commission"><CommissionForm r={r} /><p className="mt-2 text-xs text-muted-foreground">Platform default is set in Settings → Commission. A restaurant-specific rate overrides it for new orders.</p></Panel>

              <Panel title="Documents" action={<Badge variant={docsOk ? "success" : "warning"}>{r.documents.filter((d) => d.status === "verified").length}/{r.documents.length} verified</Badge>}>
                {r.documents.length === 0 ? <p className="text-sm text-muted-foreground">No documents uploaded yet.</p> : (
                  <ul className="divide-y">
                    {r.documents.map((d) => (
                      <li key={d.id} className="grid gap-2 py-2.5 first:pt-0 last:pb-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className="flex min-w-0 items-center gap-2 text-sm font-semibold"><FileText className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="truncate">{DOC_LABEL[d.doc_type] ?? humanize(d.doc_type)}</span></p>
                          <StatusBadge status={d.status} />
                        </div>
                        <p className="truncate text-xs text-muted-foreground">{d.original_name} · uploaded {timeAgo(d.uploaded_at)}</p>
                        <div className="flex flex-wrap gap-1.5">
                          <Button size="sm" variant="outline" loading={busy === d.id} onClick={() => view(d)}><Eye /> View</Button>
                          {d.status !== "verified" && <Button size="sm" variant="outline" onClick={() => review.mutate({ doc: d.id, status: "verified" })} disabled={review.isPending}><Check /> Verify</Button>}
                          {d.status !== "rejected" && <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => review.mutate({ doc: d.id, status: "rejected" })} disabled={review.isPending}><X /> Reject</Button>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-3 text-xs text-muted-foreground">Documents are private. Each view is recorded in the audit log.</p>
              </Panel>

              <Panel title="Compliance &amp; payout details">
                <dl className="grid gap-3 sm:grid-cols-2">
                  <Sensitive label="FSSAI no." value={r.fssai_no} />
                  <Sensitive label="GSTIN" value={r.gst_no} />
                  <Sensitive label="PAN" value={r.pan_no} />
                  <KV label="Bank IFSC"><span className="font-mono">{r.bank_ifsc ?? "—"}</span></KV>
                  <Sensitive label="Bank account no." value={r.bank_account_no} />
                  <KV label="Account holder">{r.bank_holder ?? "—"}</KV>
                </dl>
              </Panel>

              <Panel title="Details">
                <dl className="grid gap-3 sm:grid-cols-2">
                  <KV label="Owner">{r.owner ? <>{r.owner.name}<span className="block text-xs font-normal text-muted-foreground">{r.owner.email}</span></> : r.owner_name}</KV>
                  <KV label="Phone">{r.phone}</KV>
                  <KV label="Address">{[r.address_line, r.area, r.city, r.pincode].filter(Boolean).join(", ")}</KV>
                  <KV label="Hours">{r.opens_at} – {r.closes_at}</KV>
                  <KV label="Cuisines">{r.cuisines.join(", ") || "—"}</KV>
                  <KV label="Menu items">{r.menu_items}</KV>
                  <KV label="Min order / prep time">{inr(r.min_order)} · {r.prep_time_min} min</KV>
                  <KV label="Delivery radius">{r.delivery_radius_km} km</KV>
                  <KV label="Availability">{r.is_paused ? `Paused${r.pause_reason ? ` — ${r.pause_reason}` : ""}` : "Accepting orders"}{r.auto_accept ? " · auto-accept" : ""}</KV>
                </dl>
                {r.description && <p className="mt-3 text-sm text-muted-foreground">{r.description}</p>}
              </Panel>
            </DialogBody>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

const STATUS_OPTS = ["all", "pending", "approved", "rejected", "suspended"] as const;

function Inner() {
  const { get, patch } = useUrlParams();
  const status = (STATUS_OPTS as readonly string[]).includes(get("status")) ? get("status") : "all";
  const openId = get("open") || null;
  const { q, setQ, dq } = useSearch();
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [status, dq]);
  const list = useQuery({ queryKey: ["admin", "restaurants", "list", status, dq, page], queryFn: () => api.get<Resp>("/admin/restaurants", { status, q: dq || undefined, page, page_size: 20 }), placeholderData: (p) => p });
  const d = list.data;
  const total = d ? Object.values(d.status_counts).reduce((a, b) => a + b, 0) : undefined;

  return (
    <div>
      <PageHeader title="Restaurants" description="Review applications, verify compliance documents, set commission and suspend partners when needed." />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={q} onChange={setQ} placeholder="Search name, area or email" />
        <Segmented label="Status" size="sm" value={status} onChange={(v) => patch({ status: v === "all" ? "" : v })} options={[{ value: "all", label: "All", count: total }, ...(["pending", "approved", "rejected", "suspended"] as const).map((s) => ({ value: s, label: humanize(s), count: d?.status_counts[s] }))]} />
      </div>
      {list.isLoading ? <div className="skeleton h-96 rounded-2xl" /> : list.isError || !d ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <>
          <DataTable
            caption="Restaurants"
            fetching={list.isFetching}
            rows={d.items}
            rowKey={(r) => r.id}
            onRowClick={(r) => patch({ open: r.id })}
            empty={<EmptyState emoji="🏪" title="No restaurants found" description="Try another status or search term." />}
            cols={[
              { key: "n", header: "Restaurant", cell: (r) => <div className="flex items-center gap-2.5"><span className="text-2xl" aria-hidden>{r.emoji}</span><div className="min-w-0"><p className="font-semibold">{r.name}</p><p className="text-xs text-muted-foreground">{r.area} · {r.owner_name}</p></div></div> },
              { key: "s", header: "Status", cell: (r) => <div className="flex flex-col items-start gap-1"><StatusBadge status={r.status} />{r.status === "approved" && r.is_paused && <Badge variant="secondary">Paused</Badge>}</div> },
              { key: "d", header: "Docs", cell: (r) => <span className={r.document_count === 0 ? "text-warning" : ""}>{r.document_count}</span>, align: "center" },
              { key: "c", header: "Commission", align: "right", cell: (r) => `${r.commission_pct}%` },
              { key: "o", header: "Delivered", align: "right", cell: (r) => r.orders_delivered },
              { key: "g", header: "GMV", align: "right", cell: (r) => <span className="font-semibold">{inr(Math.round(r.gmv))}</span> },
              { key: "r", header: "Rating", align: "right", cell: (r) => (r.rating ? <span className="inline-flex items-center gap-1"><Star className="h-3.5 w-3.5 fill-mango text-mango" />{r.rating.toFixed(1)}</span> : "—") },
            ]}
          />
          <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
        </>
      )}
      <RestaurantDrawer id={openId} onClose={() => patch({ open: "" })} />
    </div>
  );
}

export default function AdminRestaurantsPage() {
  return (
    <React.Suspense fallback={<div className="skeleton h-96 rounded-2xl" />}>
      <Inner />
    </React.Suspense>
  );
}
