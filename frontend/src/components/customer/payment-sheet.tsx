"use client";
import * as React from "react";
import { CheckCircle2, CreditCard, Landmark, ShieldCheck, Smartphone, Wallet, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, errMsg } from "@/lib/api";
import { inr } from "@/lib/utils";

export interface OnlinePaymentInfo {
  kind: "online";
  provider: "mock" | "razorpay";
  payment: { id: string };
  amount: number;
  currency: string;
  key_id: string | null;
  provider_order_id: string;
  prefill_method?: string;
}
export interface PaymentResult { ok: boolean; message: string; order?: any; payment?: any }

declare global {
  interface Window {
    Razorpay?: new (o: any) => { open: () => void; on: (ev: string, cb: (r: any) => void) => void };
  }
}

function loadRazorpay(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((res) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.async = true;
    s.onload = () => res(true);
    s.onerror = () => res(false);
    document.body.appendChild(s);
  });
}

const METHOD = {
  upi: { label: "UPI", icon: Smartphone },
  card: { label: "Credit / debit card", icon: CreditCard },
  netbanking: { label: "Net banking", icon: Landmark },
  wallet: { label: "Wallet", icon: Wallet },
} as const;

/**
 * Handles the online payment step for both providers.
 * - razorpay: opens Razorpay Checkout (loaded on demand), then verifies the signature on the server.
 * - mock (DEMO_MODE only): a clearly-labelled simulated gateway so the full order flow can be tried without real money.
 */
export function PaymentSheet({ info, open, onClose, onResult, prefill, description }: { info: OnlinePaymentInfo | null; open: boolean; onClose: () => void; onResult: (r: PaymentResult) => void; prefill?: { name?: string; email?: string; contact?: string }; description?: string }) {
  const [busy, setBusy] = React.useState<"success" | "failed" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const launched = React.useRef<string | null>(null);

  const verify = React.useCallback(
    async (payload: Record<string, unknown>) => {
      try {
        const r = await api.post<PaymentResult>("/payments/verify", { payment_id: info?.payment.id, ...payload });
        onResult(r);
      } catch (e) {
        onResult({ ok: false, message: errMsg(e) });
      }
    },
    [info?.payment.id, onResult],
  );

  // Razorpay: launch checkout as soon as the sheet "opens"
  React.useEffect(() => {
    if (!open || !info || info.provider !== "razorpay" || launched.current === info.provider_order_id) return;
    launched.current = info.provider_order_id;
    (async () => {
      const ok = await loadRazorpay();
      if (!ok || !window.Razorpay) return onResult({ ok: false, message: "Couldn't load the payment window. Check your connection and retry." });
      const rzp = new window.Razorpay({
        key: info.key_id,
        amount: Math.round(info.amount * 100),
        currency: info.currency,
        order_id: info.provider_order_id,
        name: "Chaska",
        description: description || "Food order",
        prefill,
        theme: { color: "#5b2a9e" },
        method: info.prefill_method ? { [info.prefill_method]: true } : undefined,
        modal: { ondismiss: () => onResult({ ok: false, message: "Payment cancelled. You can retry from your order." }) },
        handler: (r: any) => verify({ razorpay_payment_id: r.razorpay_payment_id, razorpay_signature: r.razorpay_signature, provider_order_id: r.razorpay_order_id }),
      });
      rzp.on("payment.failed", (r: any) => onResult({ ok: false, message: r?.error?.description || "Payment failed. Please try another method." }));
      rzp.open();
    })();
  }, [open, info, prefill, description, onResult, verify]);

  if (!info || info.provider === "razorpay") return null;
  const m = METHOD[(info.prefill_method as keyof typeof METHOD) || "upi"] ?? METHOD.upi;

  const run = async (outcome: "success" | "failed") => {
    setBusy(outcome);
    setError(null);
    try {
      await verify({ outcome, reason: outcome === "failed" ? "Simulated failure" : undefined });
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && (onClose(), onResult({ ok: false, message: "Payment cancelled. Your order is saved — you can pay from the order page." }))}>
      <DialogContent size="sm">
        <DialogHeader>
          <div className="mb-1 inline-flex w-fit items-center gap-1.5 rounded-full bg-mango-soft px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-warning">
            <ShieldCheck className="h-3.5 w-3.5" /> Demo gateway · no real money moves
          </div>
          <DialogTitle>Pay {inr(info.amount, { always2: true })}</DialogTitle>
          <DialogDescription>Simulated checkout for testing the order flow. In production this step is Razorpay.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-3 rounded-xl border bg-muted/40 p-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary-soft text-primary">
            <m.icon className="h-5 w-5" />
          </span>
          <div className="text-sm">
            <p className="font-bold">{m.label}</p>
            <p className="text-xs text-muted-foreground">Reference {info.provider_order_id}</p>
          </div>
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" loading={busy === "failed"} disabled={!!busy} onClick={() => run("failed")}>
            <XCircle /> Simulate failure
          </Button>
          <Button variant="success" loading={busy === "success"} disabled={!!busy} onClick={() => run("success")}>
            <CheckCircle2 /> Pay {inr(info.amount)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
