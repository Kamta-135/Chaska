"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Boxes, Infinity as InfinityIcon, Minus, PackageX, Plus } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { PageHeader, StatCard } from "@/components/common/page-header";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { VegMark } from "@/components/common/marks";
import { useRestaurant } from "@/components/restaurant/context";
import { api, errMsg } from "@/lib/api";
import { cn, inr } from "@/lib/utils";

interface Row { id: string; name: string; emoji: string; diet: string; price: number; stock_qty: number | null; low_stock_threshold: number; is_available: boolean; state: "ok" | "low" | "out" | "unlimited"; order_count: number }
interface Inv { items: Row[]; summary: { total: number; low: number; out: number; unlimited: number } }
type Patch = { stock_qty?: number | null; low_stock_threshold?: number; is_available?: boolean; unlimited?: boolean };

const STATE_BADGE: Record<Row["state"], { label: string; variant: "success" | "warning" | "danger" | "secondary" }> = {
  ok: { label: "In stock", variant: "success" }, low: { label: "Low stock", variant: "warning" }, out: { label: "Out of stock", variant: "danger" }, unlimited: { label: "Not tracked", variant: "secondary" },
};

function InventoryRow({ r, canEdit, save, saving }: { r: Row; canEdit: boolean; save: (id: string, p: Patch, msg?: string) => void; saving: boolean }) {
  const [qty, setQty] = React.useState(r.stock_qty === null ? "" : String(r.stock_qty));
  const [th, setTh] = React.useState(String(r.low_stock_threshold));
  React.useEffect(() => { setQty(r.stock_qty === null ? "" : String(r.stock_qty)); setTh(String(r.low_stock_threshold)); }, [r.stock_qty, r.low_stock_threshold]);
  const tracked = r.stock_qty !== null;
  const commitQty = () => {
    const n = Number(qty);
    if (qty.trim() === "" || !Number.isInteger(n) || n < 0 || n > 100000) return setQty(String(r.stock_qty ?? 0)), toast.error("Enter a whole number of units (0 or more).");
    if (n !== r.stock_qty) save(r.id, { stock_qty: n }, n === 0 ? `${r.name} is now out of stock.` : `${r.name} stock set to ${n}.`);
  };
  const commitTh = () => {
    const n = Number(th);
    if (th.trim() === "" || !Number.isInteger(n) || n < 0 || n > 1000) return setTh(String(r.low_stock_threshold)), toast.error("Alert level must be a whole number.");
    if (n !== r.low_stock_threshold) save(r.id, { low_stock_threshold: n }, "Low-stock alert level saved.");
  };
  const step = (d: number) => save(r.id, { stock_qty: Math.max(0, (r.stock_qty ?? 0) + d) });
  const st = STATE_BADGE[r.state];
  return (
    <tr className="border-b last:border-0">
      <td className="px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-xl" aria-hidden>{r.emoji}</span>
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 truncate font-semibold"><VegMark diet={r.diet} /> {r.name}</p>
            <p className="text-xs text-muted-foreground">{inr(r.price, { always2: r.price % 1 !== 0 })} · {r.order_count} orders</p>
          </div>
        </div>
      </td>
      <td className="px-4 py-3"><Badge variant={st.variant}>{st.label}</Badge></td>
      <td className="px-4 py-3">
        {tracked ? (
          <div className="flex items-center gap-1">
            <Button size="icon-sm" variant="outline" aria-label={`Decrease ${r.name} stock`} disabled={!canEdit || saving || (r.stock_qty ?? 0) <= 0} onClick={() => step(-1)}><Minus /></Button>
            <Input aria-label={`${r.name} units in stock`} className="h-8 w-20 text-center tabular-nums" inputMode="numeric" value={qty} disabled={!canEdit} onChange={(e) => setQty(e.target.value.replace(/[^\d]/g, ""))} onBlur={commitQty} onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur())} />
            <Button size="icon-sm" variant="outline" aria-label={`Increase ${r.name} stock`} disabled={!canEdit || saving} onClick={() => step(1)}><Plus /></Button>
          </div>
        ) : (
          <span className="inline-flex items-center gap-1 text-sm text-muted-foreground"><InfinityIcon className="h-4 w-4" /> Unlimited</span>
        )}
      </td>
      <td className="px-4 py-3">
        {tracked ? <Input aria-label={`${r.name} low-stock alert level`} className="h-8 w-16 text-center tabular-nums" inputMode="numeric" value={th} disabled={!canEdit} onChange={(e) => setTh(e.target.value.replace(/[^\d]/g, ""))} onBlur={commitTh} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /> : <span className="text-muted-foreground">—</span>}
      </td>
      <td className="px-4 py-3">
        <label className="flex items-center gap-2 text-xs font-medium">
          <Switch checked={tracked} disabled={!canEdit || saving} onCheckedChange={(v) => save(r.id, v ? { stock_qty: 20 } : { unlimited: true }, v ? "Tracking started at 20 units — adjust as needed." : "Stock tracking turned off.")} aria-label={`Track stock for ${r.name}`} />
          Track
        </label>
      </td>
      <td className="px-4 py-3">
        <Switch checked={r.is_available && r.stock_qty !== 0} disabled={saving || r.stock_qty === 0} onCheckedChange={(v) => save(r.id, { is_available: v }, v ? `${r.name} is available.` : `${r.name} paused.`)} aria-label={`${r.name} available`} />
      </td>
    </tr>
  );
}

