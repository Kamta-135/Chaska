import Link from "next/link";
import { Logo } from "@/components/brand/logo";
import { DISCLAIMER, TAGLINE } from "@/lib/config";
import { ThemeToggle } from "@/components/common/theme-toggle";

const PERKS = [
  ["🎯", "Budget first", "Tell us ₹300 — we show meals whose TOTAL payable fits it."],
  ["👥", "Group orders", "One link, everyone picks, everyone pays their own share."],
  ["🪙", "FoodCoins", "Earn on every delivered order. Redeem on the next."],
  ["🤖", "AI food assistant", "“Spicy veg dinner for 3 under ₹500” — done."],
];

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-gradient-to-br from-[hsl(268_56%_38%)] to-[hsl(268_60%_18%)] p-12 text-[hsl(40_100%_96%)] lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-mango/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-white/10 blur-3xl" />
        <Link href="/" className="relative w-fit">
          <Logo className="[&_span]:text-white" markClassName="h-10 w-10" />
        </Link>
        <div className="relative">
          <p className="font-display text-5xl font-semibold leading-[1.05] text-balance">{TAGLINE}</p>
          <ul className="mt-10 grid gap-5">
            {PERKS.map(([e, t, d]) => (
              <li key={t} className="flex items-start gap-4">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10 text-2xl">{e}</span>
                <span>
                  <span className="block font-bold">{t}</span>
                  <span className="block text-sm opacity-80">{d}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs opacity-70">{DISCLAIMER}</p>
      </aside>
      <section className="flex min-h-dvh flex-col">
        <div className="flex items-center justify-between p-4 sm:p-6">
          <Link href="/" className="lg:invisible" aria-label="Chaska home">
            <Logo />
          </Link>
          <ThemeToggle />
        </div>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 pb-10 sm:px-6">{children}</div>
      </section>
    </div>
  );
}
