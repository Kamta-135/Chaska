import { CustomerShell } from "@/components/customer/shell";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return <CustomerShell>{children}</CustomerShell>;
}
