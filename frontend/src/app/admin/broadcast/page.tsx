"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Megaphone, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Pick } from "@/components/ui/select";
import { useConfirm } from "@/components/common/confirm";
import { Field, PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/admin/kit";
import { api, errMsg } from "@/lib/api";
import type { Paged } from "@/lib/types";
import { formatDate, humanize, timeAgo } from "@/lib/utils";

type Audience = "customers" | "restaurants" | "delivery" | "all";
const AUDIENCES: { value: Audience; label: string; who: string }[] = [
  { value: "customers", label: "Customers", who: "every active customer" },
  { value: "restaurants", label: "Restaurants", who: "every active restaurant owner and staff member" },
  { value: "delivery", label: "Delivery partners", who: "every active delivery partner" },
  { value: "all", label: "Everyone", who: "every active customer, restaurant and delivery partner" },
];
interface AuditRow { id: string; admin: string; action: string; details: { title?: string; recipients?: number } | null; entity_id: string | null; created_at: string }

export default function AdminBroadcastPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [audience, setAudience] = React.useState<Audience>("customers");
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const history = useQuery({ queryKey: ["admin", "audit", "broadcasts"], queryFn: () => api.get<Paged<AuditRow>>("/admin/audit", { page: 1, page_size: 100 }) });
  const past = (history.data?.items ?? []).filter((a) => a.action === "broadcast").slice(0, 8);
  const send = useMutation({
    mutationFn: () => api.post<{ recipients: number }>("/admin/broadcast", { audience, title: title.trim(), body: body.trim() }),
    onSuccess: (r) => { toast.success(`Sent to ${r.recipients} ${r.recipients === 1 ? "person" : "people"}.`); setTitle(""); setBody(""); qc.invalidateQueries({ queryKey: ["admin", "audit"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const who = AUDIENCES.find((a) => a.value === audience)!;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (title.trim().length < 3) er.title = "Add a short headline (at least 3 characters).";
    if (body.trim().length < 3) er.body = "Write the message (at least 3 characters).";
    setErrs(er);
    if (Object.keys(er).length) return;
    const c = await confirm({ title: `Send to ${who.label.toLowerCase()}?`, description: `This notifies ${who.who} immediately. It can’t be recalled.`, confirmLabel: "Send announcement" });
    if (c.ok) send.mutate();
  };

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Broadcast" description="Send an in-app announcement to a whole audience — a festival offer, a service notice or a policy update." />
      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <Panel title={<span className="flex items-center gap-2"><Megaphone className="h-5 w-5 text-primary" /> New announcement</span>}>
          <form onSubmit={submit} noValidate className="grid gap-4">
            <Field label="Audience" htmlFor="bc-aud" hint={`Goes to ${who.who}.`}><Pick id="bc-aud" value={audience} onChange={(v) => setAudience(v as Audience)} options={AUDIENCES.map((a) => ({ value: a.value, label: a.label }))} /></Field>
            <Field label="Headline" htmlFor="bc-title" error={errs.title} required hint={`${title.length}/140`}><Input id="bc-title" maxLength={140} value={title} onChange={(e) => { setTitle(e.target.value); setErrs((x) => ({ ...x, title: "" })); }} placeholder="Diwali special: free delivery this weekend 🪔" /></Field>
            <Field label="Message" htmlFor="bc-body" error={errs.body} required hint={`${body.length}/400`}><Textarea id="bc-body" rows={4} maxLength={400} value={body} onChange={(e) => { setBody(e.target.value); setErrs((x) => ({ ...x, body: "" })); }} placeholder="Keep it short and useful — say what, when and what to do next." /></Field>
            <div className="flex justify-end"><Button type="submit" loading={send.isPending}><Send /> Review &amp; send</Button></div>
          </form>
        </Panel>

        <div className="space-y-5">
          <Panel title="Preview">
            <div className="rounded-xl border bg-background p-3">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary"><Bell className="h-4 w-4" /></span>
                <div className="min-w-0"><p className="break-words text-sm font-semibold">{title.trim() || "Your headline appears here"}</p><p className="break-words text-xs text-muted-foreground">{body.trim() || "Your message appears here."}</p><p className="mt-0.5 text-[11px] text-muted-foreground/80">just now</p></div>
              </div>
            </div>
          </Panel>
          <Panel title="Recent announcements">
            {history.isLoading ? <div className="skeleton h-24 rounded-xl" /> : past.length === 0 ? <p className="text-sm text-muted-foreground">Nothing sent yet.</p> : (
              <ul className="divide-y">
                {past.map((a) => (
                  <li key={a.id} className="py-2 first:pt-0 last:pb-0">
                    <p className="text-sm font-semibold">{a.details?.title ?? "Announcement"}</p>
                    <p className="text-xs text-muted-foreground" title={formatDate(a.created_at, true)}>To {humanize(a.entity_id ?? "")} · {a.details?.recipients ?? 0} recipients · {timeAgo(a.created_at)} · by {a.admin}</p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
