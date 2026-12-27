"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Edit3, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useConfirm } from "@/components/common/confirm";
import { OFFER_KINDS, OfferDialog, promoStatus, promoWindow, type Offer, type PromoCfg } from "@/components/common/promo-forms";
import { PageHeader } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { EmptyState, ErrorState } from "@/components/common/states";
import { DataTable } from "@/components/admin/kit";
import { api, errMsg } from "@/lib/api";
import type { Paged } from "@/lib/types";
import { inr } from "@/lib/utils";

const CFG: PromoCfg = { path: "/admin/offers", keys: ["admin", "offers"], admin: true };

export default function AdminOffersPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [page, setPage] = React.useState(1);
  const [edit, setEdit] = React.useState<{ o: Offer | null } | null>(null);
  const list = useQuery({ queryKey: ["admin", "offers", page], queryFn: () => api.get<Paged<Offer>>("/admin/offers", { page, page_size: 20 }), placeholderData: (p) => p });
  const rest = useQuery({ queryKey: ["admin", "restaurants", "options"], queryFn: () => api.get<{ items: { id: string; slug: string; name: string }[] }>("/admin/restaurants", { status: "approved", page_size: 100 }), staleTime: 5 * 60_000 });
  const toggle = useMutation({
    mutationFn: (o: Offer) => api.patch(`/admin/offers/${o.id}/active`, { is_active: !o.is_active }),
    onSuccess: (_d, o) => { toast.success(o.is_active ? "Offer paused." : "Offer is active."); qc.invalidateQueries({ queryKey: ["admin", "offers"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const remove = async (o: Offer) => {
    const { ok } = await confirm({ title: `Delete “${o.title}”?`, description: "Customers will stop seeing this offer immediately. This can’t be undone.", confirmLabel: "Delete offer", destructive: true });
    if (!ok) return;
    try { await api.del(`/admin/offers/${o.id}`); toast.success("Offer deleted."); qc.invalidateQueries({ queryKey: ["admin", "offers"] }); } catch (e) { toast.error(errMsg(e)); }
  };
  const d = list.data;

  return (
    <div>
      <PageHeader title="Offers" description="Automatic discounts shown on restaurant pages and applied at checkout. Run a platform-wide campaign, or back one restaurant." actions={<Button onClick={() => setEdit({ o: null })}><Plus /> New offer</Button>} />
      {list.isLoading ? <div className="skeleton h-96 rounded-2xl" /> : list.isError || !d ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <>
          <DataTable
            caption="Offers"
            fetching={list.isFetching}
            minWidth="56rem"
            rows={d.items}
            rowKey={(o) => o.id}
            empty={<EmptyState emoji="🏷️" title="No offers yet" description="Create your first automatic discount." action={{ label: "Create an offer", onClick: () => setEdit({ o: null }) }} />}
            cols={[
              { key: "t", header: "Offer", cell: (o) => <div className="max-w-[18rem]"><p className="truncate font-semibold">{o.title}</p><p className="text-xs font-semibold text-primary">{o.headline}</p></div> },
              { key: "k", header: "Type", cell: (o) => OFFER_KINDS.find((k) => k.value === o.kind)?.label ?? o.kind },
              { key: "r", header: "Applies to", cell: (o) => (o.restaurant ? o.restaurant : <Badge variant="soft">Every restaurant</Badge>) },
              { key: "f", header: "Funded by", cell: (o) => <Badge variant={o.funded_by === "platform" ? "info" : "outline"}>{o.funded_by === "platform" ? "Chaska" : "Restaurant"}</Badge> },
              { key: "m", header: "Min order", align: "right", cell: (o) => (o.min_order > 0 ? inr(o.min_order) : "—") },
              { key: "w", header: "Window", cell: (o) => <span className="whitespace-nowrap text-xs text-muted-foreground">{promoWindow(o)}{o.kind === "time_based" ? ` · ${o.time_from}–${o.time_to}` : ""}</span> },
              { key: "s", header: "Status", cell: (o) => { const st = promoStatus(o); return <Badge variant={st.variant}>{st.label}</Badge>; } },
              {
                key: "x", header: <span className="sr-only">Actions</span>, align: "right",
                cell: (o) => (
                  <div className="flex items-center justify-end gap-1.5">
                    <Switch checked={o.is_active} disabled={toggle.isPending} onCheckedChange={() => toggle.mutate(o)} aria-label={`${o.title} active`} />
                    <Button size="icon" variant="ghost" aria-label={`Edit ${o.title}`} onClick={() => setEdit({ o })}><Edit3 /></Button>
                    <Button size="icon" variant="ghost" className="text-destructive hover:text-destructive" aria-label={`Delete ${o.title}`} onClick={() => remove(o)}><Trash2 /></Button>
                  </div>
                ),
              },
            ]}
          />
          <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
        </>
      )}
      <OfferDialog open={!!edit} onClose={() => setEdit(null)} offer={edit?.o ?? null} cfg={CFG} restaurants={rest.data?.items ?? []} />
    </div>
  );
}
