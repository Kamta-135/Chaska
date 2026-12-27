"use client";
import * as React from "react";
import { useSearchParams } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { LifeBuoy, Phone, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { PageHeader } from "@/components/common/page-header";
import { SupportCentre } from "@/components/common/support-centre";
import { api, errMsg } from "@/lib/api";

function SosDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [msg, setMsg] = React.useState("");
  const [sent, setSent] = React.useState<string | null>(null);
  React.useEffect(() => { if (open) { setMsg(""); setSent(null); } }, [open]);
  const send = useMutation({
    mutationFn: async () => {
      // best effort: attach the last known position so the safety team can find you
      const pos = await new Promise<{ lat: number; lng: number } | undefined>((res) => {
        if (!navigator.geolocation) return res(undefined);
        navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res(undefined), { timeout: 3500, maximumAge: 60_000 });
      });
      return api.post<{ message: string }>("/delivery/sos", { message: msg.trim() || "I need urgent help.", ...pos });
    },
    onSuccess: (r) => setSent(r.message),
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !send.isPending && onClose()}>
      <DialogContent size="sm">
        {sent ? (
          <div className="grid gap-4 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-success-soft text-success"><ShieldAlert className="h-7 w-7" /></div>
            <DialogHeader className="text-center"><DialogTitle>Help is on the way</DialogTitle><DialogDescription>{sent}</DialogDescription></DialogHeader>
            <Button asChild variant="destructive" size="lg"><a href="tel:112"><Phone /> Call 112 now</a></Button>
            <Button variant="outline" onClick={onClose}>Close</Button>
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); send.mutate(); }} className="grid gap-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-destructive"><ShieldAlert className="h-5 w-5" /> Send SOS</DialogTitle>
              <DialogDescription>Our safety team is alerted immediately with your last location. <b>If you’re in immediate danger, call 112 first.</b></DialogDescription>
            </DialogHeader>
            <div className="grid gap-1.5">
              <label htmlFor="sos-msg" className="text-sm font-semibold">What’s happening? (optional)</label>
              <Textarea id="sos-msg" rows={3} maxLength={400} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="e.g. Accident on the way, customer is threatening me…" autoFocus />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={send.isPending}>Cancel</Button>
              <Button type="submit" variant="destructive" loading={send.isPending}>Send SOS</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Inner() {
  const sp = useSearchParams();
  const [sos, setSos] = React.useState(sp.get("sos") === "1");
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Help & safety" description="We’re with you on every ride." />
      <section className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-destructive/30 bg-destructive/5 p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-destructive text-destructive-foreground"><ShieldAlert className="h-5 w-5" /></span>
          <div><h2 className="font-display text-lg font-semibold">Emergency</h2><p className="text-sm text-muted-foreground">Accident, threat or feeling unsafe? Alert our safety team instantly. For immediate danger, call 112.</p></div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" asChild><a href="tel:112"><Phone /> 112</a></Button>
          <Button variant="destructive" onClick={() => setSos(true)}><ShieldAlert /> SOS</Button>
        </div>
      </section>
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-muted-foreground"><LifeBuoy className="h-4 w-4" /> Non-urgent issues — payouts, orders, your account</div>
      <SupportCentre role="delivery" presetOrder={sp.get("order") || undefined} autoOpen={sp.get("new") === "1"} />
      <SosDialog open={sos} onClose={() => setSos(false)} />
    </div>
  );
}

export default function DeliveryHelpPage() {
  return (
    <React.Suspense fallback={null}>
      <Inner />
    </React.Suspense>
  );
}
