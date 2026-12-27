"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, Bike, Check, Clock, MapPin, Store, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FoodArt } from "@/components/common/food-art";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState, ErrorState } from "@/components/common/states";
import { VegMark } from "@/components/common/marks";
import { useConfirm } from "@/components/common/confirm";
import { useDelivery, useShareLocationPref, type Assignment } from "@/components/delivery/context";
import { api, errMsg } from "@/lib/api";
import { useNow } from "@/lib/hooks";
import { cn, inr } from "@/lib/utils";

interface Resp { items: Assignment[]; is_online: boolean; busy: boolean }

function RequestCard({ a, deadline, onAccept, onReject, busy }: { a: Assignment; deadline: number | null; onAccept: () => void; onReject: () => void; busy: "accept" | "reject" | null }) {
  const now = useNow(1000);
  const left = deadline ? Math.max(0, Math.round((deadline - now) / 1000)) : null;
  const urgent = left !== null && left <= 15;
  const total = a.pickup_distance_km + a.drop_distance_km;
  return (
    <article className={cn("overflow-hidden rounded-2xl border bg-card shadow-soft", urgent && "border-destructive/50")}>
      <div className="flex items-center justify-between gap-2 bg-primary-soft px-4 py-2.5">
        <p className="text-xs font-bold uppercase tracking-wide text-primary">New delivery · #{a.order_number}</p>
        {left !== null && (
          <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums", urgent ? "bg-destructive text-destructive-foreground" : "bg-card")} role="timer" aria-label={`${left} seconds left to respond`}>
            <Clock className="h-3 w-3" /> {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
          </span>
        )}
      </div>
      <div className="grid gap-4 p-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">You’ll earn</p>
            <p className="font-display text-4xl font-semibold tabular-nums text-success">{inr(a.total_earning, { always2: true })}</p>
            <p className="text-xs text-muted-foreground">
              Base {inr(a.earning, { always2: true })}{a.bonus > 0 ? ` · peak bonus ${inr(a.bonus)}` : ""}{a.tip > 0 ? ` · tip ${inr(a.tip)}` : ""}{a.incentive > 0 ? ` · incentive ${inr(a.incentive)}` : ""}
            </p>
          </div>
          <div className="text-right">
            <p className="font-display text-2xl font-semibold tabular-nums">{total.toFixed(1)} km</p>
            <p className="text-xs text-muted-foreground">{a.pickup_distance_km} to pickup · {a.drop_distance_km} to drop</p>
          </div>
        </div>

        <ol className="relative grid gap-3 border-l-2 border-dashed pl-5">
          <li className="relative">
            <span className="absolute -left-[1.72rem] top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-mango text-mango-foreground"><Store className="h-3 w-3" /></span>
            <p className="flex items-center gap-2 text-sm font-bold"><FoodArt emoji={a.restaurant.emoji} size="sm" className="h-6 w-6 text-sm" /> {a.restaurant.name}</p>
            <p className="text-xs text-muted-foreground">{a.restaurant.area} · {a.restaurant.address}</p>
            {a.prep_remaining_min > 0 && <p className="text-xs font-semibold text-warning">Food ready in ~{a.prep_remaining_min} min</p>}
          </li>
          <li className="relative">
            <span className="absolute -left-[1.72rem] top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground"><MapPin className="h-3 w-3" /></span>
            <p className="text-sm font-bold">Deliver to {a.drop.name.split(" ")[0]}</p>
            <p className="text-xs text-muted-foreground">{a.drop.address}</p>
          </li>
        </ol>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="outline">{a.item_count} item{a.item_count === 1 ? "" : "s"}</Badge>
          {a.cash_to_collect > 0 ? <Badge variant="mango"><Banknote /> Collect {inr(a.cash_to_collect, { always2: true })} cash</Badge> : <Badge variant="success">Prepaid</Badge>}
          <span className="flex flex-wrap gap-x-2 text-muted-foreground">{a.items.map((i, k) => <span key={k} className="inline-flex items-center gap-1"><VegMark isVeg={i.is_veg} className="h-3 w-3" /> {i.quantity}× {i.name}</span>)}</span>
        </div>

        <div className="grid grid-cols-[auto_1fr] gap-2">
          <Button variant="outline" size="lg" loading={busy === "reject"} disabled={!!busy} onClick={onReject} aria-label="Decline this request"><X /> Decline</Button>
          <Button size="lg" variant="success" loading={busy === "accept"} disabled={!!busy || left === 0} onClick={onAccept}><Check /> Accept delivery</Button>
        </div>
      </div>
    </article>
  );
}

export default function RequestsPage() {
  const { me, goOnline, toggling, refetch } = useDelivery();
  const share = useShareLocationPref();
  const qc = useQueryClient();
  const router = useRouter();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["dp", "requests"], queryFn: () => api.get<Resp>("/delivery/requests"), refetchInterval: 6_000 });
  const [pending, setPending] = React.useState<{ id: string; kind: "accept" | "reject" } | null>(null);

  // convert "expires in N s" (relative to the response) into an absolute deadline once per fetch
  const deadlines = React.useMemo(() => {
    const at = q.dataUpdatedAt || Date.now();
    const m = new Map<string, number | null>();
    q.data?.items.forEach((a) => m.set(a.id, a.expires_in_sec === null ? null : at + a.expires_in_sec * 1000));
    return m;
  }, [q.data, q.dataUpdatedAt]);

  const act = useMutation({
    mutationFn: async (v: { a: Assignment; kind: "accept" | "reject"; reason?: string }) => (v.kind === "accept" ? api.post(`/delivery/requests/${v.a.id}/accept`) : api.post(`/delivery/requests/${v.a.id}/reject`, v.reason ? { reason: v.reason } : {})),
    onMutate: (v) => setPending({ id: v.a.id, kind: v.kind }),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["dp"] });
      refetch();
      if (v.kind === "accept") { toast.success("Delivery accepted — head to the restaurant."); router.push("/delivery/active"); } else toast("Request declined.");
    },
    onError: (e) => { toast.error(errMsg(e)); qc.invalidateQueries({ queryKey: ["dp"] }); },
    onSettled: () => setPending(null),
  });
  const decline = async (a: Assignment) => {
    const { ok, reason } = await confirm({ title: "Decline this delivery?", description: "It goes to the next nearest partner. Declining too often can lower your priority for new requests.", confirmLabel: "Decline", reason: { label: "Reason (optional)", placeholder: "e.g. Too far, vehicle issue" } });
    if (ok) act.mutate({ a, kind: "reject", reason: reason || undefined });
  };

  const d = q.data;
  const online = d?.is_online ?? me.partner.is_online;
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Delivery requests" description="Requests expire quickly — accept fast to lock them in." />
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {!q.isError && !online && (
        <EmptyState emoji="😴" title="You’re offline" description="Go online to start receiving delivery requests from restaurants near you." action={{ label: toggling ? "Going online…" : "Go online", onClick: () => goOnline(true, share.share) }} />
      )}
      {!q.isError && online && d?.busy && (
        <EmptyState emoji="🛵" title="You have a delivery in progress" description="Finish it to receive new requests." action={{ label: "Open active delivery", href: "/delivery/active" }} />
      )}
      {online && d && !d.busy && d.items.length === 0 && (
        <EmptyState emoji="📡" title="Looking for orders near you…" description="This screen refreshes automatically and plays a sound when a request arrives. Keep it open." />
      )}
      {q.isLoading && <div className="skeleton h-80 rounded-2xl" />}
      <div className="grid gap-4">
        {(d?.items ?? []).map((a) => (
          <RequestCard key={a.id} a={a} deadline={deadlines.get(a.id) ?? null} busy={pending?.id === a.id ? pending.kind : null} onAccept={() => act.mutate({ a, kind: "accept" })} onReject={() => decline(a)} />
        ))}
      </div>
      {online && !d?.busy && (
        <p className="mt-6 flex items-center justify-center gap-2 text-xs text-muted-foreground"><Bike className="h-4 w-4" /> Want a break? <Link href="/delivery" className="font-semibold text-primary hover:underline">Go offline from Home</Link></p>
      )}
    </div>
  );
}
