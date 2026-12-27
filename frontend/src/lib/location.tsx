"use client";

import * as React from "react";
import { LOCATION_KEY } from "./config";

export interface Loc { lat: number; lng: number; label: string; city?: string; addressId?: string | null }
const DEFAULT: Loc = { lat: 22.7533, lng: 75.8937, label: "Vijay Nagar", city: "Indore", addressId: null };

interface LocState {
  loc: Loc;
  setLoc: (l: Loc) => void;
  detect: () => Promise<Loc>;
  pickerOpen: boolean;
  openPicker: (v?: boolean) => void;
  /** lat/lng query params to append to API calls */
  q: { lat: number; lng: number };
}
const Ctx = React.createContext<LocState | null>(null);

export function LocationProvider({ children }: { children: React.ReactNode }) {
  const [loc, setLocState] = React.useState<Loc>(DEFAULT);
  const [pickerOpen, setPickerOpen] = React.useState(false);

  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(LOCATION_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (typeof p?.lat === "number" && typeof p?.lng === "number") setLocState({ ...DEFAULT, ...p });
      }
    } catch {
      /* ignore */
    }
  }, []);

  const setLoc = React.useCallback((l: Loc) => {
    setLocState(l);
    try {
      window.localStorage.setItem(LOCATION_KEY, JSON.stringify(l));
    } catch {
      /* ignore */
    }
  }, []);

  const detect = React.useCallback(
    () =>
      new Promise<Loc>((resolve, reject) => {
        if (!("geolocation" in navigator)) return reject(new Error("Location isn't supported on this device."));
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            const { latitude: lat, longitude: lng } = pos.coords;
            let label = "Current location", city = DEFAULT.city;
            try {
              const { api } = await import("./api");
              const r = await api.get<any>("/maps/reverse", { lat, lng });
              label = r.name || label;
              city = r.city || city;
            } catch {
              /* label stays generic */
            }
            const l = { lat, lng, label, city, addressId: null };
            setLoc(l);
            resolve(l);
          },
          (err) => reject(new Error(err.code === 1 ? "Location permission was denied. You can search for your area instead." : "We couldn't detect your location.")),
          { enableHighAccuracy: false, timeout: 9000, maximumAge: 300000 },
        );
      }),
    [setLoc],
  );

  const value = React.useMemo<LocState>(() => ({ loc, setLoc, detect, pickerOpen, openPicker: (v = true) => setPickerOpen(v), q: { lat: loc.lat, lng: loc.lng } }), [loc, setLoc, detect, pickerOpen]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLocation() {
  const c = React.useContext(Ctx);
  if (!c) throw new Error("useLocation must be used inside <LocationProvider>");
  return c;
}
