/* Shapes returned by the Chaska API. Only fields the UI relies on are listed. */
export type Role = "customer" | "restaurant" | "delivery" | "admin";
export type Diet = "veg" | "non_veg" | "vegan" | "egg";

export interface User {
  id: string;
  email: string;
  role: Role;
  full_name: string;
  phone: string | null;
  avatar_url: string | null;
  referral_code: string | null;
  wallet_balance: number;
  is_active: boolean;
  created_at: string;
  foodcoins?: number;
}

export interface PublicConfig {
  demo_mode: boolean;
  auth_provider: "local" | "supabase";
  payments: { provider: "mock" | "razorpay"; key_id: string | null };
  maps_provider: string;
  ai_engine: string;
  default_location: { name: string; city: string; lat: number; lng: number };
  google_login: boolean;
  otp_login: boolean;
  platform?: { maintenance: boolean; support_phone: string; support_email: string };
  demo_accounts?: { role: Role; email: string; password: string; name: string }[];
  demo_otp?: string;
}

export interface OfferChip { id: string; title: string; headline: string }
export interface Restaurant {
  id: string;
  slug: string;
  name: string;
  description: string;
  cuisines: string[];
  tags: string[];
  cover_image: string | null;
  logo_url: string | null;
  emoji: string;
  brand_hue: number;
  area: string;
  city: string;
  lat: number;
  lng: number;
  price_for_two: number;
  is_veg_only: boolean;
  is_local: boolean;
  is_new: boolean;
  is_open: boolean;
  status_label: string;
  opens_at: string;
  closes_at: string;
  prep_time_min: number;
  min_order: number;
  rating: number;
  rating_count: number;
  distance_km: number | null;
  eta_min: number;
  delivery_fee: number | null;
  delivery_radius_km: number;
  in_range: boolean;
  offers?: OfferChip[];
  offer_text?: string | null;
  matched_dishes?: string[];
  address_line?: string;
  pincode?: string;
  phone?: string;
  auto_accept?: boolean;
  packaging_charge?: number;
  reliability?: number;
  created_at?: string;
}

export interface RestaurantMini {
  id: string; slug: string; name: string; emoji: string; brand_hue: number; area: string;
  is_open: boolean; rating: number; distance_km: number | null; eta_min: number; delivery_fee: number | null;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  restaurant: RestaurantMini;
  name: string;
  description: string;
  image_url: string | null;
  emoji: string;
  brand_hue: number;
  price: number;
  mrp: number | null;
  diet: Diet;
  is_veg: boolean;
  jain_available: boolean;
  spice_level: number;
  spice_customizable: boolean;
  cuisine: string;
  tags: string[];
  allergens: string[];
  serves: number;
  calories: number | null;
  prep_time_min: number;
  is_available: boolean;
  is_bestseller: boolean;
  is_recommended: boolean;
  rating: number;
  order_count: number;
  customizable: boolean;
  category: { slug: string; name: string; emoji: string } | null;
  section_id: string | null;
  reason?: string;
  reasons?: string[];
}

export interface Variant { id: string; name: string; price_delta: number; calories_delta: number; is_default: boolean }
export interface AddonOption { id: string; name: string; price: number; is_veg: boolean; calories: number | null }
export interface AddonGroup { name: string; max_select: number; required: boolean; options: AddonOption[] }
export interface DishDetail extends Dish {
  nutrition: { calories: number | null; protein_g: number | null; carbs_g: number | null; fat_g: number | null };
  variants: Variant[];
  addon_groups: AddonGroup[];
  stock_qty: number | null;
  disclaimer: string;
}

export interface Paged<T> { items: T[]; total: number; page: number; page_size: number; has_more: boolean }
export interface Category { id: string; slug: string; name: string; emoji: string; hue: number; image_url: string | null; dish_count: number }

export interface OfferCard { id: string; title: string; headline: string; description: string; kind: string; restaurant: { id: string; name: string; slug: string } | null; terms: string[]; expires_at: string | null }
export interface CouponCard { id: string; code: string; title: string; description: string; kind: string; value: number; min_order: number; max_discount: number | null; terms: string[]; restaurant: { id: string; name: string; slug: string } | null; expires_at: string | null }

