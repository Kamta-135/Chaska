import type { Metadata } from "next";
import { LogoMark } from "@/components/brand/logo";

export const metadata: Metadata = { title: "You're offline", robots: { index: false } };

export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <LogoMark className="h-16 w-16" animated />
      <h1 className="font-display text-3xl font-semibold">You're offline</h1>
      <p className="text-muted-foreground">Chaska can't reach the internet right now. Your cart and orders are safe on our servers — reconnect and we'll pick up right where you left off.</p>
      <a href="/home" className="rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground">
        Try again
      </a>
    </main>
  );
}
