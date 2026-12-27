"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ArrowDownLeft, ArrowUpRight, Check, Copy, Gift, Share2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/common/confirm";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { Pager } from "@/components/common/pager";
import { EmptyState, ErrorState } from "@/components/common/states";
import { CouponTile } from "@/components/customer/offer-tile";
import { Protected } from "@/components/customer/protected";
import { api, errMsg } from "@/lib/api";
import { useCartActions } from "@/lib/hooks";
import type { CouponCard, FoodCoins } from "@/lib/types";
import { cn, formatDate, humanize, inr } from "@/lib/utils";

const BONUS_LABEL: Record<string, string> = { review: "Write a review", photo_review: "Add a photo to your review", referral: "Friend joins with your code", group_organizer: "Organise a group order", group_member: "Join a group order", first_order: "Your first order" };

function ReferralCard({ code }: { code: string }) {
  const [copied, setCopied] = React.useState(false);
  const link = typeof window !== "undefined" ? `${window.location.origin}/signup?ref=${encodeURIComponent(code)}` : `/signup?ref=${code}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); toast.success("Invite link copied"); setTimeout(() => setCopied(false), 1800); } catch { toast.info(`Share your code: ${code}`); }
  };
  const share = async () => {
    const text = `Join me on Chaska — use my code ${code} and we both earn FoodCoins.`;
    if (typeof navigator !== "undefined" && "share" in navigator) { try { await navigator.share({ title: "Chaska", text, url: link }); return; } catch { /* dismissed */ } }
    await copy();
  };
  return (
    <section aria-label="Invite friends" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-card p-5">
      <div>
        <h3 className="flex items-center gap-2 font-bold"><Gift className="h-5 w-5 text-primary" /> Invite friends, earn FoodCoins</h3>
        <p className="text-sm text-muted-foreground">You earn bonus coins when a friend signs up with your code and completes an order.</p>
        <p className="mt-2 inline-block rounded-lg border-2 border-dashed border-primary/50 bg-primary-soft px-3 py-1 font-mono text-sm font-bold tracking-widest text-primary">{code}</p>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" onClick={copy}>{copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy link"}</Button>
        <Button onClick={share}><Share2 /> Share</Button>
      </div>
    </section>
  );
}

function CoinsInner() {
  const qc = useQueryClient();
  const router = useRouter();
  const confirm = useConfirm();
  const cart = useCartActions();
  const [page, setPage] = React.useState(1);
  const q = useQuery({ queryKey: ["foodcoins", page], queryFn: () => api.get<FoodCoins>("/me/foodcoins", { page, page_size: 10 }), placeholderData: (p) => p });
  const coupons = useQuery({ queryKey: ["my-coupons"], queryFn: () => api.get<{ items: (CouponCard & { used: boolean; expired: boolean })[] }>("/me/coupons") });
  const [applying, setApplying] = React.useState<string | null>(null);

  const redeem = useMutation({
    mutationFn: (id: string) => api.post<{ coupon: { code: string; title: string }; balance: number }>("/me/foodcoins/redeem", { reward_id: id }),
    onSuccess: (r) => {
      toast.success(`Redeemed! Your coupon ${r.coupon.code} is ready.`);
      qc.invalidateQueries({ queryKey: ["foodcoins"] });
      qc.invalidateQueries({ queryKey: ["my-coupons"] });
      qc.invalidateQueries({ queryKey: ["profile"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const d = q.data;
  const onRedeem = async (r: FoodCoins["rewards"][number]) => {
    const { ok } = await confirm({ title: `Redeem ${r.title}?`, description: `${r.cost} FoodCoins will be spent and a single-use coupon added to your wallet.`, confirmLabel: `Spend ${r.cost} coins` });
    if (ok) redeem.mutate(r.id);
  };
  const apply = async (code: string) => {
    setApplying(code);
    try { await cart.applyCoupon(code); toast.success(`${code} applied to your cart`); router.push("/cart"); } catch (e) { toast.error(errMsg(e)); } finally { setApplying(null); }
  };
  const usable = (coupons.data?.items ?? []).filter((c) => !c.used && !c.expired);

  return (
    <div>
      <PageHeader title="FoodCoins" description="Earn coins on every order and spend them on savings. Coins never touch the price you see — you choose when to use them." actions={<Button asChild variant="soft"><Link href="/food-passport"><Sparkles /> Food Passport</Link></Button>} />
      {q.isLoading && <div className="skeleton h-40 rounded-3xl" />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {d && (
        <div className="grid gap-8">
          <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} aria-label="Balance" className="relative overflow-hidden rounded-3xl bg-[linear-gradient(135deg,hsl(var(--primary)),hsl(var(--mango)))] p-6 text-primary-foreground shadow-lift sm:p-8">
            <div aria-hidden className="pointer-events-none absolute -right-6 -top-6 text-[8rem] opacity-20">🪙</div>
            <p className="text-xs font-bold uppercase tracking-widest opacity-90">Your balance</p>
            <p className="mt-1 font-display text-5xl font-semibold tabular-nums sm:text-6xl">{d.balance.toLocaleString("en-IN")} <span className="text-xl font-medium opacity-90">coins</span></p>
            <p className="mt-1 text-sm opacity-95">Worth {inr(d.value_inr, { always2: d.value_inr % 1 !== 0 })} · 1 coin = {inr(d.coin_value, { always2: true })}</p>
            <dl className="mt-5 grid max-w-md grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-white/15 p-3"><dt className="text-xs opacity-90">Lifetime earned</dt><dd className="font-bold tabular-nums">{d.lifetime_earned.toLocaleString("en-IN")}</dd></div>
              <div className="rounded-xl bg-white/15 p-3"><dt className="text-xs opacity-90">Lifetime redeemed</dt><dd className="font-bold tabular-nums">{d.lifetime_redeemed.toLocaleString("en-IN")}</dd></div>
            </dl>
          </motion.section>

          <section aria-labelledby="rewards">
            <SectionTitle title={<span id="rewards">Redeem rewards</span>} description="Swap coins for a coupon. You can also use coins directly at checkout." />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {d.rewards.map((r) => {
                const can = d.balance >= r.cost;
                return (
                  <article key={r.id} className={cn("flex flex-col rounded-2xl border bg-card p-4", !can && "opacity-80")}>
                    <span className="text-3xl" aria-hidden>{r.icon}</span>
                    <h3 className="mt-2 font-bold">{r.title}</h3>
                    <p className="text-xs text-muted-foreground">{r.description}</p>
                    <div className="mt-auto pt-4">
                      <Button className="w-full" variant={can ? "default" : "outline"} disabled={!can} loading={redeem.isPending && redeem.variables === r.id} onClick={() => onRedeem(r)}>
                        {can ? `Redeem · ${r.cost} coins` : `Need ${r.cost - d.balance} more`}
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section aria-labelledby="wallet-coupons">
            <SectionTitle title={<span id="wallet-coupons">Your coupons</span>} description="Redeemed and gifted coupons that are ready to use." />
            {coupons.isLoading && <div className="skeleton h-32 rounded-2xl" />}
            {coupons.data && usable.length === 0 && <EmptyState emoji="🎟️" title="No coupons right now" description="Redeem a reward above or check current offers." action={{ label: "See offers", href: "/offers" }} className="py-8" />}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{usable.map((c) => <CouponTile key={c.id} c={c} onApply={apply} applying={applying === c.code} />)}</div>
          </section>

          <section aria-labelledby="earn" className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border bg-card p-5">
              <SectionTitle title={<span id="earn">How to earn</span>} />
              <p className="mb-3 text-sm text-muted-foreground">{d.rules.earn}</p>
              <ul className="grid gap-2 text-sm">
                {Object.entries(d.rules.bonuses).map(([k, v]) => (
                  <li key={k} className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2"><span>{BONUS_LABEL[k] ?? humanize(k)}</span><span className="font-bold text-primary">+{v}</span></li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-muted-foreground">{d.rules.redeem}</p>
            </div>
            {d.referral_code ? <ReferralCard code={d.referral_code} /> : null}
          </section>

          <section aria-labelledby="history">
            <SectionTitle title={<span id="history">Coin history</span>} />
            {d.transactions.items.length === 0 ? (
              <EmptyState emoji="🪙" title="No activity yet" description="Place your first order to start earning." action={{ label: "Order now", href: "/home" }} className="py-8" />
            ) : (
              <>
                <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
                  {d.transactions.items.map((t) => (
                    <li key={t.id} className="flex items-center gap-3 p-3.5">
                      <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full", t.amount >= 0 ? "bg-success-soft text-success" : "bg-destructive/10 text-destructive")}>{t.amount >= 0 ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{t.description || humanize(t.reason)}</p>
                        <p className="text-xs text-muted-foreground">{formatDate(t.created_at, true)} · Balance {t.balance_after}</p>
                      </div>
                      <span className={cn("font-bold tabular-nums", t.amount >= 0 ? "text-success" : "text-destructive")}>{t.amount >= 0 ? "+" : "−"}{Math.abs(t.amount)}</span>
                    </li>
                  ))}
                </ul>
                <Pager className="mt-4" page={d.transactions.page} pageSize={d.transactions.page_size} total={d.transactions.total} onPage={setPage} />
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

export default function FoodCoinsPage() {
  return (
    <Protected>
      <CoinsInner />
    </Protected>
  );
}
