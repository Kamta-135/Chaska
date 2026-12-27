"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { api, ApiError, setUnauthorizedHandler, tokenStore } from "./api";
import type { Role, User } from "./types";

export const roleHome = (role?: Role | null): string =>
  role === "restaurant" ? "/restaurant/dashboard" : role === "delivery" ? "/delivery" : role === "admin" ? "/admin" : "/home";

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  loginWithOtp: (phone: string, code: string, fullName?: string) => Promise<User>;
  loginWithGoogleDemo: () => Promise<User>;
  signup: (payload: Record<string, unknown>) => Promise<{ user?: User; needsConfirmation?: boolean; message?: string }>;
  logout: () => void;
  refresh: () => Promise<void>;
  setUser: (u: User) => void;
}

const Ctx = React.createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<User | null>(null);
  const [loading, setLoading] = React.useState(true);

  const clear = React.useCallback(() => {
    tokenStore.set(null);
    setUser(null);
  }, []);

  React.useEffect(() => {
    setUnauthorizedHandler(() => {
      if (tokenStore.get()) {
        clear();
        toast.info("Your session expired. Please sign in again.");
      }
    });
    return () => setUnauthorizedHandler(null);
  }, [clear]);

  React.useEffect(() => {
    let alive = true;
    (async () => {
      if (!tokenStore.get()) return setLoading(false);
      try {
        const r = await api.get<{ user: User }>("/auth/me");
        if (alive) setUser(r.user);
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) {
          /* offline: keep token, user stays null until reconnect */
        } else clear();
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [clear]);

  const adopt = (r: { access_token: string; user: User }) => {
    tokenStore.set(r.access_token);
    setUser(r.user);
    return r.user;
  };

  const value = React.useMemo<AuthState>(
    () => ({
      user,
      loading,
      login: async (email, password) => adopt(await api.post("/auth/login", { email: email.trim(), password })),
      loginWithOtp: async (phone, code, fullName) => adopt(await api.post("/auth/otp/verify", { phone, code, full_name: fullName || undefined })),
      loginWithGoogleDemo: async () => adopt(await api.post("/auth/google/demo", {})),
      signup: async (payload) => {
        const r = await api.post<any>("/auth/signup", payload);
        if (r.access_token) return { user: adopt(r) };
        return { needsConfirmation: !!r.needs_confirmation, message: r.message };
      },
      logout: () => {
        api.post("/auth/logout").catch(() => {});
        clear();
      },
      refresh: async () => {
        const r = await api.get<{ user: User }>("/auth/me");
        setUser(r.user);
      },
      setUser,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, loading, clear],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = React.useContext(Ctx);
  if (!c) throw new Error("useAuth must be used inside <AuthProvider>");
  return c;
}

/** Redirects to /login when signed out, or to the user's own portal when the role doesn't match. */
export function useRequireRole(roles: Role[]) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const allowed = !!user && roles.includes(user.role);
  React.useEffect(() => {
    if (loading) return;
    if (!user) router.replace(`/login?next=${encodeURIComponent(path || "/")}`);
    else if (!roles.includes(user.role)) router.replace(roleHome(user.role));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, user, path]);
  return { user, loading, allowed };
}
