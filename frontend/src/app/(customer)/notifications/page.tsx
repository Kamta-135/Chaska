"use client";
import { NotificationsView } from "@/components/common/notifications-view";
import { Protected } from "@/components/customer/protected";

export default function NotificationsPage() {
  return (
    <Protected>
      <NotificationsView role="customer" />
    </Protected>
  );
}
