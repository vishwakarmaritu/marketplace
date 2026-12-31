"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency, formatDateTime } from "@/lib/format";
import type {
  AnalyticsRange,
  Coupon,
  DiscountType,
  DisputesListResponse,
  DisputeSummary,
  GenerateDescriptionResponse,
  Order,
  PaginatedResponse,
  Product,
  SellerAlert,
  SellerAlertsResponse,
  SellerAnalytics,
  User,
} from "@/lib/types";
import { ConfirmModal } from "@/components/ConfirmModal";
import { AnalyticsRangeToggle, GrowthDeltaBadge, OrderStatusBars, RevenueBarChart } from "@/components/MiniCharts";
import { Pagination } from "@/components/Pagination";
import { ProductCardImage } from "@/components/ProductCardImage";
import { DisputeStatusBadge, OrderStatusBadge, StockBadge } from "@/components/StatusBadge";

type Tab = "analytics" | "alerts" | "inventory" | "coupons" | "orders" | "disputes";

function normalizeTab(raw: string | null, allowDisputes: boolean): Tab {
  if (raw === "alerts" || raw === "inventory" || raw === "coupons" || raw === "orders") return raw;
  if (raw === "disputes" && allowDisputes) return "disputes";
  return "analytics";
}

function toDateTimeLocalValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getLocalTimeZoneLabel(): string {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts(new Date());
    const tzPart = parts.find((p) => p.type === "timeZoneName")?.value;
    return tzPart || Intl.DateTimeFormat().resolvedOptions().timeZone || "local time";
  } catch {
    return "local time";
  }
}

type ConfirmState =
  | { kind: "delete-product"; product: Product }
  | { kind: "delete-coupon"; coupon: Coupon }
  | null;

