"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LifeBuoy, MessageSquarePlus, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Pick } from "@/components/ui/select";
import { Field } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/status-badge";
import { api, errMsg } from "@/lib/api";
import type { Order, Paged, Role, Ticket } from "@/lib/types";
import { cn, formatDate, timeAgo } from "@/lib/utils";

export const CATEGORIES: Record<Role, { value: string; label: string }[]> = {
  customer: [
    { value: "order_issue", label: "Order issue" }, { value: "missing_item", label: "Missing item" }, { value: "wrong_item", label: "Wrong item" }, { value: "late_delivery", label: "Late delivery" },
    { value: "payment_issue", label: "Payment issue" }, { value: "refund_request", label: "Refund request" }, { value: "restaurant_issue", label: "Restaurant issue" }, { value: "delivery_partner_issue", label: "Delivery partner issue" }, { value: "other", label: "Something else" },
  ],
  restaurant: [{ value: "menu_sync", label: "Menu / listing help" }, { value: "payment_issue", label: "Payout / payment issue" }, { value: "order_issue", label: "Order issue" }, { value: "account", label: "Account help" }, { value: "other", label: "Something else" }],
  delivery: [{ value: "delivery_issue", label: "Delivery issue" }, { value: "payment_issue", label: "Earnings / payout issue" }, { value: "account", label: "Account help" }, { value: "sos", label: "Emergency / SOS" }, { value: "other", label: "Something else" }],
  admin: [{ value: "other", label: "Something else" }],
};

function NewTicketDialog({ role, open, onClose, presetOrder, onCreated }: { role: Role; open: boolean; onClose: () => void; presetOrder?: string; onCreated: (t: Ticket) => void }) {
  const qc = useQueryClient();
  const cats = CATEGORIES[role];
  const [category, setCategory] = React.useState(presetOrder ? "order_issue" : cats[0].value);
  const [subject, setSubject] = React.useState("");
  const [desc, setDesc] = React.useState("");
  const [orderId, setOrderId] = React.useState(presetOrder ?? "none");
  const [err, setErr] = React.useState<Record<string, string>>({});
  const orders = useQuery({ queryKey: ["support-orders"], queryFn: () => api.get<Paged<Order>>("/orders", { page_size: 15, status: "all" }), enabled: open && role === "customer", staleTime: 60_000 });
  const create = useMutation({
    mutationFn: () => api.post<{ ticket: Ticket }>("/me/support/tickets", { category, subject: subject.trim(), description: desc.trim(), order_id: orderId !== "none" ? orderId : undefined }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["tickets"] }); toast.success(`Ticket ${r.ticket.ticket_no} created — we'll reply here.`); onCreated(r.ticket); onClose(); },
    onError: (e) => setErr({ form: errMsg(e) }),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (subject.trim().length < 4) er.subject = "Give your ticket a short title (at least 4 characters).";
    if (desc.trim().length < 10) er.desc = "Tell us a bit more so we can help quickly (at least 10 characters).";
    setErr(er);
    if (!Object.keys(er).length) create.mutate();
  };
  const orderOptions = [{ value: "none", label: "Not about a specific order" }, ...(orders.data?.items ?? []).map((o) => ({ value: o.id, label: `#${o.order_number} · ${o.restaurant.name} · ${formatDate(o.placed_at || o.created_at)}` }))];
  if (presetOrder && !orderOptions.some((o) => o.value === presetOrder)) orderOptions.push({ value: presetOrder, label: "The order you were viewing" });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !create.isPending && onClose()}>
      <DialogContent size="md" className="max-h-[92vh]">
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-4">
          <DialogHeader><DialogTitle>Contact support</DialogTitle><DialogDescription>{category === "sos" ? "For an emergency call your local emergency number first (112 in India)." : "Tell us what happened. A real person reads every ticket."}</DialogDescription></DialogHeader>
          <DialogBody className="grid gap-4 py-1">
            {err.form && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{err.form}</p>}
            <Field label="What's it about?" htmlFor="t-cat"><Pick id="t-cat" value={category} onChange={setCategory} options={cats} /></Field>
            {role === "customer" && <Field label="Which order?" htmlFor="t-order"><Pick id="t-order" value={orderId} onChange={setOrderId} options={orderOptions} /></Field>}
            <Field label="Title" htmlFor="t-subject" error={err.subject} required><Input id="t-subject" value={subject} maxLength={160} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Raita missing from my biryani" aria-invalid={!!err.subject} /></Field>
            <Field label="Details" htmlFor="t-desc" error={err.desc} required><Textarea id="t-desc" value={desc} maxLength={2000} onChange={(e) => setDesc(e.target.value)} className="min-h-[110px]" placeholder="What went wrong, and what would you like us to do?" aria-invalid={!!err.desc} /></Field>
          </DialogBody>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={create.isPending}><Send /> Submit ticket</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TicketDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [reply, setReply] = React.useState("");
  const endRef = React.useRef<HTMLDivElement>(null);
  const q = useQuery({ queryKey: ["ticket", id], queryFn: () => api.get<{ ticket: Ticket }>(`/me/support/tickets/${id}`), refetchInterval: 15_000 });
  const t = q.data?.ticket;
  React.useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [t?.messages?.length]);
  const send = useMutation({
    mutationFn: () => api.post<{ ticket: Ticket }>(`/me/support/tickets/${id}/messages`, { body: reply.trim() }),
    onSuccess: (r) => { qc.setQueryData(["ticket", id], r); qc.invalidateQueries({ queryKey: ["tickets"] }); setReply(""); },
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent side="right" className="flex flex-col">
        <DialogHeader>
          <DialogTitle className="pr-6">{t?.subject ?? "Ticket"}</DialogTitle>
          <DialogDescription>{t ? <span className="flex flex-wrap items-center gap-2"><span className="font-mono">{t.ticket_no}</span><StatusBadge status={t.status} /><span>{String(t.category_label ?? "")}</span></span> : "Loading…"}</DialogDescription>
        </DialogHeader>
        <DialogBody className="mt-3 grid content-start gap-3 py-2">
          {q.isLoading && <div className="skeleton h-24 rounded-xl" />}
          {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {t?.messages?.map((m) => {
            const mine = m.sender_role === "customer" || m.sender_role === "restaurant" || m.sender_role === "delivery";
            return (
              <div key={m.id} className={cn("max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm", mine ? "ml-auto rounded-tr-sm bg-primary text-primary-foreground" : "rounded-tl-sm border bg-card")}>
                {!mine && <p className="mb-0.5 text-[11px] font-bold uppercase tracking-wide text-primary">Chaska support</p>}
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p className={cn("mt-1 text-[10px]", mine ? "text-primary-foreground/80" : "text-muted-foreground")}>{timeAgo(m.created_at)}</p>
              </div>
            );
          })}
          {t?.resolution && <p className="rounded-xl border border-success/40 bg-success-soft p-3 text-sm"><span className="font-bold text-success">Resolution: </span>{t.resolution}</p>}
          <div ref={endRef} />
        </DialogBody>
        {t && (t.status === "closed" ? <p className="border-t pt-3 text-center text-sm text-muted-foreground">This ticket is closed. Please open a new one if you still need help.</p> : (
          <form onSubmit={(e) => { e.preventDefault(); if (reply.trim()) send.mutate(); }} className="flex items-end gap-2 border-t pt-3">
            <Textarea value={reply} onChange={(e) => setReply(e.target.value)} maxLength={2000} placeholder="Write a reply…" aria-label="Reply" className="min-h-[44px] flex-1" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && reply.trim()) send.mutate(); }} />
            <Button type="submit" size="icon" loading={send.isPending} disabled={!reply.trim()} aria-label="Send reply"><Send /></Button>
          </form>
        ))}
      </DialogContent>
    </Dialog>
  );
}

