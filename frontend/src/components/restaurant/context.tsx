"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Restaurant, User } from "@/lib/types";

export interface RestaurantMe {
  restaurant: Restaurant & {
    address_line: string; pincode: string; phone: string; email: string; owner_name: string; auto_accept: boolean; packaging_charge: number; commission_pct: number; status: "pending" | "approved" | "rejected" | "suspended";
    status_note: string | null; is_paused: boolean; pause_reason: string | null; fssai_no: string | null; gst_no: string | null; pan_no: string | null; bank_account_masked: string | null; bank_ifsc: string | null; bank_holder: string | null; state: string; reliability: number;
  };
  staff_role: "owner" | "manager" | "kitchen";
  user: User;
  counts: { new: number; preparing: number; ready: number };
  documents: { id: string; doc_type: string; original_name: string; status: string; uploaded_at: string }[];
  onboarding: { profile_complete: boolean; documents_uploaded: boolean; menu_ready: boolean };
}

const Ctx = React.createContext<{ me: RestaurantMe; can: { manage: boolean; owner: boolean; orders: boolean }; refetch: () => void } | null>(null);

export const RestaurantMeProvider = ({ me, refetch, children }: { me: RestaurantMe; refetch: () => void; children: React.ReactNode }) => {
  const can = React.useMemo(() => ({ manage: me.staff_role !== "kitchen", owner: me.staff_role === "owner", orders: me.restaurant.status === "approved" }), [me]);
  return <Ctx.Provider value={{ me, can, refetch }}>{children}</Ctx.Provider>;
};

export function useRestaurant() {
  const c = React.useContext(Ctx);
  if (!c) throw new Error("useRestaurant must be used inside the restaurant dashboard layout");
  return c;
}

export const useRestaurantMeQuery = (enabled: boolean) => useQuery({ queryKey: ["rp-me"], queryFn: () => api.get<RestaurantMe>("/restaurant-portal/me"), enabled, refetchInterval: 30_000 });

/** PUT /restaurant-portal/profile – used by both the profile and settings pages. Refreshes the shared "me" query on success. */
export function useSaveProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<{ restaurant: RestaurantMe["restaurant"] }>("/restaurant-portal/profile", body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["rp-me"] });
      qc.invalidateQueries({ queryKey: ["rp-menu"] });
    },
  });
}
