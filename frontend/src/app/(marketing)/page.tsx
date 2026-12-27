import type { Metadata } from "next";
import Link from "next/link";
import { Bike, ChefHat } from "lucide-react";
import { APP_NAME, TAGLINE } from "@/lib/config";
import { absoluteUrl, jsonLd } from "@/lib/seo";
import { Hero } from "./hero";

export const metadata: Metadata = {
  title: { absolute: `${APP_NAME} — ${TAGLINE}` },
  description: "Order what you crave, within the budget you set. Chaska shows the exact total payable, splits group orders fairly, and rewards every meal with FoodCoins.",
  alternates: { canonical: "/" },
};

export default function LandingPage() {
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Organization", name: APP_NAME, url: absoluteUrl("/"), logo: absoluteUrl("/icons/icon-512.png"), slogan: TAGLINE },
      { "@type": "WebSite", name: APP_NAME, url: absoluteUrl("/"), potentialAction: { "@type": "SearchAction", target: absoluteUrl("/search?q={search_term_string}"), "query-input": "required name=search_term_string" } },
    ],
  };
  return (
    <div className="grid grid-cols-1 gap-16 pb-10 sm:gap-20">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(ld) }} />
      <Hero />

      <section aria-labelledby="partners-h" className="grid gap-4 md:grid-cols-2">
        <h2 id="partners-h" className="sr-only">Partner with Chaska</h2>
        <article className="flex flex-col rounded-3xl bg-foreground p-6 text-background sm:p-8">
          <ChefHat className="h-8 w-8 text-mango" />
          <h3 className="mt-3 font-display text-2xl font-semibold">Run a kitchen? Sell on Chaska.</h3>
          <p className="mt-1.5 flex-1 text-sm opacity-80">Manage orders on a live board, control your menu and stock, create your own offers and see what your customers love — with fair, transparent commissions.</p>
          <Link href="/signup?role=restaurant" className="mt-5 inline-flex h-11 w-fit items-center rounded-lg bg-mango px-5 text-sm font-bold text-mango-foreground hover:brightness-105">Become a restaurant partner</Link>
        </article>
        <article className="flex flex-col rounded-3xl border bg-card p-6 sm:p-8">
          <Bike className="h-8 w-8 text-primary" />
          <h3 className="mt-3 font-display text-2xl font-semibold">Ride with Chaska.</h3>
          <p className="mt-1.5 flex-1 text-sm text-muted-foreground">Go online when you want, see the payout before you accept, and track your earnings by the day. OTP-verified deliveries keep everyone safe.</p>
          <Link href="/signup?role=delivery" className="mt-5 inline-flex h-11 w-fit items-center rounded-lg bg-primary px-5 text-sm font-bold text-primary-foreground hover:brightness-110">Become a delivery partner</Link>
        </article>
      </section>

      <p className="text-center text-xs text-muted-foreground">Always verify ingredients with the restaurant. Allergen details are declared by restaurants and may be incomplete.</p>
    </div>
  );
}