function SellerDashboardContent() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const allowDisputes = user?.role === "seller";
  const urlTab = normalizeTab(searchParams.get("tab"), allowDisputes);

  const [tab, setTab] = useState<Tab>(urlTab);
  const [prevUrlTab, setPrevUrlTab] = useState<Tab>(urlTab);
  const [refreshTick, setRefreshTick] = useState(0);
  const [loadedKey, setLoadedKey] = useState("");
  const [confirmState, setConfirmState] = useState<ConfirmState>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Admin seller picker
  const [sellerOptions, setSellerOptions] = useState<User[]>([]);
  const [sellerLoadError, setSellerLoadError] = useState<string | null>(null);
  const [appliedSellerId, setAppliedSellerId] = useState("");

  // Shared metadata
  const [categorySuggestions, setCategorySuggestions] = useState<string[]>([]);
  const localTz = getLocalTimeZoneLabel();

  // Analytics state
  const [analytics, setAnalytics] = useState<SellerAnalytics | null>(null);
  const [analyticsRange, setAnalyticsRange] = useState<AnalyticsRange>("30d");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [customDateError, setCustomDateError] = useState<string | null>(null);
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
  const [busyStockId, setBusyStockId] = useState<number | null>(null);

  // Product form (collapsible panel)
  const productFormRef = useRef<HTMLFormElement | null>(null);
  const productTitleRef = useRef<HTMLInputElement | null>(null);
  const [productFormOpen, setProductFormOpen] = useState(false);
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

  // Coupons state + collapsible form
  const couponFormRef = useRef<HTMLFormElement | null>(null);
  const couponCodeRef = useRef<HTMLInputElement | null>(null);
  const couponDiscountRef = useRef<HTMLInputElement | null>(null);
  const [couponFormOpen, setCouponFormOpen] = useState(false);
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
  const [ordersSearch, setOrdersSearch] = useState("");

  // Disputes state (paginated)
  const [disputes, setDisputes] = useState<DisputeSummary[]>([]);
  const [disputesTotal, setDisputesTotal] = useState(0);
  const [disputesPage, setDisputesPage] = useState(1);
  const [replyingDisputeId, setReplyingDisputeId] = useState<number | null>(null);
  const [disputeReplyText, setDisputeReplyText] = useState("");
  const [savingDisputeReply, setSavingDisputeReply] = useState(false);

  if (urlTab !== prevUrlTab) {
    setPrevUrlTab(urlTab);
    setTab(urlTab);
  }

  function selectTab(next: Tab) {
    setTab(next);
    if (next === "analytics") {
      router.replace("/dashboard");
    } else {
      router.replace(`/dashboard?tab=${next}`);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function loadCategories() {
      try {
        const res = await apiFetch<{ categories: string[] }>("/products/categories");
        if (!cancelled) setCategorySuggestions(res.categories || []);
      } catch {
        // Optional autocomplete helper.
      }
    }
    void loadCategories();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (user?.role !== "admin") return;
    let cancelled = false;
    async function loadSellers() {
      try {
        const res = await apiFetch<PaginatedResponse<User>>("/admin/users?role=seller&limit=100");
        if (!cancelled) {
          setSellerOptions(res.items || []);
          setSellerLoadError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setSellerLoadError(getErrorMessage(err, "Unable to load sellers list"));
        }
      }
    }
    void loadSellers();
    return () => {
      cancelled = true;
    };
  }, [user?.role]);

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
              ? `disputes:${disputesPage}:${refreshTick}`
              : `orders:${ordersPage}:${ordersStatus}:${ordersSearch.trim()}:${refreshTick}`;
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
          const params = new URLSearchParams();
          params.set("page", String(disputesPage));
          params.set("limit", "15");
          const data = await apiFetch<DisputesListResponse>(`/disputes?${params.toString()}`);
          if (!cancelled) {
            setDisputes(data.disputes || []);
            setDisputesTotal(data.total ?? (data.disputes?.length || 0));
          }
        } else if (tab === "orders") {
          const params = new URLSearchParams();
          params.set("page", String(ordersPage));
          params.set("limit", "15");
          if (ordersStatus) params.set("status", ordersStatus);
          if (ordersSearch.trim()) params.set("search", ordersSearch.trim());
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
    ordersSearch,
    disputesPage,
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

  function openNewProductForm() {
    resetProductForm();
    setProductFormOpen(true);
    setTimeout(() => {
      productFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      productTitleRef.current?.focus();
    }, 0);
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
    setProductFormOpen(true);
    setTimeout(() => {
      productFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      productTitleRef.current?.focus();
    }, 0);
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
      const payload = {
        title: pTitle.trim(),
        description: pDescription.trim(),
        category: pCategory.trim() || "General",
        sku: pSKU.trim(),
        image_url: pImageURL.trim(),
        price: priceNum,
        stock: stockNum,
        low_stock_threshold: thresholdNum,
      };
      if (editingProductId !== null) {
        await apiFetch(`/products/${editingProductId}`, { method: "PUT", body: payload });
        pushToast("Product updated", "success");
      } else {
        await apiFetch("/products", { method: "POST", body: payload });
        pushToast("Product created", "success");
      }
      resetProductForm();
      setProductFormOpen(false);
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to save product"), "error");
    } finally {
      setSavingProduct(false);
    }
  }

  async function handleGenerateDescription() {
    if (!pTitle.trim()) {
      pushToast("Enter a product title first to draft a description", "info");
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
      pushToast("Draft generated — review and customize before saving.", "success");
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
      const qs =
        user?.role === "admin" && appliedSellerId.trim()
          ? `?seller_id=${encodeURIComponent(appliedSellerId.trim())}`
          : "";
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
    setBusyStockId(product.id);
    try {
      await apiFetch(`/products/${product.id}`, {
        method: "PUT",
        body: { stock: nextStock },
      });
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to adjust stock"), "error");
    } finally {
      setBusyStockId(null);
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

  function openNewCouponForm() {
    resetCouponForm();
    setCouponFormOpen(true);
    setTimeout(() => {
      couponFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      couponCodeRef.current?.focus();
    }, 0);
  }

  function startEditCoupon(coupon: Coupon) {
    setEditingCouponId(coupon.id);
    setCCode(coupon.code);
    setCDiscountType(coupon.discount_type === "fixed" ? "fixed" : "percent");
    setCDiscount(String(coupon.discount));
    setCExpiry(toDateTimeLocalValue(coupon.expiry_date));
    setCMinOrder(String(coupon.min_order_amount ?? 0));
    setCLimit(coupon.usage_limit !== null ? String(coupon.usage_limit) : "");
    setCouponFormOpen(true);
    setTimeout(() => {
      couponFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      couponDiscountRef.current?.focus();
    }, 0);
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
      setCouponFormOpen(false);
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
      pushToast(`Coupon ${coupon.code} ${coupon.is_active ? "paused" : "activated"}`, "info");
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to update coupon"), "error");
    }
  }

  async function handleConfirmAction() {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      if (confirmState.kind === "delete-product") {
        await apiFetch(`/products/${confirmState.product.id}`, { method: "DELETE" });
        pushToast(`Deleted "${confirmState.product.title}"`, "info");
        if (editingProductId === confirmState.product.id) {
          resetProductForm();
          setProductFormOpen(false);
        }
      } else if (confirmState.kind === "delete-coupon") {
        await apiFetch(`/coupons/${confirmState.coupon.id}`, { method: "DELETE" });
        pushToast(`Deleted coupon ${confirmState.coupon.code}`, "info");
        if (editingCouponId === confirmState.coupon.id) {
          resetCouponForm();
          setCouponFormOpen(false);
        }
      }
      setConfirmState(null);
      reloadCurrentTab();
    } catch (err) {
      pushToast(
        getErrorMessage(
          err,
          confirmState.kind === "delete-product" ? "Failed to delete product" : "Failed to delete coupon"
        ),
        "error"
      );
    } finally {
      setConfirmBusy(false);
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
      pushToast("Response submitted to support", "success");
      reloadCurrentTab();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to submit response"), "error");
    } finally {
      setSavingDisputeReply(false);
    }
  }

  function applyCustomDateRange() {
    if (!customStart || !customEnd) {
      setCustomDateError("Select both a start date and an end date.");
      return;
    }
    if (customStart > customEnd) {
      setCustomDateError("Start date must be on or before the end date.");
      return;
    }
    setCustomDateError(null);
    setAppliedCustom({ start: customStart, end: customEnd });
  }

  const tabs: Tab[] = [
    "analytics",
    "alerts",
    "inventory",
    "coupons",
    "orders",
    ...(allowDisputes ? (["disputes"] as Tab[]) : []),
  ];

  const activeRangeLabel = appliedCustom
    ? `${analytics?.range_days ?? "Custom"}D`
    : analyticsRange.toUpperCase();

  return (
    <div className="flex flex-col gap-6">
      <section className="brut-card-shadow flex flex-col justify-between gap-4 bg-white p-6 md:flex-row md:items-end">
        <div>
          <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-widest">
            {user?.name || "Seller Store"}
          </p>
          <h1 className="text-3xl font-black uppercase tracking-tight md:text-4xl">Seller Dashboard</h1>
        </div>

        <div role="tablist" aria-label="Seller workspace sections" className="flex flex-wrap gap-2">
          {tabs.map((item) => {
            const label =
              item === "alerts"
                ? unreadAlerts > 0
                  ? `Alerts (${unreadAlerts} unread)`
                  : activeAlerts > 0
                    ? `Alerts (${activeAlerts})`
                    : "Alerts"
                : item;
            return (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={tab === item}
                onClick={() => selectTab(item)}
                className={`brut-btn ${tab === item ? "brut-btn-primary" : "brut-btn-secondary"}`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </section>

      {user?.role === "admin" && (tab === "analytics" || tab === "alerts" || tab === "inventory") && (
        <div className="brut-card flex flex-wrap items-end gap-3 bg-[#fffef0] p-4">
          <div className="min-w-[16rem] flex-1 max-w-md">
            <label htmlFor="admin-seller-select" className="brut-label">
              Inspect Seller Store
            </label>
            <select
              id="admin-seller-select"
              value={appliedSellerId}
              onChange={(e) => {
                setAppliedSellerId(e.target.value);
                setProductsPage(1);
              }}
              className="brut-input font-mono text-xs"
            >
              <option value="">Select a seller...</option>
              {sellerOptions.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.name} ({s.email}){!s.is_active ? " — Inactive" : ""}
                </option>
              ))}
            </select>
          </div>
          {sellerLoadError && (
            <p role="alert" className="font-mono text-xs font-bold text-[#b91c1c]">
              {sellerLoadError}
            </p>
          )}
          {!sellerLoadError && sellerOptions.length === 0 && (
            <p className="font-mono text-xs text-neutral-600">No seller accounts found.</p>
          )}
        </div>
      )}

      {tab === "analytics" && (
        <div className="flex flex-col gap-6">
          {needsSellerId ? (
            <div className="brut-card bg-[#fffef0] p-6 font-mono text-xs font-bold uppercase">
              Choose a seller store above to view seller-scoped analytics.
            </div>
          ) : analyticsLoading ? (
            <div className="brut-card p-8 font-mono text-xs font-bold uppercase">Loading Analytics...</div>
          ) : analyticsError ? (
            <div role="alert" className="brut-card border-[#b91c1c] bg-[#fef2f2] p-6 font-mono text-xs font-bold text-[#b91c1c]">
              {analyticsError}
            </div>
          ) : analytics ? (
            <>
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="font-mono text-xs font-bold uppercase text-neutral-600">
                    {appliedCustom
                      ? `Custom window: ${appliedCustom.start} to ${appliedCustom.end}`
                      : `Comparing last ${analytics.range_days ?? 30} days vs previous period`}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <AnalyticsRangeToggle
                      value={analyticsRange}
                      inactive={Boolean(appliedCustom)}
                      onChange={(next) => {
                        setCustomDateError(null);
                        setAppliedCustom(null);
                        setAnalyticsRange(next);
                      }}
                    />
                    <input
                      type="date"
                      value={customStart}
                      onChange={(e) => {
                        setCustomStart(e.target.value);
                        setCustomDateError(null);
                      }}
                      aria-label="Start date"
                      className="border-2 border-black bg-white px-2 py-1 font-mono text-xs"
                    />
                    <input
                      type="date"
                      value={customEnd}
                      onChange={(e) => {
                        setCustomEnd(e.target.value);
                        setCustomDateError(null);
                      }}
                      aria-label="End date"
                      className="border-2 border-black bg-white px-2 py-1 font-mono text-xs"
                    />
                    <button
                      type="button"
                      onClick={applyCustomDateRange}
                      className="brut-btn brut-btn-secondary py-1 text-[11px]"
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
                      className="brut-btn brut-btn-accent py-1 text-[11px]"
                    >
                      CSV ↓
                    </a>
                  </div>
                </div>
                {customDateError && (
                  <p role="alert" className="self-end font-mono text-xs font-bold text-[#b91c1c]">
                    {customDateError}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="brut-card-shadow bg-[#ffe500] p-5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono text-[11px] font-bold uppercase tracking-widest">Period Revenue</p>
                    <GrowthDeltaBadge
                      growthPct={analytics.sales.revenue_growth_pct}
                      currentValue={analytics.sales.period_revenue ?? 0}
                    />
                  </div>
                  <p className="mt-2 font-mono text-3xl font-black">
                    {formatCurrency(analytics.sales.period_revenue ?? analytics.sales.total_delivered_revenue)}
                  </p>
                  <p className="mt-1 font-mono text-[11px] uppercase text-neutral-800">
                    All-time net: {formatCurrency(analytics.sales.total_delivered_revenue)}
                    {analytics.sales.total_delivered_discounts
                      ? ` (gross ${formatCurrency(analytics.sales.gross_delivered_revenue ?? analytics.sales.total_delivered_revenue)} · -${formatCurrency(analytics.sales.total_delivered_discounts)} disc.)`
                      : ""}
                  </p>
                </div>
                <div className="brut-card p-5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-neutral-600">
                      Delivered ({activeRangeLabel})
                    </p>
                    <GrowthDeltaBadge
                      growthPct={analytics.sales.orders_growth_pct}
                      currentValue={analytics.sales.period_orders ?? 0}
                    />
                  </div>
                  <p className="mt-2 font-mono text-3xl font-black">
                    {analytics.sales.period_orders ?? analytics.orders.delivered_count}
                  </p>
                  <p className="mt-1 font-mono text-[11px] uppercase text-neutral-600">
                    {analytics.orders.successful_count} active ·{" "}
                    {analytics.refunds_and_cancellations
                      ? `${analytics.refunds_and_cancellations.cancelled_or_refunded_rate_pct}% cancel/refund`
                      : `${analytics.orders.delivered_count} total deliv.`}
                  </p>
                </div>
                <div className="brut-card p-5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-neutral-600">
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
                  <p className="mt-1 font-mono text-[11px] uppercase text-neutral-600">
                    Prev: {formatCurrency(analytics.sales.previous_aov ?? 0)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => selectTab("alerts")}
                  className="brut-card cursor-pointer p-5 text-left transition-colors hover:bg-[#fffef0]"
                >
                  <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-neutral-600">
                    Stock Alerts
                  </p>
                  <p className="mt-2 font-mono text-3xl font-black">
                    {analytics.inventory.out_of_stock_count + analytics.inventory.low_stock_count}
                  </p>
                  <p className="mt-1 font-mono text-[11px] uppercase text-[#b91c1c]">
                    {analytics.inventory.out_of_stock_count} out · {analytics.inventory.low_stock_count} low
                  </p>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="lg:col-span-7">
                  <RevenueBarChart
                    data={analytics.sales.revenue_trend}
                    ordersTrend={analytics.sales.orders_trend}
                    title={`${activeRangeLabel} Net Delivered Sales (UTC)`}
                    rangeLabel={activeRangeLabel}
                  />
                </div>
                <div className="lg:col-span-5">
                  <OrderStatusBars byStatus={analytics.orders.by_status} />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                <div className="brut-card">
                  <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[11px] font-bold uppercase tracking-widest">
                    Sales by Category
                  </div>
                  {!analytics.category_breakdown || analytics.category_breakdown.length === 0 ? (
                    <p className="p-6 font-mono text-xs uppercase text-neutral-600">No delivered sales yet.</p>
                  ) : (
                    <ul className="divide-y-2 divide-black">
                      {analytics.category_breakdown.map((row) => (
                        <li key={row.category} className="flex items-center justify-between px-4 py-3 text-xs">
                          <span className="font-bold">{row.category}</span>
                          <span className="font-mono">
                            {row.units_sold} {row.units_sold === 1 ? "unit" : "units"} · {formatCurrency(row.revenue)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="brut-card">
                  <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[11px] font-bold uppercase tracking-widest">
                    Top Selling Products
                  </div>
                  {analytics.top_products.length === 0 ? (
                    <p className="p-6 font-mono text-xs uppercase text-neutral-600">No delivered sales yet.</p>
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
                  <div className="flex items-center justify-between border-b-2 border-black bg-[#f5f5f0] px-5 py-3">
                    <span className="font-mono text-[11px] font-bold uppercase tracking-widest">
                      Low & Out-of-Stock Watch
                    </span>
                    <button
                      type="button"
                      onClick={() => selectTab("alerts")}
                      className="cursor-pointer font-mono text-[11px] font-bold uppercase underline underline-offset-2 hover:bg-[#ffe500]"
                    >
                      Open Alerts →
                    </button>
                  </div>
                  {analytics.inventory.out_of_stock_items.length === 0 &&
                  analytics.inventory.low_stock_items.length === 0 ? (
                    <p className="p-6 font-mono text-xs uppercase text-neutral-600">All inventory levels healthy.</p>
                  ) : (
                    <ul className="divide-y-2 divide-black">
                      {[...analytics.inventory.out_of_stock_items, ...analytics.inventory.low_stock_items].map(
                        (item) => (
                          <li key={item.id}>
                            <button
                              type="button"
                              onClick={() => selectTab("alerts")}
                              className="flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-3 text-left text-sm transition-colors hover:bg-[#fffef0]"
                            >
                              <span className="truncate font-bold">{item.title}</span>
                              <StockBadge stock={item.stock} threshold={item.low_stock_threshold ?? 5} />
                            </button>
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
              className="brut-btn brut-btn-secondary py-1.5 text-[11px]"
            >
              Mark All Read
            </button>
          </div>

          <div className="brut-card">
            {alertsLoading ? (
              <p className="p-6 font-mono text-xs uppercase">Loading stock alerts...</p>
            ) : alerts.length === 0 ? (
              <p className="p-10 text-center font-mono text-xs uppercase text-neutral-600">
                No {alertFilter === "all" ? "" : `${alertFilter} `}low-stock alerts. Inventory looks healthy!
              </p>
            ) : (
              <ul className="divide-y-2 divide-black">
                {alerts.map((alert) => {
                  const isOOS = alert.type === "out_of_stock";
                  const currentStock = alert.product?.stock ?? alert.stock_at_alert;
                  const draftVal = restockDrafts[alert.id] ?? String(Math.max(currentStock + 10, alert.threshold + 10));
                  const productTitle = alert.product?.title || `Product #${alert.product_id}`;
                  return (
                    <li
                      key={alert.id}
                      className={`flex flex-col gap-3 p-5 md:flex-row md:items-center md:justify-between ${
                        alert.resolved_at ? "bg-[#fafaf7] opacity-75" : !alert.is_read ? "bg-[#fffef0]" : "bg-white"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="mb-1 flex flex-wrap items-center gap-2">
                          <span
                            className={`border-2 px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${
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
                            <span className="border border-black bg-black px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase text-[#ffe500]">
                              New
                            </span>
                          )}
                          <span className="font-mono text-[11px] text-neutral-600">
                            {formatDateTime(alert.updated_at)}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-black">{alert.message}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-neutral-600">
                          <Link
                            href={`/product/${alert.product_id}`}
                            className="font-bold text-black underline underline-offset-2 hover:bg-[#ffe500]"
                          >
                            {productTitle}
                          </Link>{" "}
                          · Current stock: {currentStock} · Alert threshold: {alert.threshold}
                        </p>
                      </div>

                      {!alert.resolved_at && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={busyAlertId === alert.id}
                            onClick={() => handleRestockAlert(alert, currentStock + 5)}
                            className="brut-btn brut-btn-secondary py-1 text-[11px]"
                            title="Add 5 units to current stock"
                          >
                            +5
                          </button>
                          <button
                            type="button"
                            disabled={busyAlertId === alert.id}
                            onClick={() => handleRestockAlert(alert, currentStock + 10)}
                            className="brut-btn brut-btn-secondary py-1 text-[11px]"
                            title="Add 10 units to current stock"
                          >
                            +10
                          </button>
                          <div className="flex items-center gap-1.5">
                            <label
                              htmlFor={`restock-input-${alert.id}`}
                              className="font-mono text-[11px] font-bold uppercase text-neutral-600"
                            >
                              Set total stock to:
                            </label>
                            <div className="flex items-center">
                              <input
                                id={`restock-input-${alert.id}`}
                                type="number"
                                min="0"
                                value={draftVal}
                                onChange={(e) =>
                                  setRestockDrafts((prev) => ({ ...prev, [alert.id]: e.target.value }))
                                }
                                className="w-20 border-2 border-black bg-white px-2 py-1 font-mono text-xs outline-none"
                              />
                              <button
                                type="button"
                                disabled={busyAlertId === alert.id}
                                onClick={() => handleRestockAlert(alert, parseInt(draftVal, 10))}
                                className="brut-btn brut-btn-accent border-l-0 py-1 text-[11px]"
                              >
                                Set Stock
                              </button>
                            </div>
                          </div>
                          {!alert.is_read && (
                            <button
                              type="button"
                              disabled={busyAlertId === alert.id}
                              onClick={() => handleMarkAlertRead(alert.id)}
                              className="brut-btn brut-btn-primary py-1 text-[11px]"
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
        <div className="flex flex-col gap-4">
          <div className="brut-card flex flex-wrap items-center gap-3 p-4">
            <input
              type="text"
              aria-label="Search inventory"
              value={productSearch}
              onChange={(e) => {
                setProductSearch(e.target.value);
                setProductsPage(1);
              }}
              placeholder="Search inventory by title or SKU..."
              className="brut-input min-w-[14rem] flex-1"
            />
            <select
              aria-label="Filter inventory by stock status"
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
            <button
              type="button"
              onClick={() => {
                if (productFormOpen && editingProductId === null) {
                  setProductFormOpen(false);
                } else {
                  openNewProductForm();
                }
              }}
              className="brut-btn brut-btn-accent"
            >
              {productFormOpen && editingProductId === null ? "Close Form" : "+ Add Product"}
            </button>
          </div>

          {productFormOpen && (
            <form
              ref={productFormRef}
              onSubmit={handleSaveProduct}
              className="brut-card-shadow flex flex-col gap-4 bg-[#fffef0] p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black pb-2">
                <h2 className="text-lg font-black uppercase">
                  {editingProductId !== null ? `Edit Product` : "Add New Product"}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    resetProductForm();
                    setProductFormOpen(false);
                  }}
                  className="brut-btn brut-btn-secondary py-1 text-[11px]"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                <div className="md:col-span-6">
                  <label htmlFor="p-title" className="brut-label">
                    Title
                  </label>
                  <input
                    ref={productTitleRef}
                    id="p-title"
                    type="text"
                    required
                    value={pTitle}
                    onChange={(e) => setPTitle(e.target.value)}
                    className="brut-input"
                    placeholder="Mechanical Keyboard"
                  />
                </div>
                <div className="md:col-span-3">
                  <label htmlFor="p-category" className="brut-label">
                    Category
                  </label>
                  <input
                    id="p-category"
                    type="text"
                    list="seller-category-options"
                    maxLength={60}
                    value={pCategory}
                    onChange={(e) => setPCategory(e.target.value)}
                    placeholder="Electronics"
                    className="brut-input"
                  />
                  <datalist id="seller-category-options">
                    {categorySuggestions.map((cat) => (
                      <option key={cat} value={cat} />
                    ))}
                  </datalist>
                </div>
                <div className="md:col-span-3">
                  <label htmlFor="p-sku" className="brut-label">
                    SKU (Optional)
                  </label>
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

                <div className="md:col-span-4">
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
                <div className="md:col-span-4">
                  <label htmlFor="p-stock" className="brut-label">
                    Stock Quantity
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
                <div className="md:col-span-4">
                  <label htmlFor="p-threshold" className="brut-label">
                    Low-Stock Threshold (0 = OOS only)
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

                <div className="flex flex-col gap-3 sm:flex-row sm:items-end md:col-span-12">
                  <div className="flex-1">
                    <label htmlFor="p-image" className="brut-label">
                      Image URL (Optional)
                    </label>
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
                  <div className="w-28 shrink-0 border-2 border-black bg-white">
                    <ProductCardImage src={pImageURL} alt={pTitle || "Product preview"} category={pCategory} />
                  </div>
                </div>

                <div className="md:col-span-12">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="p-desc" className="brut-label mb-0">
                      Description
                    </label>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={aiDescTone}
                        onChange={(e) => setAiDescTone(e.target.value as "concise" | "editorial" | "technical")}
                        aria-label="AI description tone"
                        className="border border-black bg-white px-2 py-0.5 font-mono text-[11px] font-bold uppercase outline-none"
                      >
                        <option value="concise">Concise</option>
                        <option value="editorial">Editorial</option>
                        <option value="technical">Technical</option>
                      </select>
                      <button
                        type="button"
                        disabled={generatingDesc}
                        onClick={handleGenerateDescription}
                        className="cursor-pointer border-2 border-black bg-[#ffe500] px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase hover:bg-black hover:text-[#ffe500] disabled:opacity-50"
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
                          className="cursor-pointer border border-black bg-white px-2 py-0.5 font-mono text-[11px] font-bold uppercase hover:bg-[#f5f5f0]"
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
                    placeholder="Enter key specs or highlights, then click AI Draft to polish..."
                  />
                </div>
              </div>

              <div className="flex flex-wrap justify-end gap-2 border-t-2 border-black pt-4">
                <button
                  type="button"
                  onClick={() => {
                    resetProductForm();
                    setProductFormOpen(false);
                  }}
                  className="brut-btn brut-btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" disabled={savingProduct} className="brut-btn brut-btn-primary">
                  {savingProduct ? "Saving..." : editingProductId !== null ? "Save Changes" : "Create Product"}
                </button>
              </div>
            </form>
          )}

          <div className="brut-card overflow-x-auto">
            {productsLoading ? (
              <p className="p-6 font-mono text-xs uppercase">Loading inventory...</p>
            ) : products.length === 0 ? (
              <p className="p-8 text-center font-mono text-xs uppercase text-neutral-600">No products found.</p>
            ) : (
              <table className="w-full min-w-[42rem] text-left text-sm">
                <thead className="border-b-2 border-black bg-[#f5f5f0] font-mono text-[11px] uppercase tracking-widest">
                  <tr>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3 text-right">Price</th>
                    <th className="px-4 py-3">Stock</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-black">
                  {products.map((product) => {
                    const rowBusy = busyStockId === product.id;
                    return (
                      <tr key={product.id}>
                        <td className="px-4 py-3">
                          <Link href={`/product/${product.id}`} className="font-bold hover:underline">
                            {product.title}
                          </Link>
                          <p className="font-mono text-[11px] text-neutral-600">
                            {product.sku ? `SKU: ${product.sku}` : product.category || "General"}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold">{formatCurrency(product.price)}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={rowBusy || product.stock <= 0}
                              aria-label={`Decrease stock for ${product.title}`}
                              onClick={() => handleQuickStock(product, -1)}
                              className="cursor-pointer border-2 border-black px-2 py-0.5 font-mono text-xs font-bold hover:bg-[#ffe500] disabled:opacity-40"
                            >
                              -
                            </button>
                            <StockBadge stock={product.stock} threshold={product.low_stock_threshold ?? 5} />
                            <button
                              type="button"
                              disabled={rowBusy}
                              aria-label={`Increase stock for ${product.title}`}
                              onClick={() => handleQuickStock(product, 1)}
                              className="cursor-pointer border-2 border-black px-2 py-0.5 font-mono text-xs font-bold hover:bg-[#ffe500] disabled:opacity-40"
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
                              className="brut-btn brut-btn-secondary py-1 text-[11px]"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmState({ kind: "delete-product", product })}
                              className="brut-btn brut-btn-danger py-1 text-[11px]"
                            >
                              Delete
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
          <Pagination page={productsPage} limit={15} total={productsTotal} onPageChange={setProductsPage} />
        </div>
      )}

      {tab === "coupons" && (
        <div className="flex flex-col gap-4">
          <div className="brut-card flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="text-sm text-neutral-700">
              {user?.role === "admin"
                ? "Platform coupons apply across all sellers."
                : "Your coupons apply strictly to your own products in a buyer's cart."}
            </p>
            <button
              type="button"
              onClick={() => {
                if (couponFormOpen && editingCouponId === null) {
                  setCouponFormOpen(false);
                } else {
                  openNewCouponForm();
                }
              }}
              className="brut-btn brut-btn-accent"
            >
              {couponFormOpen && editingCouponId === null ? "Close Form" : "+ Create Coupon"}
            </button>
          </div>

          {couponFormOpen && (
            <form
              ref={couponFormRef}
              onSubmit={handleSaveCoupon}
              className="brut-card-shadow flex flex-col gap-4 bg-[#fffef0] p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black pb-2">
                <h2 className="text-lg font-black uppercase">
                  {editingCouponId !== null ? `Edit Coupon ${cCode}` : "Create Coupon"}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    resetCouponForm();
                    setCouponFormOpen(false);
                  }}
                  className="brut-btn brut-btn-secondary py-1 text-[11px]"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                <div className="md:col-span-3">
                  <label htmlFor="c-code" className="brut-label">
                    Code
                  </label>
                  <input
                    ref={couponCodeRef}
                    id="c-code"
                    type="text"
                    required
                    disabled={editingCouponId !== null}
                    value={cCode}
                    onChange={(e) => setCCode(e.target.value.toUpperCase())}
                    placeholder="SPRING20"
                    className="brut-input font-mono uppercase disabled:bg-[#f5f5f0] disabled:text-neutral-600"
                  />
                </div>
                <div className="md:col-span-3">
                  <label htmlFor="c-type" className="brut-label">
                    Discount Type
                  </label>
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
                <div className="md:col-span-3">
                  <label htmlFor="c-discount" className="brut-label">
                    {cDiscountType === "fixed" ? "Discount ($)" : "Discount (%)"}
                  </label>
                  <input
                    ref={couponDiscountRef}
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
                <div className="md:col-span-3">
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
                <div className="md:col-span-6">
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
                  {user?.role !== "admin" && (
                    <p className="mt-1 font-mono text-[11px] text-neutral-600">
                      Applies to your store&apos;s items only.
                    </p>
                  )}
                </div>
                <div className="md:col-span-6">
                  <label htmlFor="c-expiry" className="brut-label">
                    Expiry Date & Time ({localTz})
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
              </div>

              <div className="flex flex-wrap justify-end gap-2 border-t-2 border-black pt-4">
                <button
                  type="button"
                  onClick={() => {
                    resetCouponForm();
                    setCouponFormOpen(false);
                  }}
                  className="brut-btn brut-btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" disabled={savingCoupon} className="brut-btn brut-btn-accent">
                  {savingCoupon ? "Saving..." : editingCouponId !== null ? "Save Changes" : "Create Coupon"}
                </button>
              </div>
            </form>
          )}

          <div className="brut-card overflow-x-auto">
            <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[11px] font-bold uppercase tracking-widest">
              Coupons ({coupons.length})
            </div>
            {couponsLoading ? (
              <p className="p-6 font-mono text-xs uppercase">Loading coupons...</p>
            ) : coupons.length === 0 ? (
              <p className="p-8 text-center font-mono text-xs uppercase text-neutral-600">No coupons created yet.</p>
            ) : (
              <table className="w-full min-w-[44rem] text-left font-mono text-xs">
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
                        {coupon.seller_id === null
                          ? "Platform"
                          : coupon.seller_id === user?.id
                            ? "Your store"
                            : coupon.seller_name || `Store #${coupon.seller_id}`}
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
                          className={`inline-block border-2 border-black px-2 py-0.5 text-[11px] font-bold uppercase ${
                            coupon.is_active ? "bg-[#ffe500]" : "bg-neutral-200 text-neutral-700"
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
                            className="brut-btn brut-btn-secondary py-1 text-[11px]"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleCoupon(coupon)}
                            className="brut-btn brut-btn-secondary py-1 text-[11px]"
                          >
                            {coupon.is_active ? "Pause" : "Enable"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmState({ kind: "delete-coupon", coupon })}
                            className="brut-btn brut-btn-danger py-1 text-[11px]"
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
        <div className="flex flex-col gap-4">
          <div className="brut-card">
            {disputesLoading ? (
              <p className="p-6 font-mono text-xs uppercase">Loading disputes...</p>
            ) : disputes.length === 0 ? (
              <p className="p-8 text-center font-mono text-xs uppercase text-neutral-600">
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
                        {dispute.order_status && <OrderStatusBadge status={dispute.order_status} />}
                      </div>
                      <span className="font-mono text-[11px] text-neutral-600">
                        {formatDateTime(dispute.created_at)}
                      </span>
                    </div>
                    <p className="mt-3 text-sm">
                      <span className="font-mono text-xs font-bold uppercase text-neutral-600">Reason: </span>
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
                        <strong className="font-mono uppercase">Support Decision: </strong>
                        {dispute.admin_response}
                      </div>
                    )}
                    {dispute.status !== "Resolved" && dispute.status !== "Rejected" && (
                      replyingDisputeId === dispute.id ? (
                        <form onSubmit={(e) => handleDisputeReply(e, dispute.id)} className="mt-3 flex flex-col gap-2">
                          <label htmlFor={`dispute-reply-${dispute.id}`} className="brut-label mb-0">
                            Your Response for Support Review
                          </label>
                          <textarea
                            id={`dispute-reply-${dispute.id}`}
                            rows={2}
                            required
                            value={disputeReplyText}
                            onChange={(e) => setDisputeReplyText(e.target.value)}
                            placeholder="Provide context or resolution details for support review..."
                            className="brut-input resize-y text-xs"
                          />
                          <div className="flex gap-2">
                            <button
                              type="submit"
                              disabled={savingDisputeReply}
                              className="brut-btn brut-btn-primary py-1 text-[11px]"
                            >
                              {savingDisputeReply ? "Sending..." : "Submit Response"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setReplyingDisputeId(null)}
                              className="brut-btn brut-btn-secondary py-1 text-[11px]"
                            >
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
                          className="brut-btn brut-btn-secondary mt-3 py-1 text-[11px]"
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
          <Pagination page={disputesPage} limit={15} total={disputesTotal} onPageChange={setDisputesPage} />
        </div>
      )}

      {tab === "orders" && (
        <div className="flex flex-col gap-4">
          <div className="brut-card bg-[#fffef0] px-4 py-3 text-sm text-neutral-800">
            Packing and shipping are handled by the Operations team. Track shipment status below.
          </div>

          <div className="brut-card flex flex-col gap-3 p-4">
            <input
              type="text"
              aria-label="Search orders by ID, tracking number, or product"
              value={ordersSearch}
              onChange={(e) => {
                setOrdersSearch(e.target.value);
                setOrdersPage(1);
              }}
              placeholder="Search by order ID, tracking number, or product title..."
              className="brut-input"
            />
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
          </div>

          <div className="brut-card overflow-x-auto">
            {ordersLoading ? (
              <p className="p-6 font-mono text-xs uppercase">Loading orders...</p>
            ) : orders.length === 0 ? (
              <p className="p-8 text-center font-mono text-xs uppercase text-neutral-600">No matching orders.</p>
            ) : (
              <table className="w-full min-w-[46rem] text-left text-sm">
                <thead className="border-b-2 border-black bg-[#f5f5f0] font-mono text-[11px] uppercase tracking-widest">
                  <tr>
                    <th className="px-4 py-3">Order</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Items</th>
                    <th className="px-4 py-3">Tracking</th>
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
                      <td className="px-4 py-3 font-mono text-xs text-neutral-700">
                        {order.tracking_number || "—"}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold">
                        {formatCurrency(order.seller_subtotal ?? order.total_amount ?? 0)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-neutral-600">
                        {formatDateTime(order.created_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link href={`/orders/${order.id}`} className="brut-btn brut-btn-secondary py-1 text-[11px]">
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

      <ConfirmModal
        open={confirmState !== null}
        title={
          confirmState?.kind === "delete-product"
            ? "Delete Product?"
            : "Delete Coupon?"
        }
        description={
          confirmState?.kind === "delete-product"
            ? `Remove "${confirmState.product.title}" from the marketplace catalog? Existing order history will remain intact.`
            : confirmState?.kind === "delete-coupon"
              ? `Permanently remove coupon code ${confirmState.coupon.code}? Buyers will no longer be able to apply it at checkout.`
              : ""
        }
        confirmLabel={confirmState?.kind === "delete-product" ? "Delete Product" : "Delete Coupon"}
        danger
        busy={confirmBusy}
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}

export default function SellerDashboardPage() {
  return (
    <Suspense fallback={<div className="brut-card p-8 font-mono text-xs font-bold uppercase">Loading dashboard...</div>}>
      <SellerDashboardContent />
    </Suspense>
  );
}
