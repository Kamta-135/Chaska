"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { EmptyState, ErrorState } from "@/components/common/states";
import { DataTable, SearchInput } from "@/components/admin/kit";
import { api } from "@/lib/api";
import type { Paged } from "@/lib/types";
import { downloadCsv, formatDate, humanize, timeAgo } from "@/lib/utils";

interface Row { id: string; admin: string; action: string; entity_type: string; entity_id: string | null; details: Record<string, unknown> | null; created_at: string }

/** Turn the details blob into a short readable sentence instead of raw JSON. */
function summarise(d: Row["details"]): string {
  if (!d) return "—";
  const parts: string[] = [];
  for (const [k, v] of Object.entries(d)) {
    if (v === null || v === undefined || v === "") continue;
    if (k === "changed" && typeof v === "object") {
      for (const [f, pair] of Object.entries(v as Record<string, [unknown, unknown]>)) parts.push(`${humanize(f)}: ${String(pair?.[0])} → ${String(pair?.[1])}`);
    } else if (typeof v === "object") parts.push(`${humanize(k)}: ${JSON.stringify(v)}`);
    else parts.push(`${humanize(k)}: ${String(v)}`);
  }
  return parts.join(" · ") || "—";
}

export default function AdminAuditPage() {
  const [page, setPage] = React.useState(1);
  const [q, setQ] = React.useState("");
  const list = useQuery({ queryKey: ["admin", "audit", "list", page], queryFn: () => api.get<Paged<Row>>("/admin/audit", { page, page_size: 30 }), placeholderData: (p) => p });
  const d = list.data;
  const needle = q.trim().toLowerCase();
  const rows = (d?.items ?? []).filter((r) => !needle || `${r.action} ${r.admin} ${r.entity_type} ${r.entity_id ?? ""} ${summarise(r.details)}`.toLowerCase().includes(needle));
  const exportCsv = () => downloadCsv("chaska-audit-log.csv", rows.map((r) => ({ When: r.created_at, Admin: r.admin, Action: r.action, Entity: r.entity_type, "Entity id": r.entity_id ?? "", Details: summarise(r.details) })));

  return (
    <div>
      <PageHeader title="Audit log" description="A permanent record of sensitive admin actions — approvals, refunds, overrides, document views and settings changes." actions={<Button variant="outline" size="sm" onClick={exportCsv} disabled={!rows.length}><Download /> Export this page</Button>} />
      <div className="mb-4"><SearchInput value={q} onChange={setQ} placeholder="Filter this page by action, admin or detail" /></div>
      {list.isLoading ? <div className="skeleton h-96 rounded-2xl" /> : list.isError || !d ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
        <>
          <DataTable
            caption="Audit log"
            fetching={list.isFetching}
            minWidth="50rem"
            rows={rows}
            rowKey={(r) => r.id}
            empty={<EmptyState emoji="📜" title={needle ? "No matching entries on this page" : "No admin actions recorded yet"} description={needle ? "Try a different filter, or go to another page." : "Approvals, refunds, overrides and settings changes will be listed here."} />}
            cols={[
              { key: "t", header: "When", cell: (r) => <span className="whitespace-nowrap" title={formatDate(r.created_at, true)}>{formatDate(r.created_at, true)}<span className="block text-xs text-muted-foreground">{timeAgo(r.created_at)}</span></span> },
              { key: "a", header: "Admin", cell: (r) => r.admin },
              { key: "x", header: "Action", cell: (r) => <span className="font-mono text-xs font-semibold">{r.action}</span> },
              { key: "e", header: "Target", cell: (r) => <span className="text-muted-foreground">{humanize(r.entity_type)}{r.entity_id ? <span className="block max-w-[10rem] truncate font-mono text-[11px]" title={r.entity_id}>{r.entity_id}</span> : null}</span> },
              { key: "d", header: "Details", cell: (r) => <span className="block max-w-[26rem] break-words text-muted-foreground">{summarise(r.details)}</span> },
            ]}
          />
          <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}
