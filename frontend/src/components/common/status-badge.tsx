import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { humanize } from "@/lib/utils";

type Tone = "success" | "warning" | "danger" | "info" | "soft" | "secondary" | "mango";
const TONES: Record<string, Tone> = {
  // orders
  pending_payment: "warning", placed: "info", accepted: "info", preparing: "mango", ready: "mango", picked_up: "soft", near_you: "soft", delivered: "success", cancelled: "danger", rejected: "danger",
  // payments / refunds / payouts
  paid: "success", captured: "success", success: "success", completed: "success", refunded: "info", partially_refunded: "info", failed: "danger", pending: "warning", initiated: "warning", unpaid: "warning", cod_pending: "secondary", cod_collected: "success",
  approved: "success", rejected_: "danger", processing: "info", requested: "warning",
  // accounts / partners / docs
  active: "success", inactive: "secondary", suspended: "danger", verified: "success", online: "success", offline: "secondary", busy: "mango",
  // tickets
  open: "warning", in_progress: "info", resolved: "success", closed: "secondary",
  // reviews
  published: "success", flagged: "warning", hidden: "secondary",
  // priority
  low: "secondary", normal: "info", high: "warning", urgent: "danger",
  // group orders
  collecting: "info", waiting: "info", ordering: "info", locked: "warning", payment_pending: "warning", out_for_delivery: "soft",
};

export function StatusBadge({ status, label, className }: { status?: string | null; label?: string; className?: string }) {
  const key = (status || "").toLowerCase();
  return (
    <Badge variant={TONES[key] || "secondary"} className={className}>
      {label ?? humanize(key) ?? "—"}
    </Badge>
  );
}
