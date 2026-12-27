"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { PageLoader } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { tokenStore } from "@/lib/api";
import { roleHome, useAuth } from "@/lib/auth";

/** Landing page for Supabase OAuth (Google) redirects: the access token arrives in the URL fragment. */
export default function AuthCallback() {
  const router = useRouter();
  const { refresh } = useAuth();
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const token = hash.get("access_token");
    const err = hash.get("error_description") || new URLSearchParams(window.location.search).get("error_description");
    if (err || !token) return setError(err || "We couldn't complete the sign-in. Please try again.");
    tokenStore.set(token);
    window.history.replaceState(null, "", window.location.pathname); // keep the token out of history
    refresh()
      .then(async () => {
        const { api } = await import("@/lib/api");
        const me = await api.get<{ user: { role: any } }>("/auth/me");
        router.replace(roleHome(me.user.role));
      })
      .catch(() => {
        tokenStore.set(null);
        setError("Your sign-in session couldn't be verified. Please try again.");
      });
  }, [refresh, router]);

  if (error)
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-3 px-6 text-center">
        <h1 className="font-display text-2xl font-semibold">Sign-in didn't complete</h1>
        <p className="text-sm text-muted-foreground">{error}</p>
        <Button onClick={() => router.replace("/login")}>Back to login</Button>
      </main>
    );
  return <PageLoader label="Finishing sign-in…" />;
}