export interface CartLine {
  id: string;
  food_item_id: string;
  name: string;
  emoji: string;
  image_url: string | null;
  brand_hue: number;
  is_veg: boolean;
  cuisine: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  variant: { id: string; name: string } | null;
  addons: { id: string; name: string; price: number }[];
  spice_level: number | null;
  spice_customizable: boolean;
  instructions: string | null;
  available: boolean;
  issue: string | null;
}
export interface Quote {
  lines: CartLine[];
  subtotal: number;
  offer: { id: string; title: string; discount: number } | null;
  offer_discount: number;
  coupon: { code: string; valid: boolean; discount: number; free_delivery: boolean; error_code: string | null; message: string; title?: string } | null;
  coupon_discount: number;
  foodcoins: { used: number; discount: number; available: number; max_usable: number; will_earn: number };
  delivery_fee: number;
  delivery_fee_original: number;
  packaging_fee: number;
  platform_fee: number;
  taxes: number;
  tax_breakdown: { food_gst: number; service_gst: number };
  tip: number;
  total: number;
  savings: number;
  distance_km: number;
  eta_min: number;
  prep_time_min: number;
  min_order: number;
  meets_min_order: boolean;
  in_range: boolean;
  restaurant_open: boolean;
  hints: string[];
  warnings: string[];
  blocking_issue: string | null;
  item_count: number;
}
export interface CartResponse {
  cart: { id: string; restaurant: Restaurant | null; coupon_code: string | null; tip: number; instructions: string | null; foodcoins_to_redeem: number; group_order_id: string | null };
  quote: Quote;
  offers?: { id: string; title: string; headline: string; eligible: boolean; reason: string | null; discount: number; free_delivery: boolean }[];
  suggestions?: Dish[];
}

export interface Address {
  id: string; label: string; contact_name: string | null; contact_phone: string | null; line1: string; line2: string | null; landmark: string | null;
  area: string | null; city: string; state: string; pincode: string | null; lat: number; lng: number; is_default: boolean;
}

export interface OrderItem { id: string; food_item_id: string | null; name: string; is_veg: boolean; quantity: number; unit_price: number; line_total: number; variant: string | null; spice_level: number | null; addons: { id: string; name: string; price: number }[]; instructions: string | null }
export interface TimelineStep { key: string; label: string; at: string | null; done: boolean; current: boolean }
export interface Payment { id: string; order_id: string; provider: string; method: string; amount: number; currency: string; status: string; provider_order_id: string | null; provider_payment_id: string | null; failure_reason: string | null; created_at: string }
export interface RefundRow { id: string; order_id: string; order_number: string; amount: number; reason: string; status: string; destination: string; admin_note: string | null; provider_refund_id: string | null; created_at: string; completed_at: string | null }
export interface Order {
  id: string;
  order_number: string;
  status: string;
  status_label: string;
  is_active: boolean;
  payment_method: string;
  payment_status: string;
  restaurant: { id: string; slug: string; name: string; emoji: string; brand_hue: number; area: string; lat: number; lng: number; address_line?: string; phone?: string };
  items: OrderItem[];
  item_count: number;
  total: number;
  placed_at: string | null;
  created_at: string;
  delivered_at: string | null;
  eta_min: number | null;
  eta_at: string | null;
  eta_reason: string | null;
  group_order_id: string | null;
  pricing?: { subtotal: number; offer_discount: number; offer_title: string | null; coupon_discount: number; coupon_code: string | null; foodcoins_discount: number; foodcoins_used: number; delivery_fee: number; packaging_fee: number; platform_fee: number; taxes: number; tip: number; total: number };
  address?: { label: string; line1: string; line2: string | null; landmark: string | null; area: string | null; city: string; state: string; pincode: string | null; lat: number; lng: number };
  delivery_lat?: number;
  delivery_lng?: number;
  distance_km?: number;
  delivery_instructions?: string | null;
  kitchen_instructions?: string | null;
  prep_time_min?: number;
  timeline?: TimelineStep[];
  eta_log?: { at: string; minutes: number; reason: string }[];
  cancel_reason?: string | null;
  cancelled_by?: string | null;
  foodcoins_earned?: number;
  foodcoins_will_earn?: number;
  contact?: { name: string; phone: string };
  delivery_otp?: string | null;
  partner?: { id: string; name: string; phone: string; vehicle_type: string; vehicle_number: string; rating: number; total_deliveries: number } | null;
  payout?: { commission: number; net: number };
  can_cancel?: boolean;
  has_review?: boolean;
  can_review?: boolean;
  can_request_refund?: boolean;
  payment?: Payment | null;
  refunds?: RefundRow[];
  [k: string]: any;
}

export interface Tracking {
  order_id: string;
  status: string;
  status_label: string;
  eta_min: number | null;
  eta_reason: string | null;
  eta_log: { at: string; minutes: number; reason: string }[];
  restaurant: { name: string; lat: number; lng: number; emoji: string };
  customer: { lat: number; lng: number; label: string };
  route: [number, number][];
  route_to_restaurant?: [number, number][];
  partner: { id: string; name: string; phone: string; vehicle_type: string; vehicle_number: string; rating: number; total_deliveries: number; lat: number; lng: number } | null;
  stage: string;
  progress: number;
  message: string;
  provider: string;
  delivery_otp?: string | null;
}

