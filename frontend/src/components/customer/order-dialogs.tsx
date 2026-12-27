"use client";
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Field } from "@/components/common/page-header";
import { ImageUpload } from "@/components/common/image-upload";
import { RatingInput } from "@/components/common/marks";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Order } from "@/lib/types";
import { inr } from "@/lib/utils";

export function ReviewDialog({ order, open, onOpenChange }: { order: Order; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const { refresh } = useAuth();
  const needDelivery = !!order.partner;
  const [r, setR] = React.useState({ overall: 0, food: 0, packaging: 0, restaurant: 0, delivery: 0 });
  const [comment, setComment] = React.useState("");
  const [imgs, setImgs] = React.useState<(string | null)[]>([null]);
  const [err, setErr] = React.useState<string | null>(null);
  const set = (k: keyof typeof r) => (v: number) => setR((s) => ({ ...s, [k]: v }));
  const m = useMutation({
    mutationFn: () => api.post<{ coins_earned: number }>(`/orders/${order.id}/review`, { overall: r.overall, food: r.food, packaging: r.packaging, restaurant: r.restaurant, delivery: needDelivery ? r.delivery : undefined, comment: comment.trim() || undefined, image_urls: imgs.filter(Boolean) }),
    onSuccess: (res) => {
      toast.success(res.coins_earned ? `Thanks for your review! +${res.coins_earned} FoodCoins` : "Thanks for your review!");
      qc.invalidateQueries({ queryKey: ["order", order.id] });
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["foodcoins"] });
      refresh().catch(() => undefined);
      onOpenChange(false);
    },
    onError: (e) => setErr(errMsg(e)),
  });
  const submit = () => {
    if (!r.overall || !r.food || !r.packaging || !r.restaurant || (needDelivery && !r.delivery)) return setErr("Please give a star rating for each row.");
    setErr(null);
    m.mutate();
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Rate your order</DialogTitle>
          <DialogDescription>{order.restaurant.name} · #{order.order_number}. Honest reviews help others — and earn you FoodCoins.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="grid gap-3 pb-2">
            <RatingInput label="Overall" size="lg" value={r.overall} onChange={set("overall")} />
            <RatingInput label="Food" value={r.food} onChange={set("food")} />
            <RatingInput label="Packaging" value={r.packaging} onChange={set("packaging")} />
            <RatingInput label="Restaurant" value={r.restaurant} onChange={set("restaurant")} />
            {needDelivery && <RatingInput label="Delivery" value={r.delivery} onChange={set("delivery")} />}
            <Field label="Your review" htmlFor="rv-comment" hint={`${comment.length}/1000`}>
              <Textarea id="rv-comment" value={comment} onChange={(e) => setComment(e.target.value.slice(0, 1000))} placeholder="What did you love? What could be better?" />
            </Field>
            <div>
              <p className="mb-1.5 text-sm font-semibold">Photos <span className="font-normal text-muted-foreground">(up to 3 · earns bonus coins)</span></p>
              <div className="flex flex-wrap gap-3">
                {imgs.map((u, i) => (
                  <ImageUpload key={i} value={u} purpose="review" label="Add photo" onChange={(url) => setImgs((cur) => { const n = [...cur]; n[i] = url; const filled = n.filter(Boolean); return filled.length < 3 ? [...filled, null] : filled; })} />
                ))}
              </div>
            </div>
            {err && <p role="alert" className="text-sm font-medium text-destructive">{err}</p>}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Not now</Button>
          <Button loading={m.isPending} onClick={submit}>Submit review</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RefundDialog({ order, open, onOpenChange }: { order: Order; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => api.post("/orders/" + order.id + "/refund-request", { reason: reason.trim(), amount: amount ? Number(amount) : undefined }),
    onSuccess: () => {
      toast.success("Refund requested. We'll review it within 24 hours.");
      qc.invalidateQueries({ queryKey: ["order", order.id] });
      qc.invalidateQueries({ queryKey: ["refunds"] });
      onOpenChange(false);
    },
    onError: (e) => setErr(errMsg(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Request a refund</DialogTitle>
          <DialogDescription>Order #{order.order_number} · paid {inr(order.total)}. Tell us what went wrong — a real person reviews every request.</DialogDescription>
        </DialogHeader>
        <Field label="What happened?" htmlFor="rf-reason" required error={err && reason.trim().length < 5 ? err : null}>
          <Textarea id="rf-reason" value={reason} onChange={(e) => setReason(e.target.value.slice(0, 300))} placeholder="e.g. An item was missing, food arrived cold…" />
        </Field>
        <Field label="Amount (optional)" htmlFor="rf-amount" hint={`Leave empty for the full ${inr(order.total)}.`}>
          <Input id="rf-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} placeholder={String(order.total)} />
        </Field>
        {err && reason.trim().length >= 5 && <p role="alert" className="text-sm font-medium text-destructive">{err}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button loading={m.isPending} onClick={() => { if (reason.trim().length < 5) return setErr("Please add a few words about the problem."); setErr(null); m.mutate(); }}>Submit request</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
