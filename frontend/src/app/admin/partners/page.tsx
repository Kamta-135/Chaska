"use client";
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, BadgeCheck, Check, ExternalLink, RotateCcw, Star, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useConfirm } from "@/components/common/confirm";
import { PageHeader } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { DataTable, KV, Panel, SearchInput, useSearch } from "@/components/admin/kit";
import { api, errMsg } from "@/lib/api";
import { useUrlParams } from "@/lib/hooks";
import type { Paged } from "@/lib/types";
import { formatDate, humanize, inr } from "@/lib/utils";

interface Partner {
  id: string; name: string; email: string; phone: string; city: string | null; vehicle_type: string; vehicle_number: string | null; licence_no: string | null; licence_verified: boolean;
  id_type: string | null; id_number_masked: string | null; id_verified: boolean; bank_account_masked: string | null; bank_ifsc: string | null; upi_id: string | null;
  status: string; status_note: string | null; is_online: boolean; rating: number; rating_count: number; total_deliveries: number; total_distance_km: number; wallet_balance: number; joined_at: string;
}
type Resp = Paged<Partner> & { status_counts: Record<string, number> };

function PartnerDrawer({ p, onClose }: { p: Partner | null; onClose: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [lic, setLic] = React.useState(false);
  const [idv, setIdv] = React.useState(false);
  const pid = p?.id, pl = p?.licence_verified, pi = p?.id_verified;
  React.useEffect(() => { setLic(!!pl); setIdv(!!pi); }, [pid, pl, pi]);
  const m = useMutation({
    mutationFn: (v: { status: string; note?: string }) => api.post(`/admin/partners/${p!.id}/status`, { ...v, licence_verified: lic, id_verified: idv }),
    onSuccess: (_d, v) => { toast.success(`Partner ${v.status === "pending" ? "moved back to review" : v.status}. They’ve been notified.`); qc.invalidateQueries({ queryKey: ["admin"] }); onClose(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  if (!p) return null;
  const changed = lic !== p.licence_verified || idv !== p.id_verified;

  const act = async (status: "approved" | "rejected" | "suspended" | "pending") => {
    if (status === "approved") {
      if (!lic || !idv) return toast.error("Verify both the driving licence and ID proof before approving.");
      const c = await confirm({ title: `Approve ${p.name}?`, description: "They can go online and start receiving delivery requests right away.", confirmLabel: "Approve", reason: { label: "Welcome note (optional)" } });
      if (c.ok) m.mutate({ status, note: c.reason || undefined });
    } else if (status === "pending") {
      const c = await confirm({ title: "Move back to review?", confirmLabel: "Move to review", reason: { label: "What should they fix? (optional)" } });
      if (c.ok) m.mutate({ status, note: c.reason || undefined });
    } else {
      const c = await confirm({ title: `${status === "rejected" ? "Reject" : "Suspend"} ${p.name}?`, description: status === "suspended" ? "They’ll be taken offline and can’t accept requests. A delivery already in progress is not cancelled." : "They’ll see your note in their dashboard.", confirmLabel: status === "rejected" ? "Reject" : "Suspend", destructive: true, reason: { label: "Reason (shown to the partner)", required: true, minLength: 5 } });
      if (c.ok) m.mutate({ status, note: c.reason });
    }
  };

  return (
    <Dialog open onOpenChange={(v) => !v && !m.isPending && onClose()}>
      <DialogContent side="right" className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">{p.name} <StatusBadge status={p.status} />{p.status === "approved" && <Badge variant={p.is_online ? "success" : "secondary"}>{p.is_online ? "Online" : "Offline"}</Badge>}</DialogTitle>
          <DialogDescription>{p.email} · {p.phone} · joined {formatDate(p.joined_at)}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          {p.status !== "approved" && <Button size="sm" onClick={() => act("approved")} loading={m.isPending && m.variables?.status === "approved"}><Check /> Approve</Button>}
          {p.status === "pending" && <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => act("rejected")}><X /> Reject</Button>}
          {p.status === "approved" && <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => act("suspended")}><Ban /> Suspend</Button>}
          {(p.status === "rejected" || p.status === "suspended") && <Button size="sm" variant="outline" onClick={() => act("pending")}><RotateCcw /> Move to review</Button>}
          <Button size="sm" variant="ghost" asChild><Link href={`/admin/payouts?q=${encodeURIComponent(p.name)}`}>Payouts <ExternalLink /></Link></Button>
        </div>
        <DialogBody className="space-y-4">
          {p.status_note && <p className="rounded-xl bg-muted/60 p-3 text-sm"><b>Last note:</b> {p.status_note}</p>}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl border p-2.5"><p className="font-display text-xl font-semibold tabular-nums">{p.total_deliveries}</p><p className="text-[11px] font-semibold uppercase text-muted-foreground">Deliveries</p></div>
            <div className="rounded-xl border p-2.5"><p className="font-display text-xl font-semibold tabular-nums">{Math.round(p.total_distance_km)} km</p><p className="text-[11px] font-semibold uppercase text-muted-foreground">Ridden</p></div>
            <div className="rounded-xl border p-2.5"><p className="flex items-center justify-center gap-1 font-display text-xl font-semibold tabular-nums"><Star className="h-4 w-4 fill-mango text-mango" />{p.rating_count ? p.rating.toFixed(1) : "—"}</p><p className="text-[11px] font-semibold uppercase text-muted-foreground">{p.rating_count} ratings</p></div>
          </div>

          <Panel title="Verification" action={changed ? <Badge variant="warning">Unsaved — applied with your next action</Badge> : undefined}>
            <div className="space-y-3">
              <label className="flex items-center justify-between gap-3 rounded-xl border p-3">
                <span className="min-w-0"><span className="block text-sm font-semibold">Driving licence {lic && <BadgeCheck className="inline h-4 w-4 text-success" />}</span><span className="block truncate font-mono text-xs text-muted-foreground">{p.licence_no ?? "Not provided"}</span></span>
                <Switch checked={lic} onCheckedChange={setLic} aria-label="Licence verified" disabled={!p.licence_no} />
              </label>
              <label className="flex items-center justify-between gap-3 rounded-xl border p-3">
                <span className="min-w-0"><span className="block text-sm font-semibold">{p.id_type ? humanize(p.id_type) : "ID proof"} {idv && <BadgeCheck className="inline h-4 w-4 text-success" />}</span><span className="block truncate font-mono text-xs text-muted-foreground">{p.id_number_masked ?? "Not provided"}</span></span>
                <Switch checked={idv} onCheckedChange={setIdv} aria-label="ID verified" disabled={!p.id_number_masked} />
              </label>
              {(!p.licence_no || !p.id_number_masked) && <p className="text-xs text-warning">The partner hasn’t provided all details yet, so approval is blocked.</p>}
              {changed && (
                <Button size="sm" variant="outline" loading={m.isPending} onClick={() => m.mutate({ status: p.status, note: p.status_note ?? (p.status === "rejected" || p.status === "suspended" ? "Verification details updated." : undefined) })}>Save verification only</Button>
              )}
            </div>
          </Panel>

          <Panel title="Vehicle &amp; payout">
            <dl className="grid gap-3 sm:grid-cols-2">
              <KV label="Vehicle">{humanize(p.vehicle_type)}{p.vehicle_number ? ` · ${p.vehicle_number}` : ""}</KV>
              <KV label="City">{p.city ?? "—"}</KV>
              <KV label="UPI">{p.upi_id ?? "—"}</KV>
              <KV label="Bank account"><span className="font-mono">{p.bank_account_masked ?? "—"}</span>{p.bank_ifsc ? <span className="block text-xs font-normal text-muted-foreground">{p.bank_ifsc}</span> : null}</KV>
              <KV label="Wallet balance">{inr(p.wallet_balance, { always2: true })}</KV>
            </dl>
          </Panel>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

const STATUS_OPTS = ["all", "pending", "approved", "rejected", "suspended"];

function Inner() {
  const { get, patch } = useUrlParams();
  const status = STATUS_OPTS.includes(get("status")) ? get("status") : "all";
  const { q, setQ, dq } = useSearch();
  const [page, setPage] = React.useState(1);
  const [openId, setOpenId] = React.useState<string | null>(null);
  React.useEffect(() => setPage(1), [status, dq]);
  const list = useQuery({ queryKey: ["admin", "partners", "list", status, dq, page], queryFn: () => api.get<Resp>("/admin/partners", { status, q: dq || undefined, page, page_size: 20 }), placeholderData: (p) => p, refetchInterval: 30_000 });
  const d = list.data;
  const open = d?.items.find((x) => x.id === openId) ?? null;
  const total = d ? Object.values(d.status_counts).reduce((a, b) => a + b, 0) : undefined;

  return (
    <div>
      <PageHeader title="Delivery partners" description="Approve new riders after checking their licence and ID, and suspend accounts when safety or quality demands it." />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={q} onChange={setQ} placeholder="Search name, email or vehicle no." />
        <Segmented label="Status" size="sm" value={status} onChange={(v) => patch({ status: v === "all" ? "" : v })} options={[{ value: "all", label: "All", count: total }, ...(["pending", "approved", "rejected", "suspended"] as const).map((s) => ({ value: s, label: humanize(s), count: d?.status_counts[s] }))]} />
      </div>
      {list.isLoading ? <div className="skeleton h-96 rounded-2xl" /> : list.isError || !d ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <>
          <DataTable
            caption="Delivery partners"
            fetching={list.isFetching}
            rows={d.items}
            rowKey={(x) => x.id}
            onRowClick={(x) => setOpenId(x.id)}
            empty={<EmptyState emoji="🛵" title="No partners found" description="Try another status or search term." />}
            cols={[
              { key: "n", header: "Partner", cell: (x) => <div><p className="font-semibold">{x.name}</p><p className="text-xs text-muted-foreground">{x.email}</p></div> },
              { key: "s", header: "Status", cell: (x) => <div className="flex flex-col items-start gap-1"><StatusBadge status={x.status} />{x.status === "approved" && <StatusBadge status={x.is_online ? "online" : "offline"} />}</div> },
              { key: "v", header: "Vehicle", cell: (x) => <span>{humanize(x.vehicle_type)}<span className="block text-xs text-muted-foreground">{x.vehicle_number ?? "—"}</span></span> },
              { key: "k", header: "Verified", cell: (x) => <div className="flex gap-1"><Badge variant={x.licence_verified ? "success" : "warning"}>Licence</Badge><Badge variant={x.id_verified ? "success" : "warning"}>ID</Badge></div> },
              { key: "d", header: "Deliveries", align: "right", cell: (x) => x.total_deliveries },
              { key: "r", header: "Rating", align: "right", cell: (x) => (x.rating_count ? <span className="inline-flex items-center gap-1"><Star className="h-3.5 w-3.5 fill-mango text-mango" />{x.rating.toFixed(1)}</span> : "—") },
              { key: "w", header: "Wallet", align: "right", cell: (x) => inr(x.wallet_balance) },
            ]}
          />
          <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
        </>
      )}
      <PartnerDrawer p={open} onClose={() => setOpenId(null)} />
    </div>
  );
}

export default function AdminPartnersPage() {
  return (
    <React.Suspense fallback={<div className="skeleton h-96 rounded-2xl" />}>
      <Inner />
    </React.Suspense>
  );
}
