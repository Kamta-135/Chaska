"use client";

import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider, useTheme } from "next-themes";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConfirmProvider } from "@/components/common/confirm";
import { ApiError } from "./api";
import { AuthProvider } from "./auth";
import { LocationProvider } from "./location";
import { RealtimeProvider } from "./realtime";

function ThemedToaster() {
  const { resolvedTheme } = useTheme();
  return <Toaster position="top-center" theme={(resolvedTheme as "light" | "dark") || "light"} richColors closeButton toastOptions={{ classNames: { toast: "font-sans" } }} />;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 20_000,
            gcTime: 5 * 60_000,
            refetchOnWindowFocus: true,
            retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
          },
        },
      }),
  );
  return (
    <ThemeProvider attribute="class" defaultTheme="light" storageKey="chaska-theme" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={client}>
        <AuthProvider>
          <LocationProvider>
            <RealtimeProvider>
              <TooltipProvider delayDuration={200}>
                <ConfirmProvider>{children}</ConfirmProvider>
              </TooltipProvider>
              <ThemedToaster />
            </RealtimeProvider>
          </LocationProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
