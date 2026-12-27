"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/format";
import type {
  AnalyticsRange,
  Coupon,
  DiscountType,
  DisputeStatus,
  DisputesListResponse,
  DisputeSummary,
  GenerateDescriptionResponse,
  PaginatedResponse,
  PlatformAnalytics,
  Product,
  RefundsListResponse,
  RefundSummary,
  Role,
  User,
} from "@/lib/types";
import { AnalyticsRangeToggle, GrowthDeltaBadge, OrderStatusBars, RevenueBarChart } from "@/components/MiniCharts";
import { Pagination } from "@/components/Pagination";
import { DisputeStatusBadge, OrderStatusBadge, RefundStatusBadge, RoleBadge, StockBadge } from "@/components/StatusBadge";

type Tab = "analytics" | "users" | "products" | "coupons" | "refunds" | "disputes";

export default function AdminPage() {
  const { user: currentAdmin } = useAuth();
  const { pushToast } = useToast();

  const [tab, setTab] = useState<Tab>("analytics");
  const [refreshTick, setRefreshTick] = useState(0);
  const [loadedKey, setLoadedKey] = useState("");

  // Analytics
  const [analytics, setAnalytics] = useState<PlatformAnalytics | null>(null);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const [analyticsRange, setAnalyticsRange] = useState<AnalyticsRange>("30d");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [appliedCustom, setAppliedCustom] = useState<{ start: string; end: string } | null>(null);

  // Users
  const [users, setUsers] = useState<User[]>([]);
  const [usersTotal, setUsersTotal] = useState(0);
  const [usersPage, setUsersPage] = useState(1);
  const [userSearch, setUserSearch] = useState("");
  const [userRoleFilter, setUserRoleFilter] = useState("");
  const [userActiveFilter, setUserActiveFilter] = useState("");

  // Products
  const [products, setProducts] = useState<Product[]>([]);
  const [productsTotal, setProductsTotal] = useState(0);
  const [productsPage, setProductsPage] = useState(1);
  const [productSearch, setProductSearch] = useState("");
  const [productSellerFilter, setProductSellerFilter] = useState("");
  const [productStockFilter, setProductStockFilter] = useState("");
  const [creatingProduct, setCreatingProduct] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editCategory, setEditCategory] = useState("General");
  const [editSKU, setEditSKU] = useState("");
  const [editImageURL, setEditImageURL] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editStock, setEditStock] = useState("");
  const [editThreshold, setEditThreshold] = useState("5");
  const [savingProduct, setSavingProduct] = useState(false);
  const [aiDescTone, setAiDescTone] = useState<"concise" | "editorial" | "technical">("concise");
  const [generatingDesc, setGeneratingDesc] = useState(false);
  const [prevAiDescription, setPrevAiDescription] = useState<string | null>(null);

  // Coupons
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [cCode, setCCode] = useState("");
  const [cType, setCType] = useState<DiscountType>("percent");
  const [cDiscount, setCDiscount] = useState("");
  const [cExpiry, setCExpiry] = useState("");
  const [cMinOrder, setCMinOrder] = useState("0");
  const [cLimit, setCLimit] = useState("");
  const [savingCoupon, setSavingCoupon] = useState(false);

  // Refunds
  const [refunds, setRefunds] = useState<RefundSummary[]>([]);
  const [refundsTotal, setRefundsTotal] = useState(0);
  const [refundsPage, setRefundsPage] = useState(1);
  const [refundStatusFilter, setRefundStatusFilter] = useState("");
  const [selectedRefundId, setSelectedRefundId] = useState<number | null>(null);
  const [refundDecision, setRefundDecision] = useState<"Approved" | "Processed" | "Rejected">("Processed");
  const [refundNoteInput, setRefundNoteInput] = useState("");
  const [refundRestock, setRefundRestock] = useState(false);
  const [refundCarrier, setRefundCarrier] = useState("");
  const [refundTracking, setRefundTracking] = useState("");
  const [savingRefund, setSavingRefund] = useState(false);

  // Disputes
  const [disputes, setDisputes] = useState<DisputeSummary[]>([]);
  const [disputesTotal, setDisputesTotal] = useState(0);
  const [disputesPage, setDisputesPage] = useState(1);
  const [disputeStatusFilter, setDisputeStatusFilter] = useState("");
  const [selectedDisputeId, setSelectedDisputeId] = useState<number | null>(null);
  const [disputeStatusInput, setDisputeStatusInput] = useState<DisputeStatus>("Resolved");
  const [disputeResponseInput, setDisputeResponseInput] = useState("");
  const [disputeCreateRefund, setDisputeCreateRefund] = useState(false);
  const [savingDispute, setSavingDispute] = useState(false);

  const customKey = appliedCustom ? `${appliedCustom.start}:${appliedCustom.end}` : "";
  const currentKey =
    tab === "analytics"
      ? `analytics:${analyticsRange}:${customKey}:${refreshTick}`
      : tab === "users"
        ? `users:${usersPage}:${userSearch.trim()}:${userRoleFilter}:${userActiveFilter}:${refreshTick}`
        : tab === "products"
          ? `products:${productsPage}:${productSearch.trim()}:${productSellerFilter.trim()}:${productStockFilter}:${refreshTick}`
          : tab === "coupons"
            ? `coupons:${refreshTick}`
            : tab === "refunds"
              ? `refunds:${refundsPage}:${refundStatusFilter}:${refreshTick}`
              : `disputes:${disputesPage}:${disputeStatusFilter}:${refreshTick}`;
  const isCurrentLoading = loadedKey !== currentKey;
  const analyticsLoading = tab === "analytics" && isCurrentLoading;
  const usersLoading = tab === "users" && isCurrentLoading;
  const productsLoading = tab === "products" && isCurrentLoading;
  const couponsLoading = tab === "coupons" && isCurrentLoading;
  const refundsLoading = tab === "refunds" && isCurrentLoading;
  const disputesLoading = tab === "disputes" && isCurrentLoading;

  useEffect(() => {
    let cancelled = false;
    async function run() {
      try {
        if (tab === "analytics") {
          setAnalyticsError(null);
          const qs = appliedCustom
            ? `start_date=${appliedCustom.start}&end_date=${appliedCustom.end}`
            : `range=${analyticsRange}`;
          const data = await apiFetch<PlatformAnalytics>(`/analytics?${qs}`);
          if (!cancelled) setAnalytics(data);
        } else if (tab === "users") {
          const params = new URLSearchParams();
          params.set("page", String(usersPage));
          params.set("limit", "15");
          if (userSearch.trim()) params.set("search", userSearch.trim());
          if (userRoleFilter) params.set("role", userRoleFilter);
          if (userActiveFilter) params.set("is_active", userActiveFilter);
          const data = await apiFetch<PaginatedResponse<User>>(`/admin/users?${params.toString()}`);
          if (!cancelled) {
            setUsers(data.items || []);
            setUsersTotal(data.total || 0);
          }
        } else if (tab === "products") {
          const params = new URLSearchParams();
          params.set("page", String(productsPage));
          params.set("limit", "15");
          if (productSearch.trim()) params.set("search", productSearch.trim());
          if (productSellerFilter.trim()) params.set("seller_id", productSellerFilter.trim());
          if (productStockFilter) params.set("in_stock", productStockFilter);
          const data = await apiFetch<PaginatedResponse<Product>>(`/products?${params.toString()}`);
          if (!cancelled) {
            setProducts(data.items || []);
            setProductsTotal(data.total || 0);
          }
        } else if (tab === "coupons") {
          const data = await apiFetch<{ coupons: Coupon[] }>("/coupons");
          if (!cancelled) {
            setCoupons(data.coupons || []);
          }
        } else if (tab === "refunds") {
          const params = new URLSearchParams();
          params.set("page", String(refundsPage));
          params.set("limit", "15");
          if (refundStatusFilter) params.set("status", refundStatusFilter);
          const data = await apiFetch<RefundsListResponse>(`/refunds?${params.toString()}`);
          if (!cancelled) {
            setRefunds(data.refunds || []);
            setRefundsTotal(data.total || 0);
          }
        } else if (tab === "disputes") {
          const params = new URLSearchParams();
          params.set("page", String(disputesPage));
          params.set("limit", "15");
          if (disputeStatusFilter) params.set("status", disputeStatusFilter);
          const data = await apiFetch<DisputesListResponse>(`/admin/disputes?${params.toString()}`);
          if (!cancelled) {
            setDisputes(data.disputes || []);
            setDisputesTotal(data.total || 0);
          }
        }
      } catch (err) {
        if (!cancelled) {
          const msg = getErrorMessage(err, `Failed to load ${tab}`);
          if (tab === "analytics") {
            setAnalyticsError(msg);
          }
          pushToast(msg, "error");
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
    usersPage,
    userSearch,
    userRoleFilter,
    userActiveFilter,
    productsPage,
    productSearch,
    productSellerFilter,
    productStockFilter,
    refundsPage,
    refundStatusFilter,
    disputesPage,
    disputeStatusFilter,
    pushToast,
  ]);

  function reloadCurrentTab() {
    setRefreshTick((t) => t + 1);
  }

  async function handleRoleChange(userId: number, role: Role) {
    try {
      await apiFetch(`/admin/users/${userId}`, {
        method: "PATCH",
        body: { role },
      });
      pushToast(`Updated user #${userId} role to ${role}`, "success");
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to change role"), "error");
    }
  }

  async function handleToggleActive(target: User) {
    try {
      await apiFetch(`/admin/users/${target.id}`, {
        method: "PATCH",
        body: { is_active: !target.is_active },
      });
      pushToast(`User #${target.id} ${target.is_active ? "deactivated" : "reactivated"}`, "info");
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to update user status"), "error");
    }
  }

  async function handleDeleteUser(userId: number) {
    if (!window.confirm(`Ban and delete user #${userId}?`)) return;
    try {
      await apiFetch(`/admin/users/${userId}`, { method: "DELETE" });
      pushToast(`User #${userId} deleted`, "info");
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to delete user"), "error");
    }
  }

  function openCreateProduct() {
    setEditingProduct(null);
    setCreatingProduct(true);
    setEditTitle("");
    setEditDescription("");
    setEditCategory("General");
    setEditSKU("");
    setEditImageURL("");
    setEditPrice("");
    setEditStock("10");
    setEditThreshold("5");
    setPrevAiDescription(null);
  }

  function openEditProduct(product: Product) {
    setCreatingProduct(false);
    setEditingProduct(product);
    setEditTitle(product.title);
    setEditDescription(product.description || "");
    setEditCategory(product.category || "General");
    setEditSKU(product.sku || "");
    setEditImageURL(product.image_url || "");
    setEditPrice(String(product.price));
    setEditStock(String(product.stock));
    setEditThreshold(String(product.low_stock_threshold ?? 5));
    setPrevAiDescription(null);
  }

  async function handleSaveProduct(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingProduct && !creatingProduct) return;
    setSavingProduct(true);
    try {
      const body = {
        title: editTitle.trim(),
        description: editDescription.trim(),
        category: editCategory.trim() || "General",
        sku: editSKU.trim(),
        image_url: editImageURL.trim(),
        price: Number(editPrice),
        stock: parseInt(editStock, 10),
        low_stock_threshold: editThreshold.trim() === "" ? 5 : parseInt(editThreshold, 10),
      };
      if (editingProduct) {
        await apiFetch(`/products/${editingProduct.id}`, { method: "PUT", body });
        pushToast(`Updated product #${editingProduct.id}`, "success");
      } else {
        await apiFetch("/products", { method: "POST", body });
        pushToast("Product created", "success");
      }
      setEditingProduct(null);
      setCreatingProduct(false);
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to save product"), "error");
    } finally {
      setSavingProduct(false);
    }
  }

  async function handleCreateAdminCoupon(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const expiryDate = new Date(cExpiry);
    if (Number.isNaN(expiryDate.getTime())) {
      pushToast("Choose a valid future expiry date", "error");
      return;
    }
    setSavingCoupon(true);
    try {
      const body: Record<string, unknown> = {
        code: cCode.trim().toUpperCase(),
        discount_type: cType,
        discount: Number(cDiscount),
        expiry_date: expiryDate.toISOString(),
        min_order_amount: Number(cMinOrder || 0),
      };
      if (cLimit.trim()) body.usage_limit = parseInt(cLimit, 10);
      await apiFetch("/coupons", { method: "POST", body });
      setCCode("");
      setCDiscount("");
      setCExpiry("");
      setCMinOrder("0");
      setCLimit("");
      pushToast("Platform coupon created", "success");
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to create coupon"), "error");
    } finally {
      setSavingCoupon(false);
    }
  }

  async function handleToggleCoupon(cp: Coupon) {
    try {
      await apiFetch(`/coupons/${cp.id}`, { method: "PATCH", body: { is_active: !cp.is_active } });
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to update coupon"), "error");
    }
  }

  async function handleDeleteCoupon(id: number) {
    if (!window.confirm("Delete this coupon?")) return;
    try {
      await apiFetch(`/coupons/${id}`, { method: "DELETE" });
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to delete coupon"), "error");
    }
  }

  async function handleGenerateDescription() {
    if (!editTitle.trim()) {
      pushToast("Enter a product title before generating a description", "info");
      return;
    }
    setGeneratingDesc(true);
    try {
      const res = await apiFetch<GenerateDescriptionResponse>("/ai/generate-description", {
        method: "POST",
        body: {
          title: editTitle.trim(),
          highlights: editDescription.trim(),
          price: Number(editPrice) > 0 ? Number(editPrice) : undefined,
          tone: aiDescTone,
        },
      });
      setPrevAiDescription(editDescription);
      setEditDescription(res.description);
      pushToast(
        res.mode === "live" ? `Description drafted via ${res.provider}` : "Description drafted locally",
        "success"
      );
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to generate description"), "error");
    } finally {
      setGeneratingDesc(false);
    }
  }

  function openRefundEditor(rf: RefundSummary) {
    setSelectedRefundId(rf.id);
    setRefundDecision("Processed");
    setRefundNoteInput(rf.admin_note || "");
    const isFullRefund = (rf.order_total ?? 0) > 0 && (rf.amount ?? 0) >= (rf.order_total ?? 0) - 0.005;
    setRefundRestock(Boolean(rf.restock_items && isFullRefund && !rf.order_items_restocked));
    setRefundCarrier(rf.return_carrier || "");
    setRefundTracking(rf.return_tracking_number || "");
  }

  async function handleProcessRefund(e: React.FormEvent<HTMLFormElement>, refundId: number) {
    e.preventDefault();
    setSavingRefund(true);
    try {
      await apiFetch(`/admin/refunds/${refundId}`, {
        method: "PATCH",
        body: {
          status: refundDecision,
          admin_note: refundNoteInput.trim(),
          restock_items: refundRestock,
          return_carrier: refundCarrier.trim(),
          return_tracking_number: refundTracking.trim(),
        },
      });
      pushToast(`Refund #${refundId} updated to ${refundDecision}`, "success");
      setSelectedRefundId(null);
      setRefundNoteInput("");
      setRefundCarrier("");
      setRefundTracking("");
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to process refund"), "error");
    } finally {
      setSavingRefund(false);
    }
  }

  async function handleDeleteProduct(productId: number) {
    if (!window.confirm(`Delete product #${productId}?`)) return;
    try {
      await apiFetch(`/products/${productId}`, { method: "DELETE" });
      pushToast(`Product #${productId} deleted`, "info");
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to delete product"), "error");
    }
  }

  function openDisputeEditor(dispute: DisputeSummary) {
    setSelectedDisputeId(dispute.id);
    setDisputeStatusInput(dispute.status === "Open" ? "Resolved" : dispute.status);
    setDisputeResponseInput(dispute.admin_response || "");
    setDisputeCreateRefund(false);
  }

  async function handleUpdateDispute(e: React.FormEvent<HTMLFormElement>, disputeId: number) {
    e.preventDefault();
    setSavingDispute(true);
    try {
      await apiFetch(`/admin/disputes/${disputeId}`, {
        method: "PATCH",
        body: {
          status: disputeStatusInput,
          admin_response: disputeResponseInput.trim(),
          create_refund: disputeStatusInput === "Resolved" && disputeCreateRefund,
        },
      });
      pushToast(`Dispute #${disputeId} updated`, "success");
      setSelectedDisputeId(null);
      setDisputeResponseInput("");
      setDisputeCreateRefund(false);
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to update dispute"), "error");
    } finally {
      setSavingDispute(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="brut-card-shadow flex flex-col justify-between gap-4 bg-white p-6 md:flex-row md:items-end">
        <div>
          <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest">
            System Administration
          </p>
          <h1 className="text-3xl font-black uppercase tracking-tight md:text-4xl">Platform Admin Console</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {(["analytics", "users", "products", "coupons", "refunds", "disputes"] as Tab[]).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setTab(item)}
              className={`brut-btn ${tab === item ? "brut-btn-primary" : "brut-btn-secondary"}`}
            >
              {item}
            </button>
          ))}
        </div>
      </section>

      {tab === "analytics" && (
        <div className="flex flex-col gap-6">
          {analyticsLoading ? (
            <div className="brut-card p-8 font-mono text-xs font-bold uppercase">Loading Platform Analytics...</div>
          ) : analyticsError ? (
            <div className="brut-card flex flex-wrap items-center justify-between gap-3 border-[#b91c1c] bg-[#fef2f2] p-6">
              <p className="font-mono text-xs font-bold text-[#b91c1c]">{analyticsError}</p>
              <button
                type="button"
                onClick={() => setRefreshTick((t) => t + 1)}
                className="brut-btn brut-btn-secondary py-1.5 text-[10px]"
              >
                Retry
              </button>
            </div>
          ) : !analytics ? (
            <div className="brut-card p-8 font-mono text-xs font-bold uppercase">Analytics unavailable.</div>
          ) : (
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
                    href={`/api/analytics/export?${appliedCustom ? `start_date=${appliedCustom.start}&end_date=${appliedCustom.end}` : `range=${analyticsRange}`}`}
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
                    {analytics.sales.period_orders ?? analytics.orders.successful_count}
                  </p>
                  <p className="mt-1 font-mono text-[10px] uppercase text-[#b91c1c]">
                    {analytics.orders.failed_count} failed · {analytics.orders.successful_count} active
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
                    Disputes & Refunds
                  </p>
                  <p className="mt-2 font-mono text-3xl font-black">
                    {analytics.disputes.open_count +
                      analytics.disputes.under_review_count +
                      (analytics.refunds_and_cancellations?.open_refund_requests ?? 0)}
                  </p>
                  <p className="mt-1 font-mono text-[10px] uppercase text-neutral-600">
                    {analytics.refunds_and_cancellations?.open_refund_requests ?? 0} open refunds ·{" "}
                    {analytics.users.total} users
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="lg:col-span-7">
                  <RevenueBarChart
                    data={analytics.sales.revenue_trend}
                    ordersTrend={analytics.sales.orders_trend}
                    title={`${analyticsRange.toUpperCase()} Net Delivered Revenue (UTC)`}
                    rangeLabel={analyticsRange.toUpperCase()}
                  />
                </div>
                <div className="lg:col-span-5">
                  <OrderStatusBars byStatus={analytics.orders.by_status} />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                <div className="brut-card p-5">
                  <h3 className="mb-3 border-b-2 border-black pb-2 text-base font-black uppercase">
                    Cancellations & Refunds
                  </h3>
                  <dl className="flex flex-col gap-2 font-mono text-xs uppercase">
                    <div className="flex justify-between border-b border-neutral-200 pb-1.5">
                      <dt className="text-neutral-600">Cancelled</dt>
                      <dd className="font-black">
                        {analytics.refunds_and_cancellations?.cancelled_count ?? 0} (
                        {analytics.refunds_and_cancellations?.cancellation_rate_pct ?? 0}%)
                      </dd>
                    </div>
                    <div className="flex justify-between border-b border-neutral-200 pb-1.5">
                      <dt className="text-neutral-600">Refunded</dt>
                      <dd className="font-black">
                        {analytics.refunds_and_cancellations?.refunded_count ?? 0} (
                        {analytics.refunds_and_cancellations?.refund_rate_pct ?? 0}%)
                      </dd>
                    </div>
                    <div className="flex justify-between border-b border-neutral-200 pb-1.5">
                      <dt className="text-neutral-600">Refunded Total</dt>
                      <dd className="font-black text-[#b91c1c]">
                        {formatCurrency(analytics.refunds_and_cancellations?.refunded_amount ?? 0)}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-neutral-600">Pending Requests</dt>
                      <dd className="font-black">{analytics.refunds_and_cancellations?.open_refund_requests ?? 0}</dd>
                    </div>
                  </dl>
                </div>

                <div className="brut-card p-5">
                  <h3 className="mb-3 border-b-2 border-black pb-2 text-base font-black uppercase">Coupon Impact</h3>
                  <p className="mb-3 font-mono text-xs text-neutral-600">
                    {analytics.coupon_impact?.orders_with_coupons ?? 0} orders ·{" "}
                    <strong className="text-black">
                      {formatCurrency(analytics.coupon_impact?.total_discounts ?? 0)}
                    </strong>{" "}
                    discounted (avg {formatCurrency(analytics.coupon_impact?.avg_discount_per_order ?? 0)})
                  </p>
                  {!analytics.coupon_impact || analytics.coupon_impact.top_coupons.length === 0 ? (
                    <p className="font-mono text-xs uppercase text-neutral-500">No coupons redeemed yet.</p>
                  ) : (
                    <ul className="divide-y border-t-2 border-black font-mono text-xs">
                      {analytics.coupon_impact.top_coupons.map((cp) => (
                        <li key={cp.code} className="flex items-center justify-between py-2">
                          <span className="font-bold">{cp.code}</span>
                          <span>
                            {cp.uses}× · -{formatCurrency(cp.total_discount)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="brut-card p-5">
                  <h3 className="mb-3 border-b-2 border-black pb-2 text-base font-black uppercase">
                    Seller Leaderboard
                  </h3>
                  {!analytics.seller_leaderboard || analytics.seller_leaderboard.length === 0 ? (
                    <p className="font-mono text-xs uppercase text-neutral-500">No delivered seller sales yet.</p>
                  ) : (
                    <ul className="divide-y font-mono text-xs">
                      {analytics.seller_leaderboard.map((row) => (
                        <li key={row.seller_id} className="flex items-center justify-between gap-2 py-2">
                          <div className="min-w-0">
                            <p className="truncate font-sans font-bold">{row.seller_name}</p>
                            <p className="text-[10px] text-neutral-500">
                              {row.orders} ord · {row.units_sold} units
                            </p>
                          </div>
                          <span className="shrink-0 font-black">{formatCurrency(row.revenue)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {analytics.category_breakdown && analytics.category_breakdown.length > 0 && (
                <div className="brut-card">
                  <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[10px] font-bold uppercase tracking-widest">
                    Sales by Category
                  </div>
                  <div className="grid grid-cols-2 divide-y-2 divide-black sm:grid-cols-3 lg:grid-cols-4">
                    {analytics.category_breakdown.map((row) => (
                      <div key={row.category} className="border-r border-neutral-200 px-4 py-3 text-xs">
                        <p className="font-bold">{row.category}</p>
                        <p className="font-mono text-[11px] text-neutral-600">
                          {row.units_sold} units · {formatCurrency(row.revenue)}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                <div className="brut-card p-5">
                  <h3 className="mb-3 border-b-2 border-black pb-2 text-base font-black uppercase">Users by Role</h3>
                  <dl className="flex flex-col gap-2 font-mono text-xs uppercase">
                    {(["buyer", "seller", "operations", "admin"] as Role[]).map((role) => (
                      <div key={role} className="flex items-center justify-between border-b border-neutral-200 pb-1.5">
                        <dt>
                          <RoleBadge role={role} />
                        </dt>
                        <dd className="text-base font-black">{analytics.users.by_role[role] || 0}</dd>
                      </div>
                    ))}
                  </dl>
                </div>

                <div className="brut-card">
                  <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[10px] font-bold uppercase tracking-widest">
                    Top Products
                  </div>
                  {analytics.top_products.length === 0 ? (
                    <p className="p-5 font-mono text-xs uppercase text-neutral-500">No delivered orders yet.</p>
                  ) : (
                    <ul className="divide-y-2 divide-black">
                      {analytics.top_products.map((item) => (
                        <li key={item.product_id} className="flex items-center justify-between px-4 py-3 text-xs">
                          <div>
                            <p className="font-bold">{item.title}</p>
                            <p className="font-mono text-[10px] text-neutral-500">{item.units_sold} units</p>
                          </div>
                          <span className="font-mono font-black">{formatCurrency(item.revenue)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="brut-card">
                  <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[10px] font-bold uppercase tracking-widest">
                    Inventory Alerts ({analytics.inventory.total_units_in_stock} units total)
                  </div>
                  {analytics.inventory.out_of_stock_items.length === 0 &&
                  analytics.inventory.low_stock_items.length === 0 ? (
                    <p className="p-5 font-mono text-xs uppercase text-neutral-500">Inventory healthy.</p>
                  ) : (
                    <ul className="divide-y-2 divide-black">
                      {[...analytics.inventory.out_of_stock_items, ...analytics.inventory.low_stock_items].map((p) => (
                        <li key={p.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                          <span className="truncate font-bold">{p.title}</span>
                          <StockBadge stock={p.stock} threshold={p.low_stock_threshold ?? 5} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {tab === "users" && (
        <div className="flex flex-col gap-4">
          <div className="brut-card grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
            <input
              type="text"
              value={userSearch}
              onChange={(e) => {
                setUserSearch(e.target.value);
                setUsersPage(1);
              }}
              placeholder="Search name or email..."
              className="brut-input md:col-span-2"
            />
            <select
              value={userRoleFilter}
              onChange={(e) => {
                setUserRoleFilter(e.target.value);
                setUsersPage(1);
              }}
              className="brut-input font-mono text-xs uppercase"
            >
              <option value="">All Roles</option>
              <option value="buyer">Buyer</option>
              <option value="seller">Seller</option>
              <option value="operations">Operations</option>
              <option value="admin">Admin</option>
            </select>
            <select
              value={userActiveFilter}
              onChange={(e) => {
                setUserActiveFilter(e.target.value);
                setUsersPage(1);
              }}
              className="brut-input font-mono text-xs uppercase"
            >
              <option value="">All Statuses</option>
              <option value="true">Active Only</option>
              <option value="false">Deactivated Only</option>
            </select>
          </div>

          <div className="brut-card overflow-x-auto">
            {usersLoading ? (
              <p className="p-6 font-mono text-xs uppercase">Loading users...</p>
            ) : users.length === 0 ? (
              <p className="p-8 text-center font-mono text-xs uppercase text-neutral-500">No matching users.</p>
            ) : (
              <table className="w-full min-w-[46rem] text-left text-sm">
                <thead className="border-b-2 border-black bg-[#f5f5f0] font-mono text-[10px] uppercase tracking-widest">
                  <tr>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Joined</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-black">
                  {users.map((u) => {
                    const isSelf = currentAdmin?.id === u.id;
                    return (
                      <tr key={u.id}>
                        <td className="px-4 py-3">
                          <p className="font-bold">
                            {u.name} {isSelf && <span className="font-mono text-[10px] uppercase">(You)</span>}
                          </p>
                          <p className="font-mono text-xs text-neutral-600">{u.email}</p>
                        </td>
                        <td className="px-4 py-3">
                          <select
                            disabled={isSelf}
                            value={u.role}
                            onChange={(e) => handleRoleChange(u.id, e.target.value as Role)}
                            className="border-2 border-black bg-white px-2 py-1 font-mono text-xs font-bold uppercase disabled:opacity-50"
                          >
                            <option value="buyer">buyer</option>
                            <option value="seller">seller</option>
                            <option value="operations">operations</option>
                            <option value="admin">admin</option>
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block border-2 border-black px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                              u.is_active ? "bg-[#ffe500]" : "bg-[#b91c1c] text-white border-[#b91c1c]"
                            }`}
                          >
                            {u.is_active ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-neutral-600">{formatDate(u.created_at)}</td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex gap-2">
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => handleToggleActive(u)}
                              className="brut-btn brut-btn-secondary py-1 text-[10px]"
                            >
                              {u.is_active ? "Deactivate" : "Reactivate"}
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => handleDeleteUser(u.id)}
                              className="brut-btn brut-btn-danger py-1 text-[10px]"
                            >
                              Ban/Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
          <Pagination page={usersPage} limit={15} total={usersTotal} onPageChange={setUsersPage} />
        </div>
      )}

      {tab === "products" && (
        <div className="flex flex-col gap-4">
          <div className="brut-card flex flex-wrap items-center gap-3 p-4">
            <input
              type="text"
              value={productSearch}
              onChange={(e) => {
                setProductSearch(e.target.value);
                setProductsPage(1);
              }}
              placeholder="Search all marketplace products..."
              className="brut-input min-w-[14rem] flex-1"
            />
            <input
              type="number"
              min="1"
              value={productSellerFilter}
              onChange={(e) => {
                setProductSellerFilter(e.target.value);
                setProductsPage(1);
              }}
              placeholder="Seller ID"
              className="brut-input w-28 font-mono"
            />
            <select
              value={productStockFilter}
              onChange={(e) => {
                setProductStockFilter(e.target.value);
                setProductsPage(1);
              }}
              className="brut-input w-36 font-mono text-xs uppercase"
            >
              <option value="">All Stock</option>
              <option value="true">In Stock</option>
              <option value="false">Out of Stock</option>
            </select>
            <button type="button" onClick={openCreateProduct} className="brut-btn brut-btn-accent">
              + New Product
            </button>
          </div>

          {(editingProduct || creatingProduct) && (
            <form onSubmit={handleSaveProduct} className="brut-card-shadow grid grid-cols-1 gap-3 bg-[#fffef0] p-5 md:grid-cols-12 md:items-end">
              <div className="md:col-span-5">
                <label className="brut-label">{editingProduct ? `Title (Product #${editingProduct.id})` : "Title (New Product)"}</label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="brut-input"
                />
              </div>
              <div className="md:col-span-2">
                <label className="brut-label">Price ($)</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={editPrice}
                  onChange={(e) => setEditPrice(e.target.value)}
                  className="brut-input font-mono"
                />
              </div>
              <div className="md:col-span-2">
                <label className="brut-label">Stock</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={editStock}
                  onChange={(e) => setEditStock(e.target.value)}
                  className="brut-input font-mono"
                />
              </div>
              <div className="flex gap-2 md:col-span-3">
                <button type="submit" disabled={savingProduct} className="brut-btn brut-btn-primary flex-1">
                  {savingProduct ? "Saving..." : "Save"}
                </button>
                <button type="button" onClick={() => { setEditingProduct(null); setCreatingProduct(false); }} className="brut-btn brut-btn-secondary">
                  Cancel
                </button>
              </div>
              <div className="md:col-span-3">
                <label className="brut-label">Category</label>
                <input type="text" maxLength={60} value={editCategory} onChange={(e) => setEditCategory(e.target.value)} className="brut-input" />
              </div>
              <div className="md:col-span-3">
                <label className="brut-label">SKU (Optional)</label>
                <input type="text" maxLength={60} value={editSKU} onChange={(e) => setEditSKU(e.target.value)} className="brut-input font-mono" />
              </div>
              <div className="md:col-span-6">
                <label className="brut-label">Image URL (Optional)</label>
                <input type="text" maxLength={500} value={editImageURL} onChange={(e) => setEditImageURL(e.target.value)} placeholder="https://... or /images/item.jpg" className="brut-input font-mono text-xs" />
              </div>
              <div className="md:col-span-9">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="brut-label mb-0">Description</label>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={aiDescTone}
                      onChange={(e) => setAiDescTone(e.target.value as "concise" | "editorial" | "technical")}
                      aria-label="AI description tone"
                      className="border border-black bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase outline-none"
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
                          setEditDescription(prevAiDescription);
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
                  rows={3}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  placeholder="Product specs, materials, dimensions..."
                  className="brut-input resize-y"
                />
              </div>
              <div className="md:col-span-3">
                <label className="brut-label">Low-Stock Threshold</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={editThreshold}
                  onChange={(e) => setEditThreshold(e.target.value)}
                  className="brut-input font-mono"
                />
              </div>
            </form>
          )}

          <div className="brut-card overflow-x-auto">
            {productsLoading ? (
              <p className="p-6 font-mono text-xs uppercase">Loading products...</p>
            ) : products.length === 0 ? (
              <p className="p-8 text-center font-mono text-xs uppercase text-neutral-500">No products found.</p>
            ) : (
              <table className="w-full min-w-[42rem] text-left text-sm">
                <thead className="border-b-2 border-black bg-[#f5f5f0] font-mono text-[10px] uppercase tracking-widest">
                  <tr>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">Seller</th>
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
                        <p className="font-mono text-[10px] text-neutral-500">ID #{product.id}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">{product.seller_name || `#${product.seller_id}`}</td>
                      <td className="px-4 py-3 text-right font-mono font-bold">{formatCurrency(product.price)}</td>
                      <td className="px-4 py-3">
                        <StockBadge stock={product.stock} threshold={product.low_stock_threshold ?? 5} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-2">
                          <button
                            type="button"
                            onClick={() => openEditProduct(product)}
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
      )}

      {tab === "coupons" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleCreateAdminCoupon} className="brut-card h-fit p-5 lg:col-span-4">
            <h2 className="mb-3 border-b-2 border-black pb-2 text-lg font-black uppercase">Create Platform Coupon</h2>
            <div className="flex flex-col gap-3">
              <div>
                <label className="brut-label">Code</label>
                <input type="text" required value={cCode} onChange={(e) => setCCode(e.target.value.toUpperCase())} placeholder="SAVE10" className="brut-input font-mono uppercase" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="brut-label">Type</label>
                  <select value={cType} onChange={(e) => setCType(e.target.value as DiscountType)} className="brut-input font-mono text-xs uppercase">
                    <option value="percent">Percent (%)</option>
                    <option value="fixed">Fixed ($)</option>
                  </select>
                </div>
                <div>
                  <label className="brut-label">Value</label>
                  <input type="number" min="0.01" max={cType === "percent" ? "100" : undefined} step="0.01" required value={cDiscount} onChange={(e) => setCDiscount(e.target.value)} className="brut-input font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="brut-label">Min Spend ($)</label>
                  <input type="number" min="0" step="0.01" value={cMinOrder} onChange={(e) => setCMinOrder(e.target.value)} className="brut-input font-mono" />
                </div>
                <div>
                  <label className="brut-label">Usage Limit</label>
                  <input type="number" min="1" step="1" value={cLimit} onChange={(e) => setCLimit(e.target.value)} placeholder="∞" className="brut-input font-mono" />
                </div>
              </div>
              <div>
                <label className="brut-label">Expiry Date & Time</label>
                <input type="datetime-local" required value={cExpiry} onChange={(e) => setCExpiry(e.target.value)} className="brut-input font-mono text-xs" />
              </div>
              <button type="submit" disabled={savingCoupon} className="brut-btn brut-btn-accent mt-1">
                {savingCoupon ? "Creating..." : "Create Coupon"}
              </button>
            </div>
          </form>
          <div className="brut-card overflow-x-auto lg:col-span-8">
            <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[10px] font-bold uppercase tracking-widest">
              All Coupons ({coupons.length})
            </div>
            {couponsLoading ? (
              <p className="p-6 font-mono text-xs uppercase">Loading coupons...</p>
            ) : coupons.length === 0 ? (
              <p className="p-8 text-center font-mono text-xs uppercase text-neutral-500">No coupons created yet.</p>
            ) : (
              <table className="w-full min-w-[38rem] text-left font-mono text-xs">
                <thead className="border-b-2 border-black bg-white uppercase">
                  <tr>
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3">Scope</th>
                    <th className="px-4 py-3 text-right">Discount</th>
                    <th className="px-4 py-3">Usage</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-black">
                  {coupons.map((cp) => (
                    <tr key={cp.id}>
                      <td className="px-4 py-3 font-black">{cp.code}</td>
                      <td className="px-4 py-3 uppercase">{cp.seller_id === null ? "Platform" : `Seller #${cp.seller_id}`}</td>
                      <td className="px-4 py-3 text-right font-bold">{cp.discount_type === "fixed" ? formatCurrency(cp.discount) : `${cp.discount}%`}</td>
                      <td className="px-4 py-3">{cp.used_count} / {cp.usage_limit ?? "∞"}</td>
                      <td className="px-4 py-3">{cp.is_active ? "Active" : "Paused"}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-2">
                          <button type="button" onClick={() => handleToggleCoupon(cp)} className="brut-btn brut-btn-secondary py-1 text-[10px]">
                            {cp.is_active ? "Pause" : "Enable"}
                          </button>
                          <button type="button" onClick={() => handleDeleteCoupon(cp.id)} className="brut-btn brut-btn-danger py-1 text-[10px]">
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

      {tab === "refunds" && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {["", "Requested", "Approved", "Processed", "Rejected"].map((status) => (
              <button
                key={status || "ALL"}
                type="button"
                onClick={() => {
                  setRefundStatusFilter(status);
                  setRefundsPage(1);
                }}
                className={`cursor-pointer border-2 border-black px-3 py-1.5 font-mono text-[11px] font-bold uppercase ${
                  refundStatusFilter === status ? "bg-[#ffe500]" : "bg-white hover:bg-[#f5f5f0]"
                }`}
              >
                {status || "All"}
              </button>
            ))}
          </div>

          <div className="brut-card">
            {refundsLoading ? (
              <p className="p-6 font-mono text-xs uppercase">Loading refund requests...</p>
            ) : refunds.length === 0 ? (
              <p className="p-8 text-center font-mono text-xs uppercase text-neutral-500">
                No refund or cancellation records match this filter.
              </p>
            ) : (
              <div className="divide-y-2 divide-black">
                {refunds.map((rf) => {
                  const isEditing = selectedRefundId === rf.id;
                  const canAct = rf.status === "Requested" || rf.status === "Approved";
                  return (
                    <article key={rf.id} className="p-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="font-mono text-sm font-black uppercase">
                            {rf.type === "cancellation" ? "Cancel" : "Refund"} #{rf.id}
                          </span>
                          <RefundStatusBadge status={rf.status} />
                          <Link
                            href={`/orders/${rf.order_id}`}
                            className="font-mono text-xs font-bold underline underline-offset-4 hover:bg-[#ffe500]"
                          >
                            Order #{rf.order_id}
                          </Link>
                          {rf.order_status && <OrderStatusBadge status={rf.order_status} />}
                          <span className="font-mono text-xs text-neutral-600">
                            {rf.buyer_name || `Buyer #${rf.buyer_id ?? "—"}`} {"//"} {formatCurrency(rf.amount ?? 0)}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-neutral-500">
                          {formatDateTime(rf.created_at)}
                        </span>
                      </div>

                      <p className="mt-3 text-sm">
                        <span className="font-mono text-xs font-bold uppercase text-neutral-500">Reason: </span>
                        {rf.reason}
                      </p>

                      {rf.refund_reference && (
                        <p className="mt-1 font-mono text-xs">
                          Ref: <strong>{rf.refund_reference}</strong>
                          {rf.restock_items ? " · Items restocked" : ""}
                        </p>
                      )}
                      {rf.return_tracking_number && (
                        <p className="mt-1 font-mono text-xs">
                          Return RMA: <strong>{rf.return_carrier ? `${rf.return_carrier} ` : ""}{rf.return_tracking_number}</strong>
                        </p>
                      )}

                      {rf.admin_note && !isEditing && (
                        <div className="mt-3 border-2 border-black bg-[#f5f5f0] p-3 text-sm">
                          <span className="font-mono text-[10px] font-bold uppercase text-neutral-500">
                            Admin Note:{" "}
                          </span>
                          {rf.admin_note}
                        </div>
                      )}

                      {canAct && !isEditing && (
                        <button
                          type="button"
                          onClick={() => openRefundEditor(rf)}
                          className="brut-btn brut-btn-accent mt-3 py-1.5 text-[10px]"
                        >
                          Process / Review
                        </button>
                      )}

                      {canAct && isEditing && (
                        <form
                          onSubmit={(e) => handleProcessRefund(e, rf.id)}
                          className="mt-4 flex flex-col gap-3 border-2 border-black bg-[#fffef0] p-4"
                        >
                          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                            <div>
                              <label className="brut-label">Decision</label>
                              <select
                                value={refundDecision}
                                onChange={(e) =>
                                  setRefundDecision(e.target.value as "Approved" | "Processed" | "Rejected")
                                }
                                className="brut-input font-mono text-xs uppercase"
                              >
                                <option value="Approved">Approve (pending payout)</option>
                                <option value="Processed">Process Refund Now</option>
                                <option value="Rejected">Reject</option>
                              </select>
                            </div>
                            <div className="md:col-span-2">
                              <label className="brut-label">Admin Note</label>
                              <textarea
                                rows={2}
                                required={refundDecision === "Rejected"}
                                value={refundNoteInput}
                                onChange={(e) => setRefundNoteInput(e.target.value)}
                                placeholder="Explain approval, payout, or rejection reason..."
                                className="brut-input resize-y"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                            <div>
                              <label className="brut-label">Return Carrier (Optional RMA)</label>
                              <input
                                type="text"
                                value={refundCarrier}
                                onChange={(e) => setRefundCarrier(e.target.value)}
                                placeholder="UPS / FedEx / DHL"
                                className="brut-input text-xs"
                              />
                            </div>
                            <div>
                              <label className="brut-label">Return Tracking # (Optional RMA)</label>
                              <input
                                type="text"
                                value={refundTracking}
                                onChange={(e) => setRefundTracking(e.target.value)}
                                placeholder="RMA-TRACK-123"
                                className="brut-input font-mono text-xs"
                              />
                            </div>
                          </div>
                          {refundDecision === "Processed" && (() => {
                            const isPartial = (rf.order_total ?? 0) > 0 && (rf.amount ?? 0) < (rf.order_total ?? 0) - 0.005;
                            const alreadyRestocked = Boolean(rf.order_items_restocked);
                            const restockBlocked = isPartial || alreadyRestocked;
                            return (
                              <div className="flex flex-col gap-1">
                                <label
                                  className={`inline-flex items-center gap-2 font-mono text-xs font-bold uppercase ${
                                    restockBlocked ? "cursor-not-allowed text-neutral-500" : "cursor-pointer"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    disabled={restockBlocked}
                                    checked={restockBlocked ? false : refundRestock}
                                    onChange={(e) => setRefundRestock(e.target.checked)}
                                    className="h-4 w-4 accent-black"
                                  />
                                  Restock returned order items into inventory
                                </label>
                                {alreadyRestocked && (
                                  <p className="font-mono text-[10px] text-neutral-600">
                                    Items for this order were already restocked.
                                  </p>
                                )}
                                {!alreadyRestocked && isPartial && (
                                  <p className="font-mono text-[10px] text-neutral-600">
                                    Whole-order restocking is disabled for partial refunds.
                                  </p>
                                )}
                              </div>
                            );
                          })()}
                          <div className="flex gap-2">
                            <button type="submit" disabled={savingRefund} className="brut-btn brut-btn-primary">
                              {savingRefund ? "Saving..." : "Save Decision"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedRefundId(null)}
                              className="brut-btn brut-btn-secondary"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
          <Pagination page={refundsPage} limit={15} total={refundsTotal} onPageChange={setRefundsPage} />
        </div>
      )}

      {tab === "disputes" && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {["", "Open", "Under Review", "Resolved", "Rejected"].map((status) => (
              <button
                key={status || "ALL"}
                type="button"
                onClick={() => {
                  setDisputeStatusFilter(status);
                  setDisputesPage(1);
                }}
                className={`cursor-pointer border-2 border-black px-3 py-1.5 font-mono text-[11px] font-bold uppercase ${
                  disputeStatusFilter === status ? "bg-[#ffe500]" : "bg-white hover:bg-[#f5f5f0]"
                }`}
              >
                {status || "All"}
              </button>
            ))}
          </div>

          <div className="brut-card">
            {disputesLoading ? (
              <p className="p-6 font-mono text-xs uppercase">Loading disputes...</p>
            ) : disputes.length === 0 ? (
              <p className="p-8 text-center font-mono text-xs uppercase text-neutral-500">No disputes match this filter.</p>
            ) : (
              <div className="divide-y-2 divide-black">
                {disputes.map((dispute) => {
                  const isEditing = selectedDisputeId === dispute.id;
                  return (
                    <article key={dispute.id} className="p-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="font-mono text-sm font-black uppercase">Dispute #{dispute.id}</span>
                          <DisputeStatusBadge status={dispute.status} />
                          <Link
                            href={`/orders/${dispute.order_id}`}
                            className="font-mono text-xs font-bold underline underline-offset-4 hover:bg-[#ffe500]"
                          >
                            Order #{dispute.order_id}
                          </Link>
                          {dispute.order_status && <OrderStatusBadge status={dispute.order_status} />}
                          <span className="font-mono text-xs text-neutral-600">
                            {dispute.buyer_name || `Buyer #${dispute.buyer_id ?? "—"}`} {"//"} {formatCurrency(dispute.order_total ?? 0)}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-neutral-500">
                          {formatDateTime(dispute.created_at)}
                        </span>
                      </div>

                      <p className="mt-3 text-sm">
                        <span className="font-mono text-xs font-bold uppercase text-neutral-500">Reason: </span>
                        {dispute.reason}
                      </p>

                      {dispute.seller_response && (
                        <div className="mt-3 border-l-4 border-black bg-[#fffef0] p-3 text-sm">
                          <span className="font-mono text-[10px] font-bold uppercase text-neutral-500">
                            Seller Response:{" "}
                          </span>
                          {dispute.seller_response}
                        </div>
                      )}

                      {dispute.admin_response && !isEditing && (
                        <div className="mt-3 border-2 border-black bg-[#f5f5f0] p-3 text-sm">
                          <span className="font-mono text-[10px] font-bold uppercase text-neutral-500">
                            Admin Response:{" "}
                          </span>
                          {dispute.admin_response}
                        </div>
                      )}

                      {!isEditing ? (
                        <button
                          type="button"
                          onClick={() => openDisputeEditor(dispute)}
                          className="brut-btn brut-btn-secondary mt-3 py-1.5 text-[10px]"
                        >
                          Review / Respond
                        </button>
                      ) : (
                        <form
                          onSubmit={(e) => handleUpdateDispute(e, dispute.id)}
                          className="mt-4 flex flex-col gap-3 border-2 border-black bg-[#fffef0] p-4"
                        >
                          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                            <div>
                              <label className="brut-label">New Status</label>
                              <select
                                value={disputeStatusInput}
                                onChange={(e) => setDisputeStatusInput(e.target.value as DisputeStatus)}
                                className="brut-input font-mono text-xs uppercase"
                              >
                                <option value="Open">Open</option>
                                <option value="Under Review">Under Review</option>
                                <option value="Resolved">Resolved</option>
                                <option value="Rejected">Rejected</option>
                              </select>
                            </div>
                            <div className="md:col-span-2">
                              <label className="brut-label">Admin Response</label>
                              <textarea
                                rows={2}
                                required={disputeStatusInput === "Resolved" || disputeStatusInput === "Rejected"}
                                value={disputeResponseInput}
                                onChange={(e) => setDisputeResponseInput(e.target.value)}
                                placeholder="Explain decision, refund, or replacement action..."
                                className="brut-input resize-y"
                              />
                            </div>
                          </div>
                          {disputeStatusInput === "Resolved" && dispute.order_status === "Delivered" && (
                            <label className="inline-flex cursor-pointer items-center gap-2 font-mono text-xs font-bold uppercase">
                              <input
                                type="checkbox"
                                checked={disputeCreateRefund}
                                onChange={(e) => setDisputeCreateRefund(e.target.checked)}
                                className="h-4 w-4 accent-black"
                              />
                              Also open a refund request for this delivered order
                            </label>
                          )}
                          <div className="flex gap-2">
                            <button type="submit" disabled={savingDispute} className="brut-btn brut-btn-primary">
                              {savingDispute ? "Saving..." : "Save Decision"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedDisputeId(null)}
                              className="brut-btn brut-btn-secondary"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
          <Pagination page={disputesPage} limit={15} total={disputesTotal} onPageChange={setDisputesPage} />
        </div>
      )}
    </div>
  );
}
