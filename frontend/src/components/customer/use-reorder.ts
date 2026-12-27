"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/api";

/** Rebuilds the cart from a past order. Reports items that are no longer available. */
export function useAddMealLike() {
  const router = useRouter();
  const qc = useQueryClient();
  return React.useCallback(
    async (orderId: string) => {
      try {
        const r = await api.post<{ added: number; skipped: string[] }>(`/orders/${orderId}/reorder`);
        await qc.invalidateQueries({ queryKey: ["cart"] });
        if (r.added === 0) return void toast.error("None of those items are available right now.");
        toast.success(r.skipped.length ? `Added ${r.added} item${r.added > 1 ? "s" : ""}. Unavailable: ${r.skipped.join(", ")}` : "Items added to your cart");
        router.push("/cart");
      } catch (e) {
        toast.error(errMsg(e));
      }
    },
    [router, qc],
  );
}
