"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Edit3, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useConfirm } from "@/components/common/confirm";
import { CouponDialog, promoStatus, promoWindow, type Coupon, type PromoCfg } from "@/components/common/promo-forms";
import { PageHeader } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { DataTable } from "@/components/admin/kit";
import { api, errMsg } from "@/lib/api";
import { useUrlParams } from "@/lib/hooks";
import type { Paged } from "@/lib/types";
import { inr } from "@/lib/utils";

const CFG: PromoCfg = { path: "/admin/coupons", keys: ["admin", "coupons"], admin: true };
const headline = (c: Coupon) => (c.kind === "free_delivery" ? "Free delivery" : c.kind === "percent" ? `${c.value}% off${c.max_discount ? ` up to ${inr(c.max_discount)}` : ""}` : `${inr(c.value)} off`);

function Inner() {
  const { get, patch } = useUrlParams();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const scope = ["platform", "restaurant"].includes(get("scope")) ? get("scope") : "all";
  const [page, setPage] = React.useState(1);
  const [edit, setEdit] = React.useState<{ c: Coupon | null } | null>(null);
  React.useEffect(() => setPage(1), [scope]);
  const list = useQuery({ queryKey: ["admin", "coupons", scope, page], queryFn: () => api.get<Paged<Coupon>>("/admin/coupons", { scope, page, page_size: 20 }), placeholderData: (p) => p });
  const toggle = useMutation({
    mutationFn: (c: Coupon) => api.patch(`/admin/coupons/${c.id}/active`, { is_active: !c.is_active }),
    onSuccess: (_d, c) => { toast.success(c.is_active ? `${c.code} paused.` : `${c.code} is active.`); qc.invalidateQueries({ queryKey: ["admin", "coupons"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const remove = async (c: Coupon) => {
    const { ok } = await confirm({ title: `Delete ${c.code}?`, description: c.used_count ? "This coupon has been used, so it will be deactivated and kept for reporting instead of deleted." : "Customers will no longer be able to use it. This can’t be undone.", confirmLabel: c.used_count ? "Deactivate" : "Delete coupon", destructive: true });
    if (!ok) return;
    try { const r = await api.del<{ archived: boolean }>(`/admin/coupons/${c.id}`); toast.success(r.archived ? `${c.code} deactivated (it has past usage).` : `${c.code} deleted.`); qc.invalidateQueries({ queryKey: ["admin", "coupons"] }); } catch (e) { toast.error(errMsg(e)); }
  };
  const d = list.data;

  return (
    <div>
      <PageHeader title="Coupons" description="Codes customers enter at checkout. Platform coupons work everywhere; restaurant coupons are created by the restaurants themselves." actions={<Button onClick={() => setEdit({ c: null })}><Plus /> New platform coupon</Button>} />
      <Segmented className="mb-4" label="Coupon scope" size="sm" value={scope} onChange={(v) => patch({ scope: v === "all" ? "" : v })} options={[{ value: "all", label: "All" }, { value: "platform", label: "Platform" }, { value: "restaurant", label: "Restaurant-funded" }]} />
      {list.isLoading ? <div className="skeleton h-96 rounded-2xl" /> : list.isError || !d ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <>
          <DataTable
            caption="Coupons"
            fetching={list.isFetching}
            minWidth="56rem"
            rows={d.items}
            rowKey={(c) => c.id}
            empty={<EmptyState emoji="🎟️" title="No coupons" description="Create a platform coupon for a campaign, a festival or a win-back." action={{ label: "Create a coupon", onClick: () => setEdit({ c: null }) }} />}
            cols={[
              {
                key: "c", header: "Code",
                cell: (c) => (
                  <div>
                    <button type="button" onClick={() => { navigator.clipboard?.writeText(c.code).then(() => toast.success(`${c.code} copied.`), () => toast.error("Couldn’t copy — select the code manually.")); }} className="group inline-flex items-center gap-1.5 font-mono text-base font-bold tracking-wider" aria-label={`Copy code ${c.code}`}>{c.code} <Copy className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary" /></button>
                    <p className="max-w-[16rem] truncate text-xs text-muted-foreground">{c.title}</p>
                  </div>
                ),
              },
              { key: "o", header: "Offer", cell: (c) => <div><p className="font-semibold">{headline(c)}</p><p className="text-xs text-muted-foreground">{c.min_order > 0 ? `Min ${inr(c.min_order)}` : "No minimum"}{c.first_order_only ? " · new customers" : ""}</p></div> },
              { key: "w", header: "Applies to", cell: (c) => (c.restaurant ? <span>{c.restaurant}</span> : <Badge variant="soft">Platform-wide</Badge>) },
              { key: "u", header: "Used", align: "right", cell: (c) => <span>{c.used_count}{c.usage_limit ? ` / ${c.usage_limit}` : ""}<span className="block text-[11px] text-muted-foreground">{c.per_user_limit}× per customer</span></span> },
              { key: "t", header: "Window", cell: (c) => <span className="whitespace-nowrap text-xs text-muted-foreground">{promoWindow(c)}</span> },
              { key: "s", header: "Status", cell: (c) => { const st = promoStatus(c); return <div className="flex flex-col items-start gap-1"><Badge variant={st.variant}>{st.label}</Badge>{!c.is_public && <Badge variant="outline">Private</Badge>}</div>; } },
              {
                key: "x", header: <span className="sr-only">Actions</span>, align: "right",
                cell: (c) => (
                  <div className="flex items-center justify-end gap-1.5">
                    <Switch checked={c.is_active} disabled={toggle.isPending} onCheckedChange={() => toggle.mutate(c)} aria-label={`${c.code} active`} />
                    <Button size="icon" variant="ghost" aria-label={`Edit ${c.code}`} onClick={() => setEdit({ c })}><Edit3 /></Button>
                    <Button size="icon" variant="ghost" className="text-destructive hover:text-destructive" aria-label={`Delete ${c.code}`} onClick={() => remove(c)}><Trash2 /></Button>
                  </div>
                ),
              },
            ]}
          />
          <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
        </>
      )}
      <CouponDialog open={!!edit} onClose={() => setEdit(null)} coupon={edit?.c ?? null} cfg={CFG} />
    </div>
  );
}

export default function AdminCouponsPage() {
  return (
    <React.Suspense fallback={<div className="skeleton h-96 rounded-2xl" />}>
      <Inner />
    </React.Suspense>
  );
}
