"use client";
import * as React from "react";
import { useSearchParams } from "next/navigation";
import { SupportCentre } from "@/components/common/support-centre";

function Inner() {
  const sp = useSearchParams();
  return <SupportCentre role="restaurant" presetOrder={sp.get("order") || undefined} autoOpen={sp.get("new") === "1"} />;
}

export default function RestaurantSupportPage() {
  return (
    <React.Suspense fallback={null}>
      <Inner />
    </React.Suspense>
  );
}
