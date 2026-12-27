export interface Day { date: string; value: number }

export interface AdminAnalytics {
  range: { start: string; end: string; days: number };
  kpis: { gmv: number; net_revenue: number; commission: number; platform_fees: number; orders: number; completed: number; cancelled: number; aov: number; new_customers: number; repeat_customer_pct: number; avg_delivery_min: number; on_time_pct: number; cancellation_rate: number };
  gmv_by_day: Day[]; orders_by_day: Day[]; commission_by_day: Day[]; new_customers_by_day: Day[];
  top_restaurants: { id: string; name: string; orders: number; gmv: number; cancelled: number; rating: number }[];
  revenue_breakdown: { label: string; value: number }[];
}

export const dayLabel = (d: string, many: boolean) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", many ? { day: "numeric", month: "short" } : { weekday: "short" });

export interface Attention { pending_restaurants: number; pending_partners: number; open_tickets: number; urgent_tickets: number; pending_refunds: number; pending_payouts: number; flagged_reviews: number; stuck_orders: number }
