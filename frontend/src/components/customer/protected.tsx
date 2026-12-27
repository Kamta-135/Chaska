"use client";
import * as React from "react";
import { PageLoader } from "@/components/common/states";
import { useRequireRole } from "@/lib/auth";
import type { Role } from "@/lib/types";

/** Renders children only for signed-in users with one of `roles`; everyone else is redirected (login or their own portal). */
export function Protected({ children, roles = ["customer"] }: { children: React.ReactNode; roles?: Role[] }) {
  const { allowed } = useRequireRole(roles);
  if (!allowed) return <PageLoader label="Checking your account…" />;
  return <>{children}</>;
}
