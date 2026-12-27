"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { BadgePercent, Info, Ticket } from "lucide-react";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { EmptyState, ErrorState } from "@/components/common/states";
import { CardSkeleton } from "@/components/customer/cards";
import { CouponTile, OfferTile } from "@/components/customer/offer-tile";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCart, useCartActions } from "@/lib/hooks";
import type { CouponCard, OfferCard } from "@/lib/types";

export default function OffersPage() {
  const { user } = useAuth();
  const router = useRouter();
  const cart = useCart();
  const actions = useCartActions();
  const [applying, setApplying] = React.useState<string | null>(null);
  const q = useQuery({ queryKey: ["offers", user?.id ?? "anon"], queryFn: () => api.get<{ offers: OfferCard[]; coupons: CouponCard[]; my_coupons: CouponCard[] }>("/offers") });

  async function apply(code: string) {
    if (!user) {
      toast.info("Log in and add items to use a coupon");
      return router.push("/login?next=/offers");
    }
    if (user.role !== "customer") return void toast.error("Coupons can be applied on customer accounts.");
    if (!cart.data?.quote.item_count) {
      toast.info("Add something to your cart first — then apply the code.");
      return router.push("/restaurants");
    }
    setApplying(code);
    try {
      await actions.applyCoupon(code);
      toast.success(`${code} applied`, { action: { label: "View cart", onClick: () => router.push("/cart") } });
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setApplying(null);
    }
  }

  return (
    <div>
      <PageHeader title="Offers & coupons" description="Offers apply automatically at checkout when you qualify. Coupons are codes you enter. Terms are always shown up front." />
      <div className="mb-6 flex items-start gap-2.5 rounded-xl border bg-primary-soft/60 p-3.5 text-sm">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <p>Only one restaurant offer applies per order — we pick the one that saves you the most. A coupon can be stacked on top when its terms allow. Your cart page shows exactly what was applied and why.</p>
      </div>
      {q.isLoading && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <CardSkeleton key={i} variant="dish" />)}</div>}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (
        <>
          {q.data.my_coupons.length > 0 && (
            <section className="mb-9">
              <SectionTitle title="Just for you" description="Personal coupons from FoodCoins rewards and challenges." />
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{q.data.my_coupons.map((c) => <CouponTile key={c.id} c={c} onApply={apply} applying={applying === c.code} />)}</div>
            </section>
          )}
          <section>
            <SectionTitle title={<span className="inline-flex items-center gap-2"><BadgePercent className="h-5 w-5 text-primary" /> Restaurant & platform offers</span>} />
            {q.data.offers.length ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{q.data.offers.map((o) => <div key={o.id} className="flex flex-col"><OfferTile offer={o} className="min-h-40" />{o.terms.length > 0 && <ul className="mt-2 grid gap-0.5 px-1 text-xs text-muted-foreground">{o.terms.slice(0, 4).map((t) => <li key={t}>• {t}</li>)}</ul>}</div>)}</div> : <EmptyState emoji="🎁" title="No offers right now" description="Check back soon — new offers land every week." />}
          </section>
          <section className="mt-10">
            <SectionTitle title={<span className="inline-flex items-center gap-2"><Ticket className="h-5 w-5 text-primary" /> Coupon codes</span>} description="Copy a code, or apply it straight to your cart." />
            {q.data.coupons.length ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{q.data.coupons.map((c) => <CouponTile key={c.id} c={c} onApply={apply} applying={applying === c.code} />)}</div> : <EmptyState emoji="🎟️" title="No public coupons" />}
          </section>
        </>
      )}
    </div>
  );
}