/** Ticket list + new-ticket form + conversation drawer. Used by the customer help page and both partner portals. */
export function SupportCentre({ role, presetOrder, autoOpen }: { role: Role; presetOrder?: string; autoOpen?: boolean }) {
  const [page, setPage] = React.useState(1);
  const [creating, setCreating] = React.useState(!!autoOpen);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const q = useQuery({ queryKey: ["tickets", page], queryFn: () => api.get<Paged<Ticket>>("/me/support/tickets", { page, page_size: 8 }), placeholderData: (p) => p, refetchInterval: 30_000 });
  return (
    <section aria-labelledby="tickets-h">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div><h2 id="tickets-h" className="font-display text-xl font-semibold sm:text-2xl">Your support tickets</h2><p className="text-sm text-muted-foreground">Track replies and resolutions in one place.</p></div>
        <Button onClick={() => setCreating(true)}><MessageSquarePlus /> New ticket</Button>
      </div>
      {q.isLoading && <div className="skeleton h-24 rounded-2xl" />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && q.data.items.length === 0 && <EmptyState icon={<LifeBuoy className="h-7 w-7" />} title="No tickets yet" description="If something's not right, open a ticket and we'll sort it out." action={{ label: "Contact support", onClick: () => setCreating(true) }} className="py-10" />}
      <ul className="grid gap-2.5">
        {q.data?.items.map((t) => (
          <li key={t.id}>
            <button type="button" onClick={() => setOpenId(t.id)} className="flex w-full items-center gap-3 rounded-2xl border bg-card p-3.5 text-left transition hover:shadow-soft">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary"><LifeBuoy className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{t.subject}</span><span className="block truncate text-xs text-muted-foreground"><span className="font-mono">{t.ticket_no}</span> · {String(t.category_label ?? "")} · updated {timeAgo(t.updated_at ?? t.created_at)}</span></span>
              <StatusBadge status={t.status} />
            </button>
          </li>
        ))}
      </ul>
      {q.data && <Pager className="mt-3" page={q.data.page} pageSize={q.data.page_size} total={q.data.total} onPage={setPage} />}
      {creating && <NewTicketDialog role={role} open presetOrder={presetOrder} onClose={() => setCreating(false)} onCreated={(t) => setOpenId(t.id)} />}
      {openId && <TicketDialog id={openId} onClose={() => setOpenId(null)} />}
    </section>
  );
}