export default function InventoryPage() {
  const { can } = useRestaurant();
  const qc = useQueryClient();
  const [status, setStatus] = React.useState<"all" | "low" | "out" | "unlimited">("all");
  const q = useQuery({ queryKey: ["rp-inventory", status], queryFn: () => api.get<Inv>("/restaurant-portal/inventory", { status }), placeholderData: (p) => p });
  const [pending, setPending] = React.useState<string | null>(null);
  const m = useMutation({
    mutationFn: (v: { id: string; p: Patch; msg?: string }) => api.put(`/restaurant-portal/inventory/${v.id}`, v.p),
    onMutate: (v) => setPending(v.id),
    onSuccess: (_d, v) => { if (v.msg) toast.success(v.msg); qc.invalidateQueries({ queryKey: ["rp-inventory"] }); qc.invalidateQueries({ queryKey: ["rp-menu"] }); qc.invalidateQueries({ queryKey: ["rp-me"] }); },
    onError: (e) => { toast.error(errMsg(e)); qc.invalidateQueries({ queryKey: ["rp-inventory"] }); },
    onSettled: () => setPending(null),
  });
  const save = (id: string, p: Patch, msg?: string) => m.mutate({ id, p, msg });

  if (q.isLoading) return <div className="skeleton h-96 rounded-2xl" />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const s = q.data.summary;
  return (
    <div>
      <PageHeader title="Inventory" description="Track units for dishes that can run out. When stock hits zero the dish hides itself; restocking brings it back." />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Dishes" value={s.total} icon={<Boxes />} />
        <StatCard label="Low stock" value={s.low} icon={<AlertTriangle />} tone={s.low ? "warning" : "default"} />
        <StatCard label="Out of stock" value={s.out} icon={<PackageX />} tone={s.out ? "danger" : "default"} />
        <StatCard label="Not tracked" value={s.unlimited} icon={<InfinityIcon />} hint="Always available unless paused" />
      </div>
      {!can.manage && <p className="mb-4 rounded-xl border bg-muted/50 p-3 text-sm text-muted-foreground">Kitchen access: you can pause or resume dishes. Ask a manager to change stock counts.</p>}
      <Segmented className="mb-4" label="Stock filter" value={status} onChange={setStatus} options={[{ value: "all", label: "All" }, { value: "low", label: "Low", count: s.low }, { value: "out", label: "Out", count: s.out }, { value: "unlimited", label: "Not tracked" }]} />
      {q.data.items.length === 0 ? (
        <EmptyState emoji="📦" title={status === "all" ? "No dishes yet" : "Nothing here"} description={status === "all" ? "Add dishes from the Menu page and they’ll appear here." : "No dishes match this filter."} action={status === "all" ? { label: "Go to menu", href: "/restaurant/dashboard/menu" } : { label: "Show all", onClick: () => setStatus("all") }} />
      ) : (
        <div className={cn("overflow-x-auto rounded-2xl border bg-card transition-opacity", q.isFetching && "opacity-80")}>
          <table className="w-full min-w-[46rem] text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
              <tr><th className="px-4 py-2.5 font-semibold">Dish</th><th className="px-4 py-2.5 font-semibold">Status</th><th className="px-4 py-2.5 font-semibold">Units</th><th className="px-4 py-2.5 font-semibold">Alert at</th><th className="px-4 py-2.5 font-semibold">Tracking</th><th className="px-4 py-2.5 font-semibold">Available</th></tr>
            </thead>
            <tbody>{q.data.items.map((r) => <InventoryRow key={r.id} r={r} canEdit={can.manage} save={save} saving={pending === r.id} />)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
