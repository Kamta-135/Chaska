"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Send } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { Pick } from "@/components/ui/select";
import { Chip, Segmented } from "@/components/common/segmented";
import { Field, PageHeader } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { DataTable, Panel } from "@/components/admin/kit";
import { OrderDrawer } from "@/components/admin/order-drawer";
import { api, errMsg } from "@/lib/api";
import { useUrlParams } from "@/lib/hooks";
import type { Paged } from "@/lib/types";
import { cn, formatDate, humanize, inr, timeAgo } from "@/lib/utils";

interface Ticket {
  id: string; ticket_no: string; category: string; category_label: string; subject: string; status: string; priority: string; order_id: string | null; created_at: string; updated_at: string;
  user: { id: string; name: string; email: string; role: string };
  order?: { id: string; number: string; total: number; status: string; payment_status: string; restaurant: string } | null;
}
interface TicketDetail extends Omit<Ticket, "order"> {
  description: string; resolution: string | null;
  messages: { id: string; sender_role: string; body: string; created_at: string }[];
  order?: { id: string; order_number: string; total: number; status: string; status_label: string; payment_status: string; payment_method: string; restaurant: { name: string; emoji: string } } | null;
  refunds?: { id: string; amount: number; status: string }[];
}
type Resp = Paged<Ticket> & { status_counts?: Record<string, number> };

const STATUS_OPTS = [{ value: "open", label: "Open" }, { value: "in_progress", label: "In progress" }, { value: "resolved", label: "Resolved" }, { value: "closed", label: "Closed" }];
const PRIORITY_OPTS = [{ value: "low", label: "Low" }, { value: "normal", label: "Normal" }, { value: "high", label: "High" }, { value: "urgent", label: "Urgent" }];
const CATEGORIES = ["payment_issue", "order_issue", "missing_item", "wrong_item", "late_delivery", "refund_request", "restaurant_issue", "delivery_partner_issue", "delivery_issue", "sos", "account", "menu_sync", "other"];

function TicketDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "tickets", "detail", id], queryFn: () => api.get<{ ticket: TicketDetail }>(`/admin/support/tickets/${id}`), enabled: !!id, refetchInterval: 15_000 });
  const t = q.data?.ticket;
  const [reply, setReply] = React.useState("");
  const [status, setStatus] = React.useState("open");
  const [priority, setPriority] = React.useState("normal");
  const [resolution, setResolution] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  const [order, setOrder] = React.useState<string | null>(null);
  const endRef = React.useRef<HTMLDivElement>(null);
  const tid = t?.id, tStatus = t?.status, tPri = t?.priority, tRes = t?.resolution;
  React.useEffect(() => { if (tid) { setStatus(tStatus!); setPriority(tPri!); setResolution(tRes ?? ""); setErr(null); } }, [tid, tStatus, tPri, tRes]);
  React.useEffect(() => { if (!id) setReply(""); }, [id]);
  const count = t?.messages.length ?? 0;
  React.useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [count]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["admin"] });
  const send = useMutation({
    mutationFn: () => api.post(`/admin/support/tickets/${id}/reply`, { body: reply.trim() }),
    onSuccess: () => { setReply(""); toast.success("Reply sent."); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const save = useMutation({
    mutationFn: () => api.patch(`/admin/support/tickets/${id}`, { status, priority, resolution: resolution.trim() || undefined }),
    onSuccess: () => { toast.success("Ticket updated."); setErr(null); refresh(); },
    onError: (e) => setErr(errMsg(e)),
  });
  if (!id) return null;
  const closing = status === "resolved" || status === "closed";
  const dirty = !!t && (status !== t.status || priority !== t.priority || resolution.trim() !== (t.resolution ?? ""));

  return (
    <>
      <Dialog open onOpenChange={(v) => !v && onClose()}>
        <DialogContent side="right" className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="pr-6">{t?.subject ?? "Ticket"}</DialogTitle>
            <DialogDescription asChild>
              <div className="flex flex-wrap items-center gap-2">{t ? <><span className="font-mono">{t.ticket_no}</span><StatusBadge status={t.status} /><StatusBadge status={t.priority} /><span>{t.category_label}</span></> : "Loading…"}</div>
            </DialogDescription>
          </DialogHeader>
          {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {q.isLoading && <div className="skeleton h-48 rounded-xl" />}
          {t && (
            <DialogBody className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border p-3 text-sm"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Raised by</p><p className="font-semibold">{t.user.name || "—"} <Badge variant="soft" className="ml-1">{humanize(t.user.role)}</Badge></p><p className="truncate text-xs text-muted-foreground">{t.user.email} · {timeAgo(t.created_at)}</p></div>
                {t.order ? (
                  <div className="rounded-xl border p-3 text-sm">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Related order</p>
                    <p className="font-semibold"><span className="font-mono">#{t.order.order_number}</span> · {t.order.restaurant.emoji} {t.order.restaurant.name}</p>
                    <p className="text-xs text-muted-foreground">{inr(t.order.total, { always2: true })} · {t.order.status_label} · {humanize(t.order.payment_status)}</p>
                    <Button size="sm" variant="outline" className="mt-2" onClick={() => setOrder(t.order!.id)}><ExternalLink /> Open order &amp; refund</Button>
                  </div>
                ) : <div className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">Not linked to an order.</div>}
              </div>

              <Panel title="Conversation">
                <div className="grid max-h-72 gap-2.5 overflow-y-auto pr-1">
                  {t.messages.map((m) => {
                    const staff = m.sender_role === "admin";
                    return (
                      <div key={m.id} className={cn("max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm", staff ? "ml-auto rounded-tr-sm bg-primary text-primary-foreground" : "rounded-tl-sm border bg-muted/40")}>
                        <p className={cn("mb-0.5 text-[11px] font-bold uppercase tracking-wide", staff ? "text-primary-foreground/80" : "text-primary")}>{staff ? "Chaska support" : humanize(m.sender_role)}</p>
                        <p className="whitespace-pre-wrap break-words">{m.body}</p>
                        <p className={cn("mt-1 text-[10px]", staff ? "text-primary-foreground/80" : "text-muted-foreground")} title={formatDate(m.created_at, true)}>{timeAgo(m.created_at)}</p>
                      </div>
                    );
                  })}
                  <div ref={endRef} />
                </div>
                <form onSubmit={(e) => { e.preventDefault(); if (reply.trim()) send.mutate(); }} className="mt-3 flex items-end gap-2 border-t pt-3">
                  <Textarea value={reply} onChange={(e) => setReply(e.target.value)} maxLength={2000} placeholder="Reply to the customer…" aria-label="Reply" className="min-h-[44px] flex-1" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && reply.trim()) send.mutate(); }} />
                  <Button type="submit" size="icon" loading={send.isPending} disabled={!reply.trim()} aria-label="Send reply"><Send /></Button>
                </form>
                <p className="mt-1 text-xs text-muted-foreground">The person is notified. Replying moves an open ticket to “In progress”.</p>
              </Panel>

              <Panel title="Status &amp; resolution">
                <div className="grid gap-3">
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Status" htmlFor="tk-status"><Pick id="tk-status" value={status} onChange={setStatus} options={STATUS_OPTS} /></Field>
                    <Field label="Priority" htmlFor="tk-pri"><Pick id="tk-pri" value={priority} onChange={setPriority} options={PRIORITY_OPTS} /></Field>
                  </div>
                  <Field label={`Resolution note${closing ? " *" : ""}`} htmlFor="tk-res" error={err} hint="Shown to the person when the ticket is resolved.">
                    <Textarea id="tk-res" rows={3} maxLength={500} value={resolution} onChange={(e) => { setResolution(e.target.value); setErr(null); }} placeholder="e.g. Refunded ₹231 to the wallet and apologised to the customer." />
                  </Field>
                  <div className="flex justify-end"><Button onClick={() => { if (closing && resolution.trim().length < 3) return setErr("Add a short resolution note before resolving or closing."); save.mutate(); }} loading={save.isPending} disabled={!dirty}>Save changes</Button></div>
                </div>
              </Panel>
            </DialogBody>
          )}
        </DialogContent>
      </Dialog>
      <OrderDrawer id={order} onClose={() => setOrder(null)} />
    </>
  );
}

/** Shared queue for /admin/support (all tickets, filterable) and /admin/disputes (open order-related complaints). */
export function TicketsBoard({ mode }: { mode: "support" | "disputes" }) {
  const { get, patch } = useUrlParams();
  const support = mode === "support";
  const status = ["all", "active", "open", "in_progress", "resolved", "closed"].includes(get("status")) ? get("status") : "active";
  const priority = ["low", "normal", "high", "urgent"].includes(get("priority")) ? get("priority") : "";
  const role = ["customer", "restaurant", "delivery"].includes(get("role")) ? get("role") : "";
  const category = CATEGORIES.includes(get("category")) ? get("category") : "";
  const openId = get("ticket") || null;
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [status, priority, role, category]);
  const list = useQuery({
    queryKey: ["admin", "tickets", "list", mode, status, priority, role, category, page],
    queryFn: () => (support ? api.get<Resp>("/admin/support/tickets", { status, priority: priority || undefined, role: role || undefined, category: category || undefined, page, page_size: 20 }) : api.get<Resp>("/admin/disputes", { page, page_size: 20 })),
    placeholderData: (p) => p,
    refetchInterval: 30_000,
  });
  const d = list.data;
  const sc = d?.status_counts ?? {};
  const active = (sc.open ?? 0) + (sc.in_progress ?? 0);

  return (
    <div>
      <PageHeader
        title={support ? "Support" : "Disputes"}
        description={support ? "Tickets from customers, restaurants and delivery partners." : "Open order-related complaints — missing or wrong items, late deliveries, payment and refund issues. Work through them oldest first."}
      />
      {support && (
        <div className="mb-4 space-y-3">
          <Segmented label="Ticket status" size="sm" value={status} onChange={(v) => patch({ status: v === "active" ? "" : v })} options={[{ value: "active", label: "Needs action", count: d?.status_counts ? active : undefined }, { value: "open", label: "Open", count: sc.open }, { value: "in_progress", label: "In progress", count: sc.in_progress }, { value: "resolved", label: "Resolved", count: sc.resolved }, { value: "closed", label: "Closed", count: sc.closed }, { value: "all", label: "All" }]} />
          <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Priority">
            <Chip active={!priority} onClick={() => patch({ priority: "" })}>Any priority</Chip>
            {PRIORITY_OPTS.map((p) => <Chip key={p.value} active={priority === p.value} onClick={() => patch({ priority: p.value })}>{p.label}</Chip>)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-44"><Pick value={role || "any"} onChange={(v) => patch({ role: v === "any" ? "" : v })} options={[{ value: "any", label: "Any sender" }, { value: "customer", label: "Customers" }, { value: "restaurant", label: "Restaurants" }, { value: "delivery", label: "Delivery partners" }]} /></div>
            <div className="w-52"><Pick value={category || "any"} onChange={(v) => patch({ category: v === "any" ? "" : v })} options={[{ value: "any", label: "Any category" }, ...CATEGORIES.map((c) => ({ value: c, label: c === "sos" ? "Emergency / SOS" : humanize(c) }))]} /></div>
          </div>
        </div>
      )}
      {list.isLoading ? <div className="skeleton h-96 rounded-2xl" /> : list.isError || !d ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <>
          <DataTable
            caption={support ? "Support tickets" : "Disputes"}
            fetching={list.isFetching}
            rows={d.items}
            rowKey={(t) => t.id}
            onRowClick={(t) => patch({ ticket: t.id })}
            empty={<EmptyState emoji={support ? "🎧" : "⚖️"} title={support ? "No tickets here" : "No open disputes"} description={support ? "Nothing matches these filters." : "Every complaint has been handled. Nice."} />}
            cols={[
              { key: "n", header: "Ticket", cell: (t) => <div className="max-w-[20rem]"><p className="truncate font-semibold">{t.subject}</p><p className="font-mono text-xs text-muted-foreground">{t.ticket_no} · {t.category_label}</p></div> },
              { key: "u", header: "From", cell: (t) => <div><p className="font-medium">{t.user.name || "—"}</p><p className="text-xs text-muted-foreground">{humanize(t.user.role)}</p></div> },
              ...(!support ? [{ key: "o", header: "Order", cell: (t: Ticket) => (t.order ? <div><p className="font-mono font-bold">#{t.order.number}</p><p className="text-xs text-muted-foreground">{t.order.restaurant} · {inr(t.order.total)}</p></div> : <span className="text-muted-foreground">—</span>) }] : []),
              { key: "s", header: "Status", cell: (t) => <StatusBadge status={t.status} /> },
              { key: "p", header: "Priority", cell: (t) => <StatusBadge status={t.priority} /> },
              { key: "t", header: "Updated", cell: (t) => <span className="whitespace-nowrap text-muted-foreground" title={formatDate(t.updated_at, true)}>{timeAgo(t.updated_at)}</span> },
            ]}
          />
          <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
        </>
      )}
      <TicketDrawer id={openId} onClose={() => patch({ ticket: "" })} />
    </div>
  );
}
