"use client";
import * as React from "react";
import { TicketsBoard } from "@/components/admin/tickets";

export default function AdminSupportPage() {
  return (
    <React.Suspense fallback={<div className="skeleton h-96 rounded-2xl" />}>
      <TicketsBoard mode="support" />
    </React.Suspense>
  );
}
