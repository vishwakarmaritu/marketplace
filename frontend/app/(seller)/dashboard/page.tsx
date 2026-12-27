"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency, formatDateTime } from "@/lib/format";
import type {
  AnalyticsRange,
  Coupon,
  DiscountType,
  DisputeSummary,
  GenerateDescriptionResponse,
  Order,
  PaginatedResponse,
  Product,
  SellerAlert,
  SellerAlertsResponse,
  SellerAnalytics,
} from "@/lib/types";
import { AnalyticsRangeToggle, GrowthDeltaBadge, OrderStatusBars, RevenueBarChart } from "@/components/MiniCharts";
import { Pagination } from "@/components/Pagination";
import { DisputeStatusBadge, OrderStatusBadge, StockBadge } from "@/components/StatusBadge";

type Tab = "analytics" | "alerts" | "inventory" | "coupons" | "orders" | "disputes";

function toDateTimeLocalValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function SellerDashboardPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();

  const [tab, setTab] = useState<Tab>("analytics");
  const [refreshTick, setRefreshTick] = useState(0);
  const [loadedKey, setLoadedKey] = useState("");
  const [adminSellerId, setAdminSellerId] = useState("");
  const [appliedSellerId, setAppliedSellerId] = useState("");

  // Analytics state
  const [analytics, setAnalytics] = useState<SellerAnalytics | null>(null);
  const [analyticsRange, setAnalyticsRange] = useState<AnalyticsRange>("30d");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [appliedCustom, setAppliedCustom] = useState<{ start: string; end: string } | null>(null);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  // Alerts state
  const [alerts, setAlerts] = useState<SellerAlert[]>([]);
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const [activeAlerts, setActiveAlerts] = useState(0);
  const [alertFilter, setAlertFilter] = useState<"active" | "unread" | "all">("active");
  const [busyAlertId, setBusyAlertId] = useState<number | null>(null);
  const [restockDrafts, setRestockDrafts] = useState<Record<number, string>>({});

  // Inventory state
  const [products, setProducts] = useState<Product[]>([]);
  const [productsTotal, setProductsTotal] = useState(0);
  const [productsPage, setProductsPage] = useState(1);
  const [productSearch, setProductSearch] = useState("");
  const [productStockFilter, setProductStockFilter] = useState("");

  // Product form
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [pTitle, setPTitle] = useState("");
  const [pDescription, setPDescription] = useState("");
  const [pCategory, setPCategory] = useState("General");
  const [pSKU, setPSKU] = useState("");
  const [pImageURL, setPImageURL] = useState("");
  const [pPrice, setPPrice] = useState("");
  const [pStock, setPStock] = useState("");
  const [pThreshold, setPThreshold] = useState("5");
  const [savingProduct, setSavingProduct] = useState(false);
  const [aiDescTone, setAiDescTone] = useState<"concise" | "editorial" | "technical">("concise");
  const [generatingDesc, setGeneratingDesc] = useState(false);
  const [prevAiDescription, setPrevAiDescription] = useState<string | null>(null);

  // Coupons state
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [editingCouponId, setEditingCouponId] = useState<number | null>(null);
  const [cCode, setCCode] = useState("");
  const [cDiscountType, setCDiscountType] = useState<DiscountType>("percent");
  const [cDiscount, setCDiscount] = useState("");
  const [cExpiry, setCExpiry] = useState("");
  const [cMinOrder, setCMinOrder] = useState("0");
  const [cLimit, setCLimit] = useState("");
  const [savingCoupon, setSavingCoupon] = useState(false);

  // Orders state
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [ordersPage, setOrdersPage] = useState(1);
  const [ordersStatus, setOrdersStatus] = useState("");

  // Disputes state
  const [disputes, setDisputes] = useState<DisputeSummary[]>([]);
  const [replyingDisputeId, setReplyingDisputeId] = useState<number | null>(null);
  const [disputeReplyText, setDisputeReplyText] = useState("");
  const [savingDisputeReply, setSavingDisputeReply] = useState(false);

  const needsSellerId = user?.role === "admin" && !appliedSellerId.trim();
  const customKey = appliedCustom ? `${appliedCustom.start}:${appliedCustom.end}` : "";
  const currentKey =
    tab === "analytics"
      ? needsSellerId
        ? ""
        : `analytics:${appliedSellerId.trim()}:${analyticsRange}:${customKey}:${refreshTick}`
      : tab === "alerts"
        ? `alerts:${alertFilter}:${appliedSellerId.trim()}:${refreshTick}`
        : tab === "inventory"
          ? `inventory:${productsPage}:${productSearch.trim()}:${productStockFilter}:${appliedSellerId.trim()}:${refreshTick}`
          : tab === "coupons"
            ? `coupons:${refreshTick}`
            : tab === "disputes"
              ? `disputes:${refreshTick}`
              : `orders:${ordersPage}:${ordersStatus}:${refreshTick}`;
  const isCurrentLoading = currentKey !== "" && loadedKey !== currentKey;
  const analyticsLoading = tab === "analytics" && isCurrentLoading;
  const alertsLoading = tab === "alerts" && isCurrentLoading;
  const productsLoading = tab === "inventory" && isCurrentLoading;
  const couponsLoading = tab === "coupons" && isCurrentLoading;
  const ordersLoading = tab === "orders" && isCurrentLoading;
  const disputesLoading = tab === "disputes" && isCurrentLoading;

  useEffect(() => {
    let cancelled = false;
    async function loadBadgeCount() {
      if (user?.role === "admin" && !appliedSellerId.trim()) return;
      try {
        const qs = new URLSearchParams({ filter: "active" });
        if (user?.role === "admin" && appliedSellerId.trim()) {
          qs.set("seller_id", appliedSellerId.trim());
        }
        const data = await apiFetch<SellerAlertsResponse>(`/seller/alerts?${qs.toString()}`);
        if (!cancelled) {
          setUnreadAlerts(data.unread_count || 0);
          setActiveAlerts(data.active_count || 0);
        }
      } catch {
        // Non-critical badge refresh.
      }
    }
    void loadBadgeCount();
    return () => {
      cancelled = true;
    };
  }, [user?.role, appliedSellerId, refreshTick]);

  useEffect(() => {
    if (!currentKey) return;
    let cancelled = false;
    async function run() {
      try {
        if (tab === "analytics") {
          const qs = new URLSearchParams();
          if (appliedCustom) {
            qs.set("start_date", appliedCustom.start);
            qs.set("end_date", appliedCustom.end);
          } else {
            qs.set("range", analyticsRange);
          }
          if (user?.role === "admin") qs.set("seller_id", appliedSellerId.trim());
          const data = await apiFetch<SellerAnalytics>(`/analytics/seller?${qs.toString()}`);
          if (!cancelled) {
            setAnalytics(data);
            setAnalyticsError(null);
          }
        } else if (tab === "alerts") {
          const params = new URLSearchParams({ filter: alertFilter });
          if (user?.role === "admin" && appliedSellerId.trim()) {
            params.set("seller_id", appliedSellerId.trim());
          }
          const data = await apiFetch<SellerAlertsResponse>(`/seller/alerts?${params.toString()}`);
          if (!cancelled) {
            setAlerts(data.alerts || []);
            setUnreadAlerts(data.unread_count || 0);
            setActiveAlerts(data.active_count || 0);
          }
        } else if (tab === "inventory") {
          const params = new URLSearchParams();
          params.set("page", String(productsPage));
          params.set("limit", "15");
          if (productSearch.trim()) params.set("search", productSearch.trim());
          if (productStockFilter) params.set("in_stock", productStockFilter);
          if (user?.role === "admin" && appliedSellerId.trim()) {
            params.set("seller_id", appliedSellerId.trim());
          }
          const data = await apiFetch<PaginatedResponse<Product>>(`/seller/products?${params.toString()}`);
          if (!cancelled) {
            setProducts(data.items || []);
            setProductsTotal(data.total || 0);
          }
        } else if (tab === "coupons") {
          const data = await apiFetch<{ coupons: Coupon[] }>("/coupons");
          if (!cancelled) {
            setCoupons(data.coupons || []);
          }
        } else if (tab === "disputes") {
          const data = await apiFetch<{ disputes: DisputeSummary[] }>("/disputes");
          if (!cancelled) {
            setDisputes(data.disputes || []);
          }
        } else if (tab === "orders") {
          const params = new URLSearchParams();
          params.set("page", String(ordersPage));
          params.set("limit", "15");
          if (ordersStatus) params.set("status", ordersStatus);
          const data = await apiFetch<PaginatedResponse<Order>>(`/orders?${params.toString()}`);
          if (!cancelled) {
            setOrders(data.items || []);
            setOrdersTotal(data.total || 0);
          }
        }
      } catch (err) {
        if (!cancelled) {
          if (tab === "analytics") {
            setAnalyticsError(getErrorMessage(err, "Failed to load seller analytics"));
          } else {
            pushToast(getErrorMessage(err, `Failed to load ${tab}`), "error");
          }
        }
      } finally {
        if (!cancelled) {
          setLoadedKey(currentKey);
        }
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [
    currentKey,
    tab,
    analyticsRange,
    appliedCustom,
    alertFilter,
    user,
    appliedSellerId,
    productsPage,
    productSearch,
    productStockFilter,
    ordersPage,
    ordersStatus,
    pushToast,
  ]);

  function reloadCurrentTab() {
    setRefreshTick((t) => t + 1);
  }

  function resetProductForm() {
    setEditingProductId(null);
    setPTitle("");
    setPDescription("");
    setPCategory("General");
    setPSKU("");
    setPImageURL("");
    setPPrice("");
    setPStock("");
    setPThreshold("5");
    setPrevAiDescription(null);
  }

  function startEditProduct(product: Product) {
    setEditingProductId(product.id);
    setPTitle(product.title);
    setPDescription(product.description);
    setPCategory(product.category || "General");
    setPSKU(product.sku || "");
    setPImageURL(product.image_url || "");
    setPPrice(String(product.price));
    setPStock(String(product.stock));
    setPThreshold(String(product.low_stock_threshold ?? 5));
    setPrevAiDescription(null);
  }

  async function handleSaveProduct(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const priceNum = Number(pPrice);
    const stockNum = parseInt(pStock, 10);
    const thresholdNum = pThreshold.trim() === "" ? 5 : parseInt(pThreshold, 10);
    if (
      !pTitle.trim() ||
      !Number.isFinite(priceNum) ||
      priceNum <= 0 ||
      Number.isNaN(stockNum) ||
      stockNum < 0 ||
      Number.isNaN(thresholdNum) ||
      thresholdNum < 0
    ) {
      pushToast("Provide valid title, price (> 0), stock (>= 0), and threshold (>= 0)", "error");
      return;
    }

    setSavingProduct(true);
    try {
      if (editingProductId !== null) {
        await apiFetch(`/products/${editingProductId}`, {
          method: "PUT",
          body: {
            title: pTitle.trim(),
            description: pDescription.trim(),
            category: pCategory.trim() || "General",
            sku: pSKU.trim(),
            image_url: pImageURL.trim(),
            price: priceNum,
            stock: stockNum,
            low_stock_threshold: thresholdNum,
          },
        });
        pushToast("Product updated", "success");
      } else {
        await apiFetch("/products", {
          method: "POST",
          body: {
            title: pTitle.trim(),
            description: pDescription.trim(),
            category: pCategory.trim() || "General",
            sku: pSKU.trim(),
            image_url: pImageURL.trim(),
            price: priceNum,
            stock: stockNum,
            low_stock_threshold: thresholdNum,
          },
        });
        pushToast("Product created", "success");
      }
      resetProductForm();
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to save product"), "error");
    } finally {
      setSavingProduct(false);
    }
  }

  async function handleGenerateDescription() {
    if (!pTitle.trim()) {
      pushToast("Enter a product title first so AI can draft a description", "info");
      return;
    }
    setGeneratingDesc(true);
    try {
      const res = await apiFetch<GenerateDescriptionResponse>("/ai/generate-description", {
        method: "POST",
        body: {
          title: pTitle.trim(),
          highlights: pDescription.trim(),
          price: Number(pPrice) > 0 ? Number(pPrice) : undefined,
          tone: aiDescTone,
        },
      });
      setPrevAiDescription(pDescription);
      setPDescription(res.description);
      pushToast(
        res.mode === "live"
          ? `Description drafted via ${res.provider}`
          : "Description drafted locally (no live LLM key configured)",
        "success"
      );
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to generate description"), "error");
    } finally {
      setGeneratingDesc(false);
    }
  }

  async function handleMarkAlertRead(alertId: number) {
    setBusyAlertId(alertId);
    try {
      await apiFetch(`/seller/alerts/${alertId}/read`, { method: "PATCH" });
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to update alert"), "error");
    } finally {
      setBusyAlertId(null);
    }
  }

  async function handleMarkAllAlertsRead() {
    try {
      const qs = user?.role === "admin" && appliedSellerId.trim() ? `?seller_id=${encodeURIComponent(appliedSellerId.trim())}` : "";
      await apiFetch(`/seller/alerts/read-all${qs}`, { method: "POST" });
      pushToast("All alerts marked as read", "info");
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to mark alerts as read"), "error");
    }
  }

  async function handleRestockAlert(alert: SellerAlert, newStock: number) {
    if (!Number.isFinite(newStock) || newStock < 0) {
      pushToast("Enter a valid non-negative stock quantity", "error");
      return;
    }
    setBusyAlertId(alert.id);
    try {
      await apiFetch(`/products/${alert.product_id}`, {
        method: "PUT",
        body: { stock: newStock },
      });
      pushToast(`Restocked "${alert.product?.title || `Product #${alert.product_id}`}" to ${newStock}`, "success");
      setRestockDrafts((prev) => {
        const next = { ...prev };
        delete next[alert.id];
        return next;
      });
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to restock product"), "error");
    } finally {
      setBusyAlertId(null);
    }
  }

  async function handleQuickStock(product: Product, delta: number) {
    const nextStock = Math.max(0, product.stock + delta);
    try {
      await apiFetch(`/products/${product.id}`, {
        method: "PUT",
        body: { stock: nextStock },
      });
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to adjust stock"), "error");
    }
  }

  async function handleDeleteProduct(productId: number) {
    if (!window.confirm("Delete this product from the marketplace?")) return;
    try {
      await apiFetch(`/products/${productId}`, { method: "DELETE" });
      pushToast("Product deleted", "info");
      if (editingProductId === productId) resetProductForm();
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to delete product"), "error");
    }
  }

  function resetCouponForm() {
    setEditingCouponId(null);
    setCCode("");
    setCDiscountType("percent");
    setCDiscount("");
    setCExpiry("");
    setCMinOrder("0");
    setCLimit("");
  }

  function startEditCoupon(coupon: Coupon) {
    setEditingCouponId(coupon.id);
    setCCode(coupon.code);
    setCDiscountType(coupon.discount_type === "fixed" ? "fixed" : "percent");
    setCDiscount(String(coupon.discount));
    setCExpiry(toDateTimeLocalValue(coupon.expiry_date));
    setCMinOrder(String(coupon.min_order_amount ?? 0));
    setCLimit(coupon.usage_limit !== null ? String(coupon.usage_limit) : "");
  }

  async function handleSaveCoupon(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const expiryDate = new Date(cExpiry);
    if (Number.isNaN(expiryDate.getTime())) {
      pushToast("Choose a valid future expiry date and time", "error");
      return;
    }

    setSavingCoupon(true);
    try {
      if (editingCouponId !== null) {
        const payload: Record<string, unknown> = {
          discount_type: cDiscountType,
          discount: Number(cDiscount),
          expiry_date: expiryDate.toISOString(),
          min_order_amount: Number(cMinOrder || 0),
        };
        if (cLimit.trim()) {
          payload.usage_limit = parseInt(cLimit, 10);
        } else {
          payload.clear_usage_limit = true;
        }
        await apiFetch(`/coupons/${editingCouponId}`, { method: "PATCH", body: payload });
        pushToast("Coupon updated", "success");
      } else {
        const payload: Record<string, unknown> = {
          code: cCode.trim().toUpperCase(),
          discount_type: cDiscountType,
          discount: Number(cDiscount),
          expiry_date: expiryDate.toISOString(),
          min_order_amount: Number(cMinOrder || 0),
        };
        if (cLimit.trim()) {
          payload.usage_limit = parseInt(cLimit, 10);
        }
        await apiFetch("/coupons", { method: "POST", body: payload });
        pushToast("Coupon created", "success");
      }
      resetCouponForm();
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, editingCouponId !== null ? "Failed to update coupon" : "Failed to create coupon"), "error");
    } finally {
      setSavingCoupon(false);
    }
  }

  async function handleToggleCoupon(coupon: Coupon) {
    try {
      await apiFetch(`/coupons/${coupon.id}`, {
        method: "PATCH",
        body: { is_active: !coupon.is_active },
      });
      pushToast(`Coupon ${coupon.code} ${coupon.is_active ? "deactivated" : "activated"}`, "info");
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to update coupon"), "error");
    }
  }

  async function handleDeleteCoupon(couponId: number) {
    if (!window.confirm("Delete this coupon?")) return;
    try {
      await apiFetch(`/coupons/${couponId}`, { method: "DELETE" });
      pushToast("Coupon deleted", "info");
      if (editingCouponId === couponId) resetCouponForm();
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to delete coupon"), "error");
    }
  }

  async function handleDisputeReply(e: React.FormEvent<HTMLFormElement>, disputeId: number) {
    e.preventDefault();
    if (!disputeReplyText.trim()) return;
    setSavingDisputeReply(true);
    try {
      await apiFetch(`/disputes/${disputeId}/seller-response`, {
        method: "POST",
        body: { response: disputeReplyText.trim() },
      });
      setReplyingDisputeId(null);
      setDisputeReplyText("");
      pushToast("Response submitted to admin", "success");
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to submit response"), "error");
    } finally {
      setSavingDisputeReply(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="brut-card-shadow flex flex-col justify-between gap-4 bg-white p-6 md:flex-row md:items-end">
        <div>
          <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest">
            Vendor Workspace // {user?.name}
          </p>
          <h1 className="text-3xl font-black uppercase tracking-tight md:text-4xl">Seller Dashboard</h1>
        </div>

        <div className="flex flex-wrap gap-2">
          {(["analytics", "alerts", "inventory", "coupons", "orders", ...(user?.role === "seller" ? ["disputes"] : [])] as Tab[]).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setTab(item)}
              className={`brut-btn ${tab === item ? "brut-btn-primary" : "brut-btn-secondary"}`}
            >
              {item === "alerts" ? `alerts [${unreadAlerts > 0 ? unreadAlerts : activeAlerts}]` : item}
            </button>
          ))}
        </div>
      </section>

      {user?.role === "admin" && (tab === "analytics" || tab === "alerts" || tab === "inventory") && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setAppliedSellerId(adminSellerId.trim());
            setProductsPage(1);
          }}
          className="brut-card flex flex-wrap items-end gap-3 bg-[#fffef0] p-4"
        >
          <div className="w-48">
            <label htmlFor="admin-seller-id" className="brut-label">
              Admin Filter: Seller ID
            </label>
            <input
              id="admin-seller-id"
              type="number"
              min="1"
              value={adminSellerId}
              onChange={(e) => setAdminSellerId(e.target.value)}
              placeholder="e.g. 3"
              className="brut-input font-mono"
            />
          </div>
          <button type="submit" className="brut-btn brut-btn-primary">
            Inspect Seller
          </button>
        </form>
      )}

      {tab === "analytics" && (
        <div className="flex flex-col gap-6">
          {needsSellerId ? (
            <div className="brut-card bg-[#fffef0] p-6 font-mono text-xs font-bold uppercase">
              Enter a seller ID above to inspect seller-scoped analytics.
            </div>
          ) : analyticsLoading ? (
            <div className="brut-card p-8 font-mono text-xs font-bold uppercase">Loading Analytics...</div>
          ) : analyticsError ? (
            <div className="brut-card border-[#b91c1c] bg-[#fef2f2] p-6 font-mono text-xs font-bold text-[#b91c1c]">
              {analyticsError}
            </div>
          ) : analytics ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-mono text-xs font-bold uppercase text-neutral-600">
                  {appliedCustom
                    ? `Custom window: ${appliedCustom.start} to ${appliedCustom.end}`
                    : `Comparing last ${analytics.range_days ?? 30} days vs previous period`}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <AnalyticsRangeToggle
                    value={analyticsRange}
                    onChange={(next) => {
                      setAppliedCustom(null);
                      setAnalyticsRange(next);
                    }}
                  />
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    aria-label="Start date"
                    className="border-2 border-black bg-white px-2 py-1 font-mono text-xs"
                  />
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    aria-label="End date"
                    className="border-2 border-black bg-white px-2 py-1 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (customStart && customEnd) setAppliedCustom({ start: customStart, end: customEnd });
                    }}
                    className="brut-btn brut-btn-secondary py-1 text-[10px]"
                  >
                    Apply
                  </button>
                  <a
                    href={`/api/analytics/export?${(() => {
                      const p = new URLSearchParams();
                      if (appliedCustom) {
                        p.set("start_date", appliedCustom.start);
                        p.set("end_date", appliedCustom.end);
                      } else {
                        p.set("range", analyticsRange);
                      }
                      if (user?.role === "admin" && appliedSellerId.trim()) {
                        p.set("seller_id", appliedSellerId.trim());
                      }
                      return p.toString();
                    })()}`}
                    className="brut-btn brut-btn-accent py-1 text-[10px]"
                  >
                    CSV ↓
                  </a>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="brut-card-shadow bg-[#ffe500] p-5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono text-[10px] font-bold uppercase tracking-widest">Period Revenue</p>
                    <GrowthDeltaBadge
                      growthPct={analytics.sales.revenue_growth_pct}
                      currentValue={analytics.sales.period_revenue ?? 0}
                    />
                  </div>
                  <p className="mt-2 font-mono text-3xl font-black">
                    {formatCurrency(analytics.sales.period_revenue ?? analytics.sales.total_delivered_revenue)}
                  </p>
                  <p className="mt-1 font-mono text-[10px] uppercase text-neutral-800">
                    All-time net: {formatCurrency(analytics.sales.total_delivered_revenue)}
                    {analytics.sales.total_delivered_discounts
                      ? ` (gross ${formatCurrency(analytics.sales.gross_delivered_revenue ?? analytics.sales.total_delivered_revenue)} · -${formatCurrency(analytics.sales.total_delivered_discounts)} disc.)`
                      : ""}
                  </p>
                </div>
                <div className="brut-card p-5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-500">
                      Delivered ({analyticsRange.toUpperCase()})
                    </p>
                    <GrowthDeltaBadge
                      growthPct={analytics.sales.orders_growth_pct}
                      currentValue={analytics.sales.period_orders ?? 0}
                    />
                  </div>
                  <p className="mt-2 font-mono text-3xl font-black">
                    {analytics.sales.period_orders ?? analytics.orders.delivered_count}
                  </p>
                  <p className="mt-1 font-mono text-[10px] uppercase text-neutral-600">
                    {analytics.orders.successful_count} active ·{" "}
                    {analytics.refunds_and_cancellations
                      ? `${analytics.refunds_and_cancellations.cancelled_or_refunded_rate_pct}% cancel/refund`
                      : `${analytics.orders.delivered_count} total deliv.`}
                  </p>
                </div>
                <div className="brut-card p-5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-500">
                      Avg Order Value
                    </p>
                    <GrowthDeltaBadge
                      growthPct={analytics.sales.aov_growth_pct}
                      currentValue={analytics.sales.average_order_value ?? 0}
                    />
                  </div>
                  <p className="mt-2 font-mono text-3xl font-black">
                    {formatCurrency(analytics.sales.average_order_value ?? 0)}
                  </p>
                  <p className="mt-1 font-mono text-[10px] uppercase text-neutral-600">
                    Prev: {formatCurrency(analytics.sales.previous_aov ?? 0)}
                  </p>
                </div>
                <div className="brut-card p-5">
                  <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-500">
                    Stock Alerts
                  </p>
                  <p className="mt-2 font-mono text-3xl font-black">
                    {analytics.inventory.out_of_stock_count + analytics.inventory.low_stock_count}
                  </p>
                  <p className="mt-1 font-mono text-[10px] uppercase text-[#b91c1c]">
                    {analytics.inventory.out_of_stock_count} out // {analytics.inventory.low_stock_count} low
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="lg:col-span-7">
                  <RevenueBarChart
                    data={analytics.sales.revenue_trend}
                    ordersTrend={analytics.sales.orders_trend}
                    title={`${analyticsRange.toUpperCase()} Net Delivered Sales (UTC)`}
                    rangeLabel={analyticsRange.toUpperCase()}
                  />
                </div>
                <div className="lg:col-span-5">
                  <OrderStatusBars byStatus={analytics.orders.by_status} />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                <div className="brut-card">
                  <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[10px] font-bold uppercase tracking-widest">
                    Sales by Category
                  </div>
                  {!analytics.category_breakdown || analytics.category_breakdown.length === 0 ? (
                    <p className="p-6 font-mono text-xs uppercase text-neutral-500">No delivered sales yet.</p>
                  ) : (
                    <ul className="divide-y-2 divide-black">
                      {analytics.category_breakdown.map((row) => (
                        <li key={row.category} className="flex items-center justify-between px-4 py-3 text-xs">
                          <span className="font-bold">{row.category}</span>
                          <span className="font-mono">{row.units_sold} u · {formatCurrency(row.revenue)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="brut-card">
                  <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[10px] font-bold uppercase tracking-widest">
                    Top Selling Products
                  </div>
                  {analytics.top_products.length === 0 ? (
                    <p className="p-6 font-mono text-xs uppercase text-neutral-500">No delivered sales yet.</p>
                  ) : (
                    <table className="w-full text-left font-mono text-xs">
                      <thead className="border-b-2 border-black bg-white uppercase">
                        <tr>
                          <th className="px-4 py-2">Product</th>
                          <th className="px-4 py-2 text-right">Sold</th>
                          <th className="px-4 py-2 text-right">Revenue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y-2 divide-black">
                        {analytics.top_products.map((item) => (
                          <tr key={item.product_id}>
                            <td className="px-4 py-3 font-sans font-bold">{item.title}</td>
                            <td className="px-4 py-3 text-right">{item.units_sold}</td>
                            <td className="px-4 py-3 text-right font-bold">{formatCurrency(item.revenue)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="brut-card">
                  <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[10px] font-bold uppercase tracking-widest">
                    Low & Out-of-Stock Watch (per-product threshold)
                  </div>
                  {analytics.inventory.out_of_stock_items.length === 0 &&
                  analytics.inventory.low_stock_items.length === 0 ? (
                    <p className="p-6 font-mono text-xs uppercase text-neutral-500">All inventory levels healthy.</p>
                  ) : (
                    <ul className="divide-y-2 divide-black">
                      {[...analytics.inventory.out_of_stock_items, ...analytics.inventory.low_stock_items].map(
                        (item) => (
                          <li key={item.id} className="flex items-center justify-between px-4 py-3 text-sm">
                            <span className="font-bold">{item.title}</span>
                            <StockBadge stock={item.stock} threshold={item.low_stock_threshold ?? 5} />
                          </li>
                        )
                      )}
                    </ul>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}

      {tab === "alerts" && (
        <div className="flex flex-col gap-4">
          <div className="brut-card flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex flex-wrap gap-2">
              {(["active", "unread", "all"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setAlertFilter(f)}
                  className={`cursor-pointer border-2 border-black px-3 py-1.5 font-mono text-[11px] font-bold uppercase ${
                    alertFilter === f ? "bg-[#ffe500]" : "bg-white hover:bg-[#f5f5f0]"
                  }`}
                >
                  {f === "active" ? `Active (${activeAlerts})` : f === "unread" ? `Unread (${unreadAlerts})` : "All History"}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={unreadAlerts === 0}
              onClick={handleMarkAllAlertsRead}
              className="brut-btn brut-btn-secondary py-1.5 text-[10px]"
            >
              Mark All Read
            </button>
          </div>

          <div className="brut-card">
            {alertsLoading ? (
              <p className="p-6 font-mono text-xs uppercase">Loading stock alerts...</p>
            ) : alerts.length === 0 ? (
              <p className="p-10 text-center font-mono text-xs uppercase text-neutral-500">
                No {alertFilter === "all" ? "" : `${alertFilter} `}low-stock alerts. Inventory looks healthy!
              </p>
            ) : (
              <ul className="divide-y-2 divide-black">
                {alerts.map((alert) => {
                  const isOOS = alert.type === "out_of_stock";
                  const currentStock = alert.product?.stock ?? alert.stock_at_alert;
                  const draftVal = restockDrafts[alert.id] ?? String(Math.max(currentStock + 10, alert.threshold + 10));
                  return (
                    <li
                      key={alert.id}
                      className={`flex flex-col gap-3 p-5 md:flex-row md:items-center md:justify-between ${
                        alert.resolved_at ? "bg-[#fafaf7] opacity-70" : !alert.is_read ? "bg-[#fffef0]" : "bg-white"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="mb-1 flex flex-wrap items-center gap-2">
                          <span
                            className={`border-2 px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                              alert.resolved_at
                                ? "border-black bg-black text-white"
                                : isOOS
                                  ? "border-[#b91c1c] bg-[#b91c1c] text-white"
                                  : "border-black bg-[#ffe500] text-black"
                            }`}
                          >
                            {alert.resolved_at ? "Resolved" : isOOS ? "Out of Stock" : "Low Stock"}
                          </span>
                          {!alert.is_read && !alert.resolved_at && (
                            <span className="border border-black bg-black px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-[#ffe500]">
                              New
                            </span>
                          )}
                          <span className="font-mono text-[11px] text-neutral-500">
                            {formatDateTime(alert.updated_at)}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-black">{alert.message}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-neutral-600">
                          Product #{alert.product_id} · Current stock: {currentStock} · Alert threshold: {alert.threshold}
                        </p>
                      </div>

                      {!alert.resolved_at && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={busyAlertId === alert.id}
                            onClick={() => handleRestockAlert(alert, currentStock + 5)}
                            className="brut-btn brut-btn-secondary py-1 text-[10px]"
                          >
                            +5
                          </button>
                          <button
                            type="button"
                            disabled={busyAlertId === alert.id}
                            onClick={() => handleRestockAlert(alert, currentStock + 10)}
                            className="brut-btn brut-btn-secondary py-1 text-[10px]"
                          >
                            +10
                          </button>
                          <div className="flex items-center">
                            <input
                              type="number"
                              min="0"
                              value={draftVal}
                              onChange={(e) =>
                                setRestockDrafts((prev) => ({ ...prev, [alert.id]: e.target.value }))
                              }
                              aria-label="Set stock quantity"
                              className="w-20 border-2 border-black bg-white px-2 py-1 font-mono text-xs outline-none"
                            />
                            <button
                              type="button"
                              disabled={busyAlertId === alert.id}
                              onClick={() => handleRestockAlert(alert, parseInt(draftVal, 10))}
                              className="brut-btn brut-btn-accent border-l-0 py-1 text-[10px]"
                            >
                              Restock
                            </button>
                          </div>
                          {!alert.is_read && (
                            <button
                              type="button"
                              disabled={busyAlertId === alert.id}
                              onClick={() => handleMarkAlertRead(alert.id)}
                              className="brut-btn brut-btn-primary py-1 text-[10px]"
                            >
                              Mark Read
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {tab === "inventory" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleSaveProduct} className="brut-card h-fit p-5 lg:col-span-4">
            <h2 className="mb-4 border-b-2 border-black pb-2 text-lg font-black uppercase">
              {editingProductId !== null ? `Edit Product #${editingProductId}` : "Add New Product"}
            </h2>
            <div className="flex flex-col gap-3">
              <div>
                <label htmlFor="p-title" className="brut-label">
                  Title
                </label>
                <input
                  id="p-title"
                  type="text"
                  required
                  value={pTitle}
                  onChange={(e) => setPTitle(e.target.value)}
                  className="brut-input"
                  placeholder="Mechanical Keyboard"
                />
              </div>
              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="p-desc" className="brut-label mb-0">
                    Description
                  </label>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={aiDescTone}
                      onChange={(e) => setAiDescTone(e.target.value as "concise" | "editorial" | "technical")}
                      aria-label="AI description tone"
                      className="border border-black bg-[#f5f5f0] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase outline-none"
                    >
                      <option value="concise">Concise</option>
                      <option value="editorial">Editorial</option>
                      <option value="technical">Technical</option>
                    </select>
                    <button
                      type="button"
                      disabled={generatingDesc}
                      onClick={handleGenerateDescription}
                      className="cursor-pointer border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[10px] font-bold uppercase hover:bg-black hover:text-[#ffe500] disabled:opacity-50"
                    >
                      {generatingDesc ? "Drafting..." : "AI Draft"}
                    </button>
                    {prevAiDescription !== null && (
                      <button
                        type="button"
                        onClick={() => {
                          setPDescription(prevAiDescription);
                          setPrevAiDescription(null);
                        }}
                        className="cursor-pointer border border-black bg-white px-2 py-0.5 font-mono text-[10px] font-bold uppercase hover:bg-[#f5f5f0]"
                      >
                        Undo
                      </button>
                    )}
                  </div>
                </div>
                <textarea
                  id="p-desc"
                  rows={4}
                  value={pDescription}
                  onChange={(e) => setPDescription(e.target.value)}
                  className="brut-input resize-y"
                  placeholder="Enter key specs/highlights, then click AI Draft to polish..."
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="p-category" className="brut-label">Category</label>
                  <input
                    id="p-category"
                    type="text"
                    maxLength={60}
                    value={pCategory}
                    onChange={(e) => setPCategory(e.target.value)}
                    placeholder="Electronics"
                    className="brut-input"
                  />
                </div>
                <div>
                  <label htmlFor="p-sku" className="brut-label">SKU (Optional)</label>
                  <input
                    id="p-sku"
                    type="text"
                    maxLength={60}
                    value={pSKU}
                    onChange={(e) => setPSKU(e.target.value)}
                    placeholder="SN-KBD-01"
                    className="brut-input font-mono"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="p-image" className="brut-label">Image URL (Optional)</label>
                <input
                  id="p-image"
                  type="text"
                  maxLength={500}
                  value={pImageURL}
                  onChange={(e) => setPImageURL(e.target.value)}
                  placeholder="https://example.com/product.jpg or /images/item.jpg"
                  className="brut-input font-mono text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="p-price" className="brut-label">
                    Price ($)
                  </label>
                  <input
                    id="p-price"
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={pPrice}
                    onChange={(e) => setPPrice(e.target.value)}
                    className="brut-input font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="p-stock" className="brut-label">
                    Stock
                  </label>
                  <input
                    id="p-stock"
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={pStock}
                    onChange={(e) => setPStock(e.target.value)}
                    className="brut-input font-mono"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="p-threshold" className="brut-label">
                  Low-Stock Alert Threshold (0 = out-of-stock only)
                </label>
                <input
                  id="p-threshold"
                  type="number"
                  min="0"
                  step="1"
                  value={pThreshold}
                  onChange={(e) => setPThreshold(e.target.value)}
                  className="brut-input font-mono"
                />
              </div>
              <div className="mt-2 flex gap-2">
                <button type="submit" disabled={savingProduct} className="brut-btn brut-btn-primary flex-1">
                  {savingProduct ? "Saving..." : editingProductId !== null ? "Save Changes" : "Create Product"}
                </button>
                {editingProductId !== null && (
                  <button type="button" onClick={resetProductForm} className="brut-btn brut-btn-secondary">
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </form>

          <div className="flex flex-col gap-4 lg:col-span-8">
            <div className="brut-card flex flex-wrap gap-3 p-4">
              <input
                type="text"
                value={productSearch}
                onChange={(e) => {
                  setProductSearch(e.target.value);
                  setProductsPage(1);
                }}
                placeholder="Search inventory..."
                className="brut-input flex-1 min-w-[12rem]"
              />
              <select
                value={productStockFilter}
                onChange={(e) => {
                  setProductStockFilter(e.target.value);
                  setProductsPage(1);
                }}
                className="brut-input w-44 font-mono text-xs uppercase"
              >
                <option value="">All Stock</option>
                <option value="true">In Stock Only</option>
                <option value="false">Out of Stock</option>
              </select>
            </div>

            <div className="brut-card overflow-x-auto">
              {productsLoading ? (
                <p className="p-6 font-mono text-xs uppercase">Loading inventory...</p>
              ) : products.length === 0 ? (
                <p className="p-8 text-center font-mono text-xs uppercase text-neutral-500">No products found.</p>
              ) : (
                <table className="w-full min-w-[38rem] text-left text-sm">
                  <thead className="border-b-2 border-black bg-[#f5f5f0] font-mono text-[10px] uppercase tracking-widest">
                    <tr>
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3 text-right">Price</th>
                      <th className="px-4 py-3">Stock</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y-2 divide-black">
                    {products.map((product) => (
                      <tr key={product.id}>
                        <td className="px-4 py-3">
                          <Link href={`/product/${product.id}`} className="font-bold hover:underline">
                            {product.title}
                          </Link>
                          <p className="font-mono text-[10px] text-neutral-500">
                            ID #{product.id} {"//"} Seller #{product.seller_id}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold">{formatCurrency(product.price)}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={product.stock <= 0}
                              onClick={() => handleQuickStock(product, -1)}
                              className="cursor-pointer border-2 border-black px-2 py-0.5 font-mono text-xs font-bold hover:bg-[#ffe500] disabled:opacity-40"
                            >
                              -
                            </button>
                            <StockBadge stock={product.stock} threshold={product.low_stock_threshold ?? 5} />
                            <button
                              type="button"
                              onClick={() => handleQuickStock(product, 1)}
                              className="cursor-pointer border-2 border-black px-2 py-0.5 font-mono text-xs font-bold hover:bg-[#ffe500]"
                            >
                              +
                            </button>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex gap-2">
                            <button
                              type="button"
                              onClick={() => startEditProduct(product)}
                              className="brut-btn brut-btn-secondary py-1 text-[10px]"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteProduct(product.id)}
                              className="brut-btn brut-btn-danger py-1 text-[10px]"
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <Pagination page={productsPage} limit={15} total={productsTotal} onPageChange={setProductsPage} />
          </div>
        </div>
      )}

      {tab === "coupons" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleSaveCoupon} className="brut-card h-fit p-5 lg:col-span-4">
            <h2 className="mb-1 border-b-2 border-black pb-2 text-lg font-black uppercase">
              {editingCouponId !== null ? `Edit Coupon #${editingCouponId}` : "Create Coupon"}
            </h2>
            <p className="mb-4 text-xs text-neutral-600">
              {user?.role === "admin"
                ? "Admin coupons apply platform-wide across all sellers."
                : "Seller coupons apply strictly to your own products in a buyer's cart."}
            </p>
            <div className="flex flex-col gap-3">
              <div>
                <label htmlFor="c-code" className="brut-label">
                  Code
                </label>
                <input
                  id="c-code"
                  type="text"
                  required
                  disabled={editingCouponId !== null}
                  value={cCode}
                  onChange={(e) => setCCode(e.target.value.toUpperCase())}
                  placeholder="SPRING20"
                  className="brut-input font-mono uppercase disabled:bg-[#f5f5f0] disabled:text-neutral-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="c-type" className="brut-label">Discount Type</label>
                  <select
                    id="c-type"
                    value={cDiscountType}
                    onChange={(e) => setCDiscountType(e.target.value as DiscountType)}
                    className="brut-input font-mono text-xs uppercase"
                  >
                    <option value="percent">Percent (%)</option>
                    <option value="fixed">Fixed ($)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="c-discount" className="brut-label">
                    {cDiscountType === "fixed" ? "Discount ($)" : "Discount (%)"}
                  </label>
                  <input
                    id="c-discount"
                    type="number"
                    min="0.01"
                    max={cDiscountType === "percent" ? "100" : undefined}
                    step="0.01"
                    required
                    value={cDiscount}
                    onChange={(e) => setCDiscount(e.target.value)}
                    placeholder="15"
                    className="brut-input font-mono"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="c-min" className="brut-label">
                  Min Spend ($)
                </label>
                <input
                  id="c-min"
                  type="number"
                  min="0"
                  step="0.01"
                  value={cMinOrder}
                  onChange={(e) => setCMinOrder(e.target.value)}
                  className="brut-input font-mono"
                />
              </div>
              <div>
                <label htmlFor="c-expiry" className="brut-label">
                  Expiry Date & Time
                </label>
                <input
                  id="c-expiry"
                  type="datetime-local"
                  required
                  value={cExpiry}
                  onChange={(e) => setCExpiry(e.target.value)}
                  className="brut-input font-mono text-xs"
                />
              </div>
              <div>
                <label htmlFor="c-limit" className="brut-label">
                  Usage Limit (Optional)
                </label>
                <input
                  id="c-limit"
                  type="number"
                  min="1"
                  step="1"
                  value={cLimit}
                  onChange={(e) => setCLimit(e.target.value)}
                  placeholder="Unlimited"
                  className="brut-input font-mono"
                />
              </div>
              <div className="mt-2 flex gap-2">
                <button type="submit" disabled={savingCoupon} className="brut-btn brut-btn-accent flex-1">
                  {savingCoupon ? "Saving..." : editingCouponId !== null ? "Save Changes" : "Create Coupon"}
                </button>
                {editingCouponId !== null && (
                  <button type="button" onClick={resetCouponForm} className="brut-btn brut-btn-secondary">
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </form>

          <div className="brut-card overflow-x-auto lg:col-span-8">
            <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[10px] font-bold uppercase tracking-widest">
              Coupons ({coupons.length})
            </div>
            {couponsLoading ? (
              <p className="p-6 font-mono text-xs uppercase">Loading coupons...</p>
            ) : coupons.length === 0 ? (
              <p className="p-8 text-center font-mono text-xs uppercase text-neutral-500">No coupons created yet.</p>
            ) : (
              <table className="w-full min-w-[40rem] text-left font-mono text-xs">
                <thead className="border-b-2 border-black bg-white uppercase">
                  <tr>
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3">Scope</th>
                    <th className="px-4 py-3 text-right">Off</th>
                    <th className="px-4 py-3">Usage</th>
                    <th className="px-4 py-3">Expires</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-black">
                  {coupons.map((coupon) => (
                    <tr key={coupon.id}>
                      <td className="px-4 py-3 font-black">{coupon.code}</td>
                      <td className="px-4 py-3 uppercase">
                        {coupon.seller_id === null ? "Platform" : `Seller #${coupon.seller_id}`}
                      </td>
                      <td className="px-4 py-3 text-right font-bold">
                        {coupon.discount_type === "fixed" ? formatCurrency(coupon.discount) : `${coupon.discount}%`}
                      </td>
                      <td className="px-4 py-3">
                        {coupon.used_count} / {coupon.usage_limit ?? "∞"}
                      </td>
                      <td className="px-4 py-3 text-[11px]">{formatDateTime(coupon.expiry_date)}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block border-2 border-black px-2 py-0.5 text-[10px] font-bold uppercase ${
                            coupon.is_active ? "bg-[#ffe500]" : "bg-neutral-200 text-neutral-600"
                          }`}
                        >
                          {coupon.is_active ? "Active" : "Paused"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-2">
                          <button
                            type="button"
                            onClick={() => startEditCoupon(coupon)}
                            className="brut-btn brut-btn-secondary py-1 text-[10px]"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleCoupon(coupon)}
                            className="brut-btn brut-btn-secondary py-1 text-[10px]"
                          >
                            {coupon.is_active ? "Pause" : "Enable"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCoupon(coupon.id)}
                            className="brut-btn brut-btn-danger py-1 text-[10px]"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === "disputes" && (
        <div className="brut-card">
          {disputesLoading ? (
            <p className="p-6 font-mono text-xs uppercase">Loading disputes...</p>
          ) : disputes.length === 0 ? (
            <p className="p-8 text-center font-mono text-xs uppercase text-neutral-500">
              No disputes involving your products.
            </p>
          ) : (
            <div className="divide-y-2 divide-black">
              {disputes.map((dispute) => (
                <article key={dispute.id} className="p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-mono text-sm font-black uppercase">Dispute #{dispute.id}</span>
                      <DisputeStatusBadge status={dispute.status} />
                      <Link href={`/orders/${dispute.order_id}`} className="font-mono text-xs font-bold underline">
                        Order #{dispute.order_id}
                      </Link>
                    </div>
                    <span className="font-mono text-[11px] text-neutral-500">{formatDateTime(dispute.created_at)}</span>
                  </div>
                  <p className="mt-3 text-sm">
                    <span className="font-mono text-xs font-bold uppercase text-neutral-500">Reason: </span>
                    {dispute.reason}
                  </p>
                  {dispute.seller_response && (
                    <div className="mt-2 border-l-4 border-black bg-[#fffef0] p-3 text-xs">
                      <strong className="font-mono uppercase">Your Response: </strong>
                      {dispute.seller_response}
                    </div>
                  )}
                  {dispute.admin_response && (
                    <div className="mt-2 border-2 border-black bg-[#f5f5f0] p-3 text-xs">
                      <strong className="font-mono uppercase">Admin Decision: </strong>
                      {dispute.admin_response}
                    </div>
                  )}
                  {dispute.status !== "Resolved" && dispute.status !== "Rejected" && (
                    replyingDisputeId === dispute.id ? (
                      <form onSubmit={(e) => handleDisputeReply(e, dispute.id)} className="mt-3 flex flex-col gap-2">
                        <textarea
                          rows={2}
                          required
                          value={disputeReplyText}
                          onChange={(e) => setDisputeReplyText(e.target.value)}
                          placeholder="Provide context or resolution details for admin review..."
                          className="brut-input resize-y text-xs"
                        />
                        <div className="flex gap-2">
                          <button type="submit" disabled={savingDisputeReply} className="brut-btn brut-btn-primary py-1 text-[10px]">
                            {savingDisputeReply ? "Sending..." : "Submit Response"}
                          </button>
                          <button type="button" onClick={() => setReplyingDisputeId(null)} className="brut-btn brut-btn-secondary py-1 text-[10px]">
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setReplyingDisputeId(dispute.id);
                          setDisputeReplyText(dispute.seller_response || "");
                        }}
                        className="brut-btn brut-btn-secondary mt-3 py-1 text-[10px]"
                      >
                        {dispute.seller_response ? "Edit Response" : "Respond"}
                      </button>
                    )
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "orders" && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {["", "Placed", "Packed", "Shipped", "Delivered", "Cancelled", "Refunded", "Failed"].map((status) => (
              <button
                key={status || "ALL"}
                type="button"
                onClick={() => {
                  setOrdersStatus(status);
                  setOrdersPage(1);
                }}
                className={`cursor-pointer border-2 border-black px-3 py-1.5 font-mono text-[11px] font-bold uppercase ${
                  ordersStatus === status ? "bg-[#ffe500]" : "bg-white hover:bg-[#f5f5f0]"
                }`}
              >
                {status || "All"}
              </button>
            ))}
          </div>

          <div className="brut-card overflow-x-auto">
            {ordersLoading ? (
              <p className="p-6 font-mono text-xs uppercase">Loading orders...</p>
            ) : orders.length === 0 ? (
              <p className="p-8 text-center font-mono text-xs uppercase text-neutral-500">No matching orders.</p>
            ) : (
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="border-b-2 border-black bg-[#f5f5f0] font-mono text-[10px] uppercase tracking-widest">
                  <tr>
                    <th className="px-4 py-3">Order</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Items</th>
                    <th className="px-4 py-3 text-right">Subtotal</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3 text-right">View</th>
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-black">
                  {orders.map((order) => (
                    <tr key={order.id}>
                      <td className="px-4 py-3 font-mono font-black">#{order.id}</td>
                      <td className="px-4 py-3">
                        <OrderStatusBadge status={order.status} />
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {(order.items || []).map((item) => (
                          <div key={item.id}>
                            {item.quantity} × {item.product?.title || `#${item.product_id}`}
                          </div>
                        ))}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold">
                        {formatCurrency(order.seller_subtotal ?? order.total_amount ?? 0)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-neutral-600">
                        {formatDateTime(order.created_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link href={`/orders/${order.id}`} className="brut-btn brut-btn-secondary py-1 text-[10px]">
                          Details →
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <Pagination page={ordersPage} limit={15} total={ordersTotal} onPageChange={setOrdersPage} />
        </div>
      )}
    </div>
  );
}
