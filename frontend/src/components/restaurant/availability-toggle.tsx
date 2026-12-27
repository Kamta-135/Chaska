"use client";
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { useConfirm } from "@/components/common/confirm";
import { api, errMsg } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useRestaurant } from "./context";

/** Pause / resume taking new orders. Pausing asks for an optional reason that customers see. */
export function AvailabilityToggle({ className }: { className?: string }) {
  const { me, can, refetch } = useRestaurant();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const r = me.restaurant;
  const m = useMutation({
    mutationFn: (v: { is_paused: boolean; reason?: string }) => api.post("/restaurant-portal/availability", v),
    onSuccess: (_d, v) => { toast.success(v.is_paused ? "Paused — customers can't place new orders." : "You're live — accepting orders."); refetch(); qc.invalidateQueries({ queryKey: ["rp-me"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  if (!can.manage || r.status !== "approved") return null;
  const accepting = !r.is_paused;
  const change = async (on: boolean) => {
    if (on) return m.mutate({ is_paused: false });
    const { ok, reason } = await confirm({ title: "Pause new orders?", description: "Customers won't be able to order until you resume. Orders already accepted continue as normal.", confirmLabel: "Pause orders", reason: { label: "Reason shown to customers (optional)", placeholder: "e.g. Kitchen closed for cleaning" } });
    if (ok) m.mutate({ is_paused: true, reason: reason || undefined });
  };
  return (
    <label className={cn("flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold", accepting ? "border-success/30 bg-success-soft text-success" : "border-warning/40 bg-warning-soft text-warning", className)}>
      <span className="hidden sm:inline">{accepting ? "Accepting orders" : "Paused"}</span>
      <Switch checked={accepting} disabled={m.isPending} onCheckedChange={change} aria-label="Accepting new orders" />
    </label>
  );
}
