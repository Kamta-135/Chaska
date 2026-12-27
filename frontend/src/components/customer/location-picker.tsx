"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Briefcase, Crosshair, Home, MapPin, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useDebounced } from "@/lib/hooks";
import { useLocation } from "@/lib/location";
import type { Address } from "@/lib/types";

interface Place { name: string; lat: number; lng: number; city?: string; state?: string; pincode?: string }

export function LocationPicker() {
  const { pickerOpen, openPicker, setLoc, detect, loc } = useLocation();
  const { user } = useAuth();
  const [q, setQ] = React.useState("");
  const dq = useDebounced(q.trim(), 250);
  const [detecting, setDetecting] = React.useState(false);

  const places = useQuery({ queryKey: ["places", dq], queryFn: () => api.get<{ items: Place[] }>("/maps/autocomplete", { q: dq }), enabled: pickerOpen && dq.length >= 2, staleTime: 5 * 60_000 });
  const saved = useQuery({ queryKey: ["addresses"], queryFn: () => api.get<{ items: Address[] }>("/me/addresses"), enabled: pickerOpen && user?.role === "customer" });

  const choose = (l: { lat: number; lng: number; label: string; city?: string; addressId?: string | null }) => {
    setLoc({ ...l, addressId: l.addressId ?? null });
    openPicker(false);
    setQ("");
    toast.success(`Delivering to ${l.label}`);
  };

  return (
    <Dialog open={pickerOpen} onOpenChange={(o) => openPicker(o)}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Where should we deliver?</DialogTitle>
          <DialogDescription>Restaurants, delivery fees and ETAs are calculated from this spot.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search area, landmark or street" className="pl-9" aria-label="Search your area" autoFocus />
        </div>
        <Button
          variant="soft"
          loading={detecting}
          onClick={async () => {
            setDetecting(true);
            try {
              const l = await detect();
              openPicker(false);
              toast.success(`Delivering to ${l.label}`);
            } catch (e) {
              toast.error(errMsg(e));
            } finally {
              setDetecting(false);
            }
          }}
        >
          <Crosshair /> Use my current location
        </Button>

        <div className="-mx-1 grid max-h-[46dvh] gap-1 overflow-y-auto px-1">
          {dq.length >= 2 && (
            <>
              <p className="px-1 pt-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">Search results</p>
              {places.isLoading && <p className="px-2 py-3 text-sm text-muted-foreground">Searching…</p>}
              {places.error && <p role="alert" className="px-2 py-3 text-sm text-destructive">{errMsg(places.error)}</p>}
              {places.data?.items.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">No matches. Try a nearby landmark.</p>}
              {places.data?.items.map((p, i) => (
                <button key={i} onClick={() => choose({ lat: p.lat, lng: p.lng, label: p.name, city: p.city })} className="flex items-start gap-3 rounded-xl p-2.5 text-left transition hover:bg-accent">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <span className="text-sm">
                    <span className="font-semibold">{p.name}</span>
                    <span className="block text-xs text-muted-foreground">{[p.city, p.state, p.pincode].filter(Boolean).join(", ")}</span>
                  </span>
                </button>
              ))}
            </>
          )}
          {saved.data && saved.data.items.length > 0 && (
            <>
              <p className="px-1 pt-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">Saved addresses</p>
              {saved.data.items.map((a) => {
                const Icon = a.label === "home" ? Home : a.label === "work" ? Briefcase : MapPin;
                const active = loc.addressId === a.id;
                return (
                  <button key={a.id} onClick={() => choose({ lat: a.lat, lng: a.lng, label: a.area || a.line1, city: a.city, addressId: a.id })} className={`flex items-start gap-3 rounded-xl p-2.5 text-left transition hover:bg-accent ${active ? "bg-primary-soft" : ""}`}>
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span className="text-sm">
                      <span className="font-semibold capitalize">{a.label}</span>
                      <span className="block text-xs text-muted-foreground">{[a.line1, a.area, a.city].filter(Boolean).join(", ")}</span>
                    </span>
                  </button>
                );
              })}
            </>
          )}
          {!user && dq.length < 2 && <p className="px-2 py-2 text-xs text-muted-foreground">Sign in to pick from your saved addresses.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
