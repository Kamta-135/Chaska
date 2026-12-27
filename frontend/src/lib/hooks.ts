"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { api, ApiError, errMsg } from "./api";
import { useAuth } from "./auth";
import { useLocation } from "./location";
import type { CartResponse, PublicConfig } from "./types";

export function useConfig() {
  return useQuery({ queryKey: ["config"], queryFn: () => api.get<PublicConfig>("/meta/config"), staleTime: 10 * 60_000, retry: 1 });
}

export const isCustomer = (role?: string | null) => role === "customer";

export function useCart() {
  const { user } = useAuth();
  const { loc } = useLocation();
  return useQuery({
    queryKey: ["cart", loc.addressId || `${loc.lat.toFixed(4)},${loc.lng.toFixed(4)}`],
    queryFn: () => api.get<CartResponse>("/cart", loc.addressId ? { address_id: loc.addressId } : { lat: loc.lat, lng: loc.lng }),
    enabled: !!user && user.role === "customer",
    staleTime: 15_000,
  });
}

export interface AddInput { food_item_id: string; quantity?: number; variant_id?: string | null; addon_ids?: string[]; spice_level?: number | null; instructions?: string | null; replace?: boolean }

export function useCartActions() {
  const qc = useQueryClient();
  const { loc } = useLocation();
  const loc_q = loc.addressId ? { address_id: loc.addressId } : { lat: loc.lat, lng: loc.lng };
  const set = (r: CartResponse) => qc.setQueryData(["cart", loc.addressId || `${loc.lat.toFixed(4)},${loc.lng.toFixed(4)}`], r);
  const refetch = () => qc.invalidateQueries({ queryKey: ["cart"] });
  return {
    add: async (v: AddInput) => set(await api.post<CartResponse>("/cart/items", v, loc_q)),
    setQty: async (lineId: string, quantity: number) => set(await api.patch<CartResponse>(`/cart/items/${lineId}`, { quantity }, loc_q)),
    patchLine: async (lineId: string, body: { quantity?: number; variant_id?: string | null; addon_ids?: string[]; spice_level?: number | null; instructions?: string | null }) => set(await api.patch<CartResponse>(`/cart/items/${lineId}`, body, loc_q)),
    remove: async (lineId: string) => set(await api.del<CartResponse>(`/cart/items/${lineId}`, loc_q)),
    clear: async () => {
      await api.del("/cart");
      refetch();
    },
    applyCoupon: async (code: string) => set(await api.post<CartResponse>("/cart/coupon", { code }, loc_q)),
    removeCoupon: async () => set(await api.del<CartResponse>("/cart/coupon", loc_q)),
    setMeta: async (meta: { tip?: number | null; instructions?: string | null; coins?: number | null }) => set(await api.put<CartResponse>("/cart/meta", meta, loc_q)),
    refetch,
  };
}

export function useFavoriteIds() {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: ["favorite-ids"],
    queryFn: () => api.get<{ restaurant: string[]; dish: string[]; cuisine: string[] }>("/me/favorites/ids"),
    enabled: user?.role === "customer",
    staleTime: 60_000,
  });
  return q.data ?? { restaurant: [], dish: [], cuisine: [] };
}

export function useToggleFavorite() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (v: { kind: "restaurant" | "dish" | "cuisine"; ref: string; on: boolean }) => {
      if (!user) throw new ApiError(401, "login_required", "Sign in to save favourites.");
      if (v.on) await api.post("/me/favorites", { kind: v.kind, ref: v.ref });
      else await api.del("/me/favorites", { kind: v.kind, ref: v.ref });
    },
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ["favorite-ids"] });
      const prev = qc.getQueryData<any>(["favorite-ids"]);
      qc.setQueryData(["favorite-ids"], (old: any) => {
        const cur = old ?? { restaurant: [], dish: [], cuisine: [] };
        const list: string[] = cur[v.kind] ?? [];
        return { ...cur, [v.kind]: v.on ? [...new Set([...list, v.ref])] : list.filter((x) => x !== v.ref) };
      });
      return { prev };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["favorite-ids"], ctx.prev);
      toast.error(errMsg(e));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["favorite-ids"] });
      qc.invalidateQueries({ queryKey: ["favorites"] });
    },
  });
}

export function useUnread() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ["unread"], queryFn: () => api.get<{ unread: number }>("/me/notifications/unread-count"), enabled: !!user, refetchInterval: 60_000, staleTime: 20_000 });
  return q.data?.unread ?? 0;
}

/** Ticks every `ms` – handy for countdowns / relative times. */
export function useNow(ms = 1000) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function useLocalStorage<T>(key: string, initial: T) {
  const [v, setV] = React.useState<T>(initial);
  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) setV(JSON.parse(raw));
    } catch {
      /* ignore */
    }
  }, [key]);
  const set = React.useCallback(
    (next: T | ((p: T) => T)) => {
      setV((prev) => {
        const val = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        try {
          window.localStorage.setItem(key, JSON.stringify(val));
        } catch {
          /* ignore */
        }
        return val;
      });
    },
    [key],
  );
  return [v, set] as const;
}

export function useMediaQuery(q: string) {
  const [m, setM] = React.useState(false);
  React.useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return m;
}

/** URL-synced filter state: read params, and patch them (undefined/""/false removes a key). Uses replace() so Back isn't polluted. */
export function useUrlParams() {
  const sp = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const get = React.useCallback((k: string) => sp.get(k) ?? "", [sp]);
  const patch = React.useCallback(
    (p: Record<string, string | number | boolean | string[] | null | undefined>) => {
      const next = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(p)) {
        next.delete(k);
        if (Array.isArray(v)) v.forEach((x) => next.append(k, x));
        else if (!(v === undefined || v === null || v === "" || v === false)) next.set(k, String(v));
      }
      const s = next.toString();
      router.replace(s ? `${path}?${s}` : path, { scroll: false });
    },
    [sp, router, path],
  );
  const clear = React.useCallback((keep: string[] = []) => {
    const next = new URLSearchParams();
    keep.forEach((k) => sp.getAll(k).forEach((v) => next.append(k, v)));
    const s = next.toString();
    router.replace(s ? `${path}?${s}` : path, { scroll: false });
  }, [sp, router, path]);
  return { sp, get, patch, clear };
}

/** Cuisine names present on the platform (for filter chips). */
export function useCuisines() {
  return useQuery({
    queryKey: ["cuisines"],
    queryFn: async () => {
      const r = await api.get<{ items: { cuisines: string[] }[] }>("/restaurants", { page_size: 100 });
      const count = new Map<string, number>();
      r.items.forEach((x) => x.cuisines.forEach((c) => count.set(c, (count.get(c) ?? 0) + 1)));
      return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
    },
    staleTime: 30 * 60_000,
  });
}
