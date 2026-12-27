"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/api";
import { useConfig, useLocalStorage } from "@/lib/hooks";

export interface Partner {
  id: string; name: string; email: string; phone: string; avatar_url: string | null; city: string | null; vehicle_type: "bike" | "scooter" | "bicycle" | "ev"; vehicle_number: string | null;
  licence_no: string | null; licence_verified: boolean; id_type: string | null; id_number_masked: string | null; id_verified: boolean; bank_account_masked: string | null; bank_ifsc: string | null; upi_id: string | null;
  status: "pending" | "approved" | "rejected" | "suspended"; status_note: string | null; is_online: boolean; rating: number; rating_count: number; total_deliveries: number; total_distance_km: number;
  wallet_balance: number; min_withdrawal: number; joined_at: string;
}
export interface DeliveryMe {
  partner: Partner;
  today: { deliveries: number; earnings: number; incentive_target: number; incentive_amount: number; incentive_remaining: number };
  has_active: boolean;
  pending_requests: number;
}
export interface Assignment {
  id: string; status: string; order_id: string; order_number: string; order_status: string; item_count: number; items: { name: string; quantity: number; is_veg: boolean }[];
  restaurant: { name: string; emoji: string; area: string; address: string; lat: number; lng: number; phone: string };
  drop: { name: string; phone: string; address: string; lat: number; lng: number; instructions: string | null };
  pickup_distance_km: number; drop_distance_km: number; earning: number; bonus: number; tip: number; incentive: number; total_earning: number; payment_method: string; cash_to_collect: number;
  prep_remaining_min: number; expires_in_sec: number | null; offered_at: string; delivered_at: string | null; eta_min: number | null;
  steps?: { key: string; label: string; done: boolean }[]; next_step?: string; order_ready?: boolean; otp_attempts_left?: number;
}

const Ctx = React.createContext<{ me: DeliveryMe; approved: boolean; refetch: () => void; goOnline: (on: boolean, shareLocation?: boolean) => Promise<void>; toggling: boolean } | null>(null);

export const useDeliveryMeQuery = (enabled: boolean) => useQuery({ queryKey: ["dp", "me"], queryFn: () => api.get<DeliveryMe>("/delivery/me"), enabled, refetchInterval: 20_000 });

export function DeliveryMeProvider({ me, refetch, children }: { me: DeliveryMe; refetch: () => void; children: React.ReactNode }) {
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: (v: { online: boolean; lat?: number; lng?: number }) => api.post("/delivery/online", v),
    onSuccess: (_d, v) => {
      toast.success(v.online ? "You’re online — requests will start coming in." : "You’re offline.");
      qc.invalidateQueries({ queryKey: ["dp"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const goOnline = React.useCallback(
    async (on: boolean, shareLocation = false) => {
      // best effort: include a fresh GPS fix when going online so dispatch picks the nearest partner
      let pos: { lat: number; lng: number } | undefined;
      if (on && typeof navigator !== "undefined" && navigator.geolocation && shareLocation) {
        pos = await new Promise((res) => navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res(undefined), { timeout: 4000, maximumAge: 60_000 }));
      }
      await toggle.mutateAsync({ online: on, ...pos }).catch(() => undefined);
    },
    [toggle],
  );
  const value = React.useMemo(() => ({ me, approved: me.partner.status === "approved", refetch, goOnline, toggling: toggle.isPending }), [me, refetch, goOnline, toggle.isPending]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDelivery() {
  const c = React.useContext(Ctx);
  if (!c) throw new Error("useDelivery must be used inside the delivery layout");
  return c;
}

/** Whether this partner streams GPS. Default: on in production, off in DEMO_MODE (seeded partners live in Indore – a real fix from elsewhere would break the demo maps). */
export function useShareLocationPref() {
  const cfg = useConfig();
  const demo = !!cfg.data?.demo_mode;
  const [pref, setPref] = useLocalStorage<"on" | "off" | "">("kh-share-loc", "");
  const share = pref ? pref === "on" : !demo;
  return { share, demo, setShare: (v: boolean) => setPref(v ? "on" : "off") };
}

/** Streams the partner's GPS position to the API (at most every 20 s) while they're online and sharing is on. Mounted once, in the layout. */
export function useLiveLocation(online: boolean) {
  const { share } = useShareLocationPref();
  const last = React.useRef(0);
  React.useEffect(() => {
    if (!online || !share || typeof navigator === "undefined" || !navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        const now = Date.now();
        if (now - last.current < 20_000) return;
        last.current = now;
        api.post("/delivery/location", { lat: p.coords.latitude, lng: p.coords.longitude }).catch(() => undefined);
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [online, share]);
}
