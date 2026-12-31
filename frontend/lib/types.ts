export type Role = "buyer" | "seller" | "operations" | "admin";

export type OrderStatus = "Placed" | "Packed" | "Shipped" | "Delivered" | "Cancelled" | "Refunded" | "Failed";
export type DisputeStatus = "Open" | "Under Review" | "Resolved" | "Rejected";
export type RefundStatus = "Requested" | "Approved" | "Processed" | "Rejected";
export type RefundType = "cancellation" | "refund";
export type PaymentMethod = "card" | "upi" | "wallet";

export interface User {
  id: number;
  name: string;
  email: string;
  role: Role;
  is_active: boolean;
  created_at: string;
}

export interface Product {
  id: number;
  created_at: string;
  updated_at: string;
  title: string;
  description: string;
  category?: string;
  sku?: string;
  image_url?: string;
  price: number;
  stock: number;
  low_stock_threshold?: number;
  seller_id: number;
  average_rating?: number;
  review_count?: number;
  seller_name?: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface CartItem {
  id: number;
  cart_id: number;
  product_id: number;
  product: Product;
  quantity: number;
  available?: boolean;
}

export interface CartPayload {
  cart_id: number | null;
  items: CartItem[];
  total_price: number;
  has_unavailable_items?: boolean;
  message?: string;
}

export interface Payment {
  id: number;
  order_id: number;
  method: PaymentMethod;
  status: string;
  reference: string;
  amount: number;
  refund_reference?: string;
  refunded_at?: string | null;
  created_at: string;
}

export interface OrderStatusEvent {
  id: number;
  order_id: number;
  status: OrderStatus;
  changed_by: number | null;
  note: string;
  created_at: string;
}

export interface OrderItem {
  id: number;
  order_id: number;
  product_id: number;
  product: Product;
  seller_name?: string;
  quantity: number;
  price: number;
}

export interface Order {
  id: number;
  created_at: string;
  updated_at: string;
  buyer_id?: number;
  buyer_name?: string;
  buyer_email?: string;
  status: OrderStatus;
  subtotal?: number;
  discount_amount?: number;
  coupon_code?: string;
  total_amount?: number;
  shipping_address?: string;
  tracking_number: string;
  assigned_ops_id?: number | null;
  assigned_ops_name?: string;
  packed_at: string | null;
  shipped_at: string | null;
  delivered_at: string | null;
  cancelled_at?: string | null;
  cancel_reason?: string;
  refunded_at?: string | null;
  items_restocked?: boolean;
  items: OrderItem[];
  payment?: Payment;
  status_events?: OrderStatusEvent[];
  seller_subtotal?: number;
}

export interface Review {
  id: number;
  product_id: number;
  buyer_id: number;
  buyer_name: string;
  rating: number;
  comment: string;
  helpful_count?: number;
  viewer_helpful?: boolean;
  seller_reply?: string;
  seller_replied_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProductReviewsResponse {
  product_id: number;
  average_rating: number;
  review_count: number;
  total?: number;
  page?: number;
  limit?: number;
  reviews: Review[];
  my_review?: Review | null;
  can_review?: boolean;
}

export type DiscountType = "percent" | "fixed";

export interface Coupon {
  id: number;
  created_at: string;
  updated_at: string;
  code: string;
  discount_type?: DiscountType;
  discount: number;
  expiry_date: string;
  is_active: boolean;
  seller_id: number | null;
  seller_name?: string;
  min_order_amount: number;
  usage_limit: number | null;
  used_count: number;
}

export interface AvailableCoupon {
  code: string;
  discount_type: DiscountType;
  discount: number;
  seller_id: number | null;
  seller_name?: string;
  min_order_amount: number;
  expiry_date: string;
  remaining_uses?: number;
}

export interface CouponValidationResponse {
  valid: boolean;
  code: string;
  discount_type?: DiscountType;
  discount_percent: number;
  discount_value?: number;
  seller_id: number | null;
  seller_name?: string;
  min_order_amount: number;
  subtotal: number;
  eligible_subtotal: number;
  discount_amount: number;
  final_total: number;
}

export interface DisputeSummary {
  id: number;
  order_id: number;
  buyer_id?: number;
  buyer_name?: string;
  order_status: string;
  order_total?: number;
  reason: string;
  status: DisputeStatus;
  seller_response?: string;
  admin_response: string;
  created_at: string;
  updated_at: string;
}

export interface DisputesListResponse {
  disputes: DisputeSummary[];
  total: number;
  page: number;
  limit: number;
}

export interface RevenueTrendPoint {
  date: string;
  revenue: number;
  orders: number;
  aov?: number;
}

export interface OrderVolumePoint {
  date: string;
  placed: number;
  cancelled: number;
  refunded: number;
}

export type AnalyticsRange = "7d" | "30d" | "90d";

export interface CouponImpactRow {
  code: string;
  uses: number;
  total_discount: number;
}

export interface SellerLeaderboardRow {
  seller_id: number;
  seller_name: string;
  orders: number;
  units_sold: number;
  revenue: number;
}

export interface TopProduct {
  product_id: number;
  title: string;
  units_sold: number;
  revenue: number;
}

export interface CategorySalesRow {
  category: string;
  units_sold: number;
  revenue: number;
}

export interface PlatformAnalytics {
  range?: AnalyticsRange;
  range_days?: number;
  sales: {
    total_delivered_revenue: number;
    gross_delivered_revenue?: number;
    total_delivered_discounts?: number;
    period_revenue?: number;
    previous_period_revenue?: number;
    revenue_growth_pct?: number | null;
    period_orders?: number;
    previous_period_orders?: number;
    orders_growth_pct?: number | null;
    average_order_value?: number;
    previous_aov?: number;
    aov_growth_pct?: number | null;
    revenue_trend: RevenueTrendPoint[];
    orders_trend?: OrderVolumePoint[];
  };
  orders: {
    successful_count: number;
    failed_count: number;
    by_status: Record<OrderStatus, number>;
  };
  refunds_and_cancellations?: {
    cancelled_count: number;
    refunded_count: number;
    open_refund_requests: number;
    refunded_amount: number;
    cancellation_rate_pct: number;
    refund_rate_pct: number;
  };
  coupon_impact?: {
    orders_with_coupons: number;
    total_discounts: number;
    avg_discount_per_order: number;
    top_coupons: CouponImpactRow[];
  };
  seller_leaderboard?: SellerLeaderboardRow[];
  category_breakdown?: CategorySalesRow[];
  inventory: {
    total_units_in_stock: number;
    out_of_stock_count: number;
    out_of_stock_items: Product[];
    low_stock_threshold: number;
    uses_per_product_threshold?: boolean;
    low_stock_count: number;
    low_stock_items: Product[];
  };
  top_products: TopProduct[];
  users: {
    total: number;
    inactive_count: number;
    by_role: Record<Role, number>;
  };
  disputes: {
    open_count: number;
    under_review_count: number;
    resolved_count: number;
    rejected_count: number;
  };
}

export interface SellerAnalytics {
  seller_id: number;
  range?: AnalyticsRange;
  range_days?: number;
  sales: {
    total_delivered_revenue: number;
    gross_delivered_revenue?: number;
    total_delivered_discounts?: number;
    period_revenue?: number;
    previous_period_revenue?: number;
    revenue_growth_pct?: number | null;
    period_orders?: number;
    previous_period_orders?: number;
    orders_growth_pct?: number | null;
    average_order_value?: number;
    previous_aov?: number;
    aov_growth_pct?: number | null;
    revenue_trend: RevenueTrendPoint[];
    orders_trend?: OrderVolumePoint[];
  };
  orders: {
    successful_count: number;
    failed_count: number;
    delivered_count: number;
    by_status: Record<OrderStatus, number>;
  };
  refunds_and_cancellations?: {
    cancelled_count: number;
    refunded_count: number;
    cancellation_rate_pct: number;
    refund_rate_pct: number;
    cancelled_or_refunded_rate_pct: number;
  };
  inventory: {
    product_count: number;
    total_units_in_stock: number;
    out_of_stock_count: number;
    out_of_stock_items: Product[];
    low_stock_threshold: number;
    uses_per_product_threshold?: boolean;
    low_stock_count: number;
    low_stock_items: Product[];
  };
  top_products: TopProduct[];
  category_breakdown?: CategorySalesRow[];
}

export interface AIChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AIChatReference {
  type: "product" | "order";
  id: number;
  label: string;
}

export interface AIStatusResponse {
  enabled: boolean;
  mode: "live" | "local_fallback";
  provider: string;
  model: string;
}

export interface AIChatResponse {
  reply: string;
  mode: "live" | "local_fallback";
  provider: string;
  model: string;
  role: string;
  suggested_prompts: string[];
  references: AIChatReference[];
  warning?: string;
}

export interface WishlistItem {
  id: number;
  product_id: number;
  created_at: string;
  available: boolean;
  product: Product;
}

export interface WishlistPayload {
  items: WishlistItem[];
  product_ids: number[];
  count: number;
  share_token?: string;
  message?: string;
}

export interface ShippingAddress {
  id: number;
  user_id: number;
  label: string;
  full_address: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface RecommendedProduct extends Product {
  reason: string;
  score: number;
}

export interface RecommendationsResponse {
  items: RecommendedProduct[];
  strategy: string;
}

export interface SellerAlert {
  id: number;
  seller_id: number;
  product_id: number;
  product?: Product;
  type: "low_stock" | "out_of_stock";
  stock_at_alert: number;
  threshold: number;
  message: string;
  is_read: boolean;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SellerAlertsResponse {
  alerts: SellerAlert[];
  unread_count: number;
  active_count: number;
}

export interface RefundSummary {
  id: number;
  order_id: number;
  buyer_id?: number;
  buyer_name?: string;
  order_status: string;
  order_total?: number;
  order_items_restocked?: boolean;
  type: RefundType;
  amount?: number;
  reason?: string;
  status: RefundStatus;
  restock_items: boolean;
  refund_reference?: string;
  return_carrier?: string;
  return_tracking_number?: string;
  admin_note?: string;
  processed_by?: number | null;
  processed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RefundsListResponse {
  refunds: RefundSummary[];
  total: number;
  page: number;
  limit: number;
}

export interface ReviewSentiment {
  positive: number;
  neutral: number;
  negative: number;
  positive_pct: number;
  neutral_pct: number;
  negative_pct: number;
}

export interface ReviewSummaryResponse {
  product_id: number;
  review_count: number;
  average_rating: number;
  summary: string;
  pros: string[];
  cons: string[];
  sentiment: ReviewSentiment;
  mode: "live" | "local_fallback";
  provider: string;
  model: string;
  cached: boolean;
  warning?: string;
}

export interface GenerateDescriptionResponse {
  description: string;
  tone: "concise" | "editorial" | "technical";
  mode: "live" | "local_fallback";
  provider: string;
  model: string;
  warning?: string;
}

export interface NotificationItem {
  id: number;
  user_id: number;
  type: string;
  title: string;
  body: string;
  link: string;
  is_read: boolean;
  created_at: string;
  updated_at: string;
}

export interface NotificationsResponse {
  items: NotificationItem[];
  unread_count: number;
}
