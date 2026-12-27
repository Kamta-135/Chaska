"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Coins, Download, ShieldOff, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Avatar } from "@/components/ui/avatar";
import { useConfirm } from "@/components/common/confirm";
import { Field, PageHeader } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { DataTable, KV, Panel, SearchInput, useSearch } from "@/components/admin/kit";
import { OrderDrawer } from "@/components/admin/order-drawer";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useUrlParams } from "@/lib/hooks";
import type { Paged } from "@/lib/types";
import { downloadCsv, formatDate, humanize, inr, timeAgo } from "@/lib/utils";

interface UserRow { id: string; email: string; name: string; phone: string | null; role: string; is_active: boolean; email_verified: boolean; provider: string; wallet_balance: number; created_at: string; last_login_at: string | null }
interface UserDetail extends UserRow { orders_delivered: number; lifetime_spend: number; tickets: number; foodcoins?: number; recent_orders?: { id: string; order_number: string; status: string; status_label?: string; total: number; created_at: string; restaurant?: { name: string } | string }[] }
type Resp = Paged<UserRow> & { role_counts: Record<string, number> };
const ROLES = ["all", "customer", "restaurant", "delivery", "admin"];

function CoinsDialog({ u, onClose }: { u: UserDetail; onClose: () => void }) {
  const qc = useQueryClient();
  const [amount, setAmount] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: () => api.post(`/admin/users/${u.id}/foodcoins`, { amount: Math.trunc(Number(amount)), reason: reason.trim() }),
    onSuccess: () => { toast.success("FoodCoins adjusted. The customer has been notified."); qc.invalidateQueries({ queryKey: ["admin"] }); onClose(); },
    onError: (e) => setErrs({ form: errMsg(e) }),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    const n = Number(amount);
    if (!Number.isInteger(n) || n === 0) er.amount = "Enter a whole number — positive to give coins, negative to take them back.";
    if (reason.trim().length < 3) er.reason = "Add a reason for the record.";
    setErrs(er);
    if (!Object.keys(er).length) m.mutate();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && !m.isPending && onClose()}>
      <DialogContent size="sm">
        <form onSubmit={submit} noValidate className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Adjust FoodCoins</DialogTitle>
            <DialogDescription>{u.name} currently holds {u.foodcoins ?? 0} coins. Use this for goodwill credits or to reverse a mistake.</DialogDescription>
          </DialogHeader>
          {errs.form && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{errs.form}</p>}
          <Field label="Coins (+ or −)" htmlFor="fc-amt" error={errs.amount} required><Input id="fc-amt" type="number" inputMode="numeric" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 100 or -50" autoFocus /></Field>
          <Field label="Reason" htmlFor="fc-why" error={errs.reason} required><Textarea id="fc-why" rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Goodwill for a late delivery" /></Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={m.isPending}>Cancel</Button>
            <Button type="submit" loading={m.isPending}>Apply</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function UserDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { user: me } = useAuth();
  const q = useQuery({ queryKey: ["admin", "users", "detail", id], queryFn: () => api.get<{ user: UserDetail }>(`/admin/users/${id}`), enabled: !!id });
  const [coins, setCoins] = React.useState(false);
  const [order, setOrder] = React.useState<string | null>(null);
  const status = useMutation({
    mutationFn: (v: { is_active: boolean; reason?: string }) => api.post(`/admin/users/${id}/status`, v),
    onSuccess: (_d, v) => { toast.success(v.is_active ? "Account reactivated." : "Account deactivated. They can no longer sign in."); qc.invalidateQueries({ queryKey: ["admin"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  if (!id) return null;
  const u = q.data?.user;
  const self = !!u && u.id === me?.id;
  const protectedAcct = self || u?.role === "admin";

  const toggle = async () => {
    if (!u) return;
    if (u.is_active) {
      const c = await confirm({ title: `Deactivate ${u.name}?`, description: "They won’t be able to sign in or place orders. Their history is kept. You can reactivate the account any time.", confirmLabel: "Deactivate", destructive: true, reason: { label: "Reason (kept in the audit log)", required: true, minLength: 3 } });
      if (c.ok) status.mutate({ is_active: false, reason: c.reason });
    } else {
      const c = await confirm({ title: `Reactivate ${u.name}?`, confirmLabel: "Reactivate", reason: { label: "Note (optional)" } });
      if (c.ok) status.mutate({ is_active: true, reason: c.reason || undefined });
    }
  };

  return (
    <>
      <Dialog open onOpenChange={(v) => !v && onClose()}>
        <DialogContent side="right" className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">{u?.name ?? "User"} {u && <Badge variant="soft">{humanize(u.role)}</Badge>}{u && !u.is_active && <StatusBadge status="suspended" label="Deactivated" />}</DialogTitle>
            <DialogDescription>{u ? `${u.email}${u.phone ? ` · ${u.phone}` : ""}` : "Loading…"}</DialogDescription>
          </DialogHeader>
          {q.isLoading && <div className="skeleton h-48 rounded-xl" />}
          {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {u && (
            <>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" className={u.is_active ? "text-destructive hover:text-destructive" : ""} onClick={toggle} disabled={(protectedAcct && u.is_active) || status.isPending} title={protectedAcct && u.is_active ? "Admin accounts can’t be deactivated here" : undefined}>{u.is_active ? <><ShieldOff /> Deactivate</> : <><UserCheck /> Reactivate</>}</Button>
                {u.role === "customer" && <Button size="sm" variant="outline" onClick={() => setCoins(true)}><Coins /> Adjust FoodCoins</Button>}
              </div>
              <DialogBody className="space-y-4">
                <div className="flex items-center gap-3"><Avatar name={u.name} className="h-14 w-14" /><div className="min-w-0"><p className="font-display text-lg font-semibold">{u.name}</p><p className="truncate text-sm text-muted-foreground">Joined {formatDate(u.created_at)} · {u.last_login_at ? `last seen ${timeAgo(u.last_login_at)}` : "never signed in"}</p></div></div>
                <Panel title="Activity">
                  <dl className="grid grid-cols-2 gap-3">
                    <KV label="Orders delivered">{u.orders_delivered}</KV>
                    <KV label="Lifetime spend">{inr(u.lifetime_spend, { always2: true })}</KV>
                    <KV label="Wallet balance">{inr(u.wallet_balance, { always2: true })}</KV>
                    <KV label="FoodCoins">{u.role === "customer" ? (u.foodcoins ?? 0) : "—"}</KV>
                    <KV label="Support tickets">{u.tickets}</KV>
                    <KV label="Sign-in method">{humanize(u.provider)}{u.email_verified ? " · verified" : " · unverified"}</KV>
                  </dl>
                </Panel>
                {!!u.recent_orders?.length && (
                  <Panel title="Recent orders">
                    <ul className="divide-y text-sm">
                      {u.recent_orders.map((o) => (
                        <li key={o.id}>
                          <button type="button" onClick={() => setOrder(o.id)} className="flex w-full items-center justify-between gap-3 py-2 text-left hover:text-primary">
                            <span className="min-w-0"><span className="font-mono font-bold">#{o.order_number}</span> <span className="text-muted-foreground">· {typeof o.restaurant === "string" ? o.restaurant : o.restaurant?.name ?? ""}</span></span>
                            <span className="flex shrink-0 items-center gap-2"><span className="tabular-nums">{inr(o.total)}</span><StatusBadge status={o.status} label={o.status_label} /></span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </Panel>
                )}
              </DialogBody>
            </>
          )}
        </DialogContent>
      </Dialog>
      {u && coins && <CoinsDialog u={u} onClose={() => setCoins(false)} />}
      <OrderDrawer id={order} onClose={() => setOrder(null)} />
    </>
  );
}

function Inner() {
  const { get, patch } = useUrlParams();
  const role = ROLES.includes(get("role")) ? get("role") : "all";
  const [status, setStatus] = React.useState<"all" | "active" | "disabled">("all");
  const openId = get("open") || null;
  const { q, setQ, dq } = useSearch();
  const [page, setPage] = React.useState(1);
  React.useEffect(() => { const s = get("q"); if (s) setQ(s); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => setPage(1), [role, status, dq]);
  const list = useQuery({ queryKey: ["admin", "users", "list", role, status, dq, page], queryFn: () => api.get<Resp>("/admin/users", { role, status, q: dq || undefined, page, page_size: 20 }), placeholderData: (p) => p });
  const d = list.data;
  const total = d ? Object.values(d.role_counts).reduce((a, b) => a + b, 0) : undefined;
  const exportCsv = () => d && downloadCsv("chaska-users.csv", d.items.map((u) => ({ Name: u.name, Email: u.email, Phone: u.phone ?? "", Role: u.role, Active: u.is_active ? "yes" : "no", Joined: u.created_at, "Last login": u.last_login_at ?? "" })));

  return (
    <div>
      <PageHeader title="Users" description="Every account on Chaska — customers, restaurant owners and staff, delivery partners and admins." actions={<Button variant="outline" size="sm" onClick={exportCsv} disabled={!d?.items.length}><Download /> Export this page</Button>} />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchInput value={q} onChange={setQ} placeholder="Search name, email or phone" />
        <Segmented label="Account state" size="sm" value={status} onChange={setStatus} options={[{ value: "all", label: "Any state" }, { value: "active", label: "Active" }, { value: "disabled", label: "Deactivated" }]} />
      </div>
      <Segmented className="mb-4" label="Role" size="sm" value={role} onChange={(v) => patch({ role: v === "all" ? "" : v })} options={ROLES.map((r) => ({ value: r, label: r === "all" ? "All roles" : humanize(r), count: r === "all" ? total : d?.role_counts[r] }))} />
      {list.isLoading ? <div className="skeleton h-96 rounded-2xl" /> : list.isError || !d ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <>
          <DataTable
            caption="Users"
            fetching={list.isFetching}
            rows={d.items}
            rowKey={(u) => u.id}
            onRowClick={(u) => patch({ open: u.id })}
            empty={<EmptyState emoji="👥" title="No users found" description="Try another role, state or search term." />}
            cols={[
              { key: "n", header: "User", cell: (u) => <div className="flex items-center gap-2.5"><Avatar name={u.name} className="h-8 w-8" /><div className="min-w-0"><p className="font-semibold">{u.name}</p><p className="truncate text-xs text-muted-foreground">{u.email}</p></div></div> },
              { key: "r", header: "Role", cell: (u) => <Badge variant="soft">{humanize(u.role)}</Badge> },
              { key: "s", header: "State", cell: (u) => (u.is_active ? <StatusBadge status="active" /> : <StatusBadge status="suspended" label="Deactivated" />) },
              { key: "p", header: "Phone", cell: (u) => <span className="text-muted-foreground">{u.phone ?? "—"}</span> },
              { key: "w", header: "Wallet", align: "right", cell: (u) => (u.wallet_balance ? inr(u.wallet_balance) : "—") },
              { key: "j", header: "Joined", cell: (u) => <span className="whitespace-nowrap text-muted-foreground">{formatDate(u.created_at)}</span> },
              { key: "l", header: "Last seen", cell: (u) => <span className="whitespace-nowrap text-muted-foreground">{u.last_login_at ? timeAgo(u.last_login_at) : "Never"}</span> },
            ]}
          />
          <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
        </>
      )}
      <UserDrawer id={openId} onClose={() => patch({ open: "" })} />
    </div>
  );
}

export default function AdminUsersPage() {
  return (
    <React.Suspense fallback={<div className="skeleton h-96 rounded-2xl" />}>
      <Inner />
    </React.Suspense>
  );
}