export interface Notification { id: string; type: string; title: string; body: string; data: Record<string, any> | null; is_read: boolean; created_at: string }
export interface Review { id: string; author: string; rating: number; food: number; packaging: number; restaurant: number; delivery: number | null; comment: string; images: string[]; response: string | null; responded_at: string | null; created_at: string; status: string }

export interface MealOption {
  restaurant: Restaurant;
  lines: { food_item_id: string; name: string; emoji: string; is_veg: boolean; quantity: number; unit_price: number; line_total: number; spice_level: number | null; spice_label: string | null; serves: number; variant_id: string | null }[];
  pricing: { food_price: number; offer_discount: number; offer_title: string | null; delivery_fee: number; packaging_fee: number; platform_fee: number; taxes: number; total: number; savings: number };
  eta_min: number;
  rating: number;
  distance_km: number;
  serves: number;
  fits_budget: boolean;
  over_by: number;
  budget_left: number;
  why: string[];
  cart: { food_item_id: string; quantity: number; variant_id: string | null; spice_level: number | null }[];
}
export interface ParsedChip { key: string; label: string }
export interface AiReply {
  engine: string;
  reply: string;
  options: MealOption[];
  near_misses: MealOption[];
  understood: ParsedChip[];
  used_preferences: string[];
  safety_notes: string[];
  follow_ups: string[];
  order: any;
  intent: string;
}

export interface GroupMember { id: string; user_id: string; name: string; is_organizer: boolean; items: any[]; food_total: number; share: number; paid: boolean; over_budget: boolean }
export interface Group {
  id: string; code: string; title: string; status: string; status_label: string; restaurant: Restaurant; organizer: { id?: string; name: string };
  per_person_budget: number | null; deadline_at: string; seconds_left: number; payment_mode?: string; share_path: string;
  members?: GroupMember[]; member_count?: number; my_member_id?: string | null; is_organizer: boolean; is_member?: boolean; can_join: boolean; can_edit?: boolean;
  totals?: { food: number; delivery_fee: number; taxes: number; discount: number; total: number; item_count: number };
  order?: { id: string; number: string; status: string; payment_status: string } | null;
  created_at?: string;
}

export interface Passport {
  orders_completed: number; total_spent: number; average_order_value: number; favorite_cuisine: string | null; favorite_restaurant: string | null; most_ordered_dish: string | null;
  spice_preference: number; cuisines: { name: string; count: number }[]; cuisines_explored: number; restaurants_explored: number; top_dishes: { name: string; count: number }[];
  level: { level: number; title: string; xp: number; xp_for_next: number; xp_for_current: number }; reviews_written: number; group_orders: number; monthly: { month: string; orders: number }[]; badges: { key?: string; title: string; icon?: string; earned_at?: string; description?: string }[];
}
export interface FoodCoins {
  balance: number; lifetime_earned: number; lifetime_redeemed: number; value_inr: number; coin_value: number;
  rules: { earn: string; redeem: string; bonuses: Record<string, number> };
  rewards: { id: string; title: string; description: string; cost: number; icon: string }[];
  transactions: Paged<{ id: string; amount: number; kind: string; reason: string; description: string; balance_after: number; created_at: string }>;
  referral_code: string | null;
}
export interface Challenge { id: string; slug: string; title: string; description: string; kind: string; icon: string; target: number; progress: number; completed: boolean; completed_at: string | null; reward: Record<string, any> }

export interface Ticket { id: string; ticket_no: string; category: string; subject: string; description: string; status: string; priority: string; order_id?: string | null; order_number?: string | null; created_at: string; updated_at?: string; resolution?: string | null; messages?: { id: string; sender_role: string; sender_name?: string; body: string; created_at: string }[]; [k: string]: any }

export interface FoodPayload { item: DishDetail; restaurant: Restaurant; more_from_restaurant: Dish[]; similar: Dish[] }

export interface BudgetResult {
  options: MealOption[];
  near_misses: MealOption[];
  budget: number | null;
  people: number;
  used_preferences: string[];
  understood: ParsedChip[];
  message: string;
}
export interface SearchResult {
  query: string;
  understood: ParsedChip[];
  parsed: { budget_max: number | null; people: number | null; diet: string | null; terms: string[]; medical: boolean; [k: string]: any };
  safety_notice?: string | null;
  verify_notice?: string | null;
  dishes?: Paged<Dish>;
  restaurants?: Paged<Restaurant>;
}
