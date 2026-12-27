"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency, formatDateTime } from "@/lib/format";
import type { Order, OrderStatus, PaginatedResponse, PlatformAnalytics } from "@/lib/types";
import { Pagination } from "@/components/Pagination";
import { OrderStatusBadge, StockBadge } from "@/components/StatusBadge";

const NEXT_STATUS_MAP: Partial<Record<OrderStatus, OrderStatus>> = {
  Placed: "Packed",
  Packed: "Shipped",
  Shipped: "Delivered",
};

export default function OpsPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();

  const [statusFilter, setStatusFilter] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [assignedToMe, setAssignedToMe] = useState(false);
  const [page, setPage] = useState(1);
  const [orders, setOrders] = useState<Order[]>([]);
  const [totalOrders, setTotalOrders] = useState(0);
  const [analytics, setAnalytics] = useState<PlatformAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [trackingInput, setTrackingInput] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function run() {
      setLoadError(null);
      try {
        const params = new URLSearchParams();
        params.set("page", String(page));
        params.set("limit", "15");
        if (statusFilter) params.set("status", statusFilter);
        if (appliedSearch.trim()) params.set("search", appliedSearch.trim());
        if (assignedToMe) params.set("assigned", "me");

        const [ordersRes, analyticsRes] = await Promise.all([
          apiFetch<PaginatedResponse<Order>>(`/orders?${params.toString()}`),
          apiFetch<PlatformAnalytics>("/analytics"),
        ]);
        if (!cancelled) {
          setOrders(ordersRes.items || []);
          setTotalOrders(ordersRes.total || 0);
          setAnalytics(analyticsRes);
        }
      } catch (err) {
        if (!cancelled) {
          const msg = getErrorMessage(err, "Failed to load fulfillment queue");
          setLoadError(msg);
          pushToast(msg, "error");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [page, statusFilter, appliedSearch, assignedToMe, refreshTick, pushToast]);

  async function handleClaimOrder(orderId: number) {
    setUpdatingId(orderId);
    try {
      await apiFetch(`/orders/${orderId}/claim`, { method: "POST" });
      pushToast(`Order #${orderId} claimed`, "success");
      reloadQueue();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to claim order"), "error");
    } finally {
      setUpdatingId(null);
    }
  }

  function reloadQueue() {
    setRefreshTick((t) => t + 1);
  }

  async function handleAdvanceStatus(order: Order, nextStatus: OrderStatus) {
    setUpdatingId(order.id);
    try {
      const body: Record<string, string> = { status: nextStatus };
      if (selectedOrderId === order.id) {
        if (trackingInput.trim()) body.tracking_number = trackingInput.trim();
        if (noteInput.trim()) body.note = noteInput.trim();
      }
      await apiFetch(`/orders/${order.id}/status`, {
        method: "PATCH",
        body,
      });
      pushToast(`Order #${order.id} marked ${nextStatus}`, "success");
      if (selectedOrderId === order.id) {
        setSelectedOrderId(null);
        setTrackingInput("");
        setNoteInput("");
      }
      reloadQueue();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to update order status"), "error");
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleCancelOrder(order: Order) {
    if (!window.confirm(`Cancel Order #${order.id}? Stock will be restored and mock payment refunded.`)) return;
    setUpdatingId(order.id);
    try {
      const reason = selectedOrderId === order.id ? noteInput.trim() : "";
      await apiFetch(`/orders/${order.id}/cancel`, {
        method: "POST",
        body: { reason },
      });
      pushToast(`Order #${order.id} cancelled`, "info");
      if (selectedOrderId === order.id) {
        setSelectedOrderId(null);
        setTrackingInput("");
        setNoteInput("");
      }
      reloadQueue();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to cancel order"), "error");
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="brut-card-shadow flex flex-col justify-between gap-3 bg-white p-6 md:flex-row md:items-end">
        <div>
          <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest">
            Fulfillment Control
          </p>
          <h1 className="text-3xl font-black uppercase tracking-tight md:text-4xl">Operations Order Queue</h1>
          <p className="mt-1 text-sm text-neutral-600">
            Advance paid orders strictly in sequence: Placed → Packed → Shipped → Delivered.
          </p>
        </div>
        <button type="button" onClick={reloadQueue} className="brut-btn brut-btn-secondary">
          Refresh Queue
        </button>
      </section>

      {analytics && (
        <section className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          {(["Placed", "Packed", "Shipped", "Delivered", "Cancelled", "Refunded", "Failed"] as OrderStatus[]).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => {
                setStatusFilter(statusFilter === status ? "" : status);
                setPage(1);
              }}
              className={`cursor-pointer border-2 border-black p-4 text-left transition-colors ${
                statusFilter === status ? "bg-[#ffe500] shadow-[3px_3px_0_0_#000]" : "bg-white hover:bg-[#fafaf7]"
              }`}
            >
              <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-600">{status}</p>
              <p className="mt-1 font-mono text-3xl font-black">{analytics.orders.by_status[status] || 0}</p>
            </button>
          ))}
        </section>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setAppliedSearch(searchInput.trim());
          setPage(1);
        }}
        className="brut-card flex flex-wrap items-center gap-3 p-4"
      >
        <input
          type="text"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search order #, tracking #, buyer name or email..."
          className="brut-input min-w-[16rem] flex-1"
        />
        <label className="inline-flex cursor-pointer items-center gap-2 font-mono text-xs font-bold uppercase">
          <input
            type="checkbox"
            checked={assignedToMe}
            onChange={(e) => {
              setAssignedToMe(e.target.checked);
              setPage(1);
            }}
            className="h-4 w-4 accent-black"
          />
          Assigned to me
        </label>
        <button type="submit" className="brut-btn brut-btn-primary">
          Search
        </button>
        {(appliedSearch || assignedToMe || statusFilter) && (
          <button
            type="button"
            onClick={() => {
              setSearchInput("");
              setAppliedSearch("");
              setAssignedToMe(false);
              setStatusFilter("");
              setPage(1);
            }}
            className="brut-btn brut-btn-secondary"
          >
            Clear
          </button>
        )}
      </form>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-9">
          <div className="brut-card overflow-x-auto">
            {loading ? (
              <p className="p-8 font-mono text-xs font-bold uppercase">Loading Queue...</p>
            ) : loadError && orders.length === 0 ? (
              <div className="flex flex-col items-center gap-3 p-8 text-center">
                <p className="font-mono text-xs font-bold text-[#b91c1c]">{loadError}</p>
                <button type="button" onClick={reloadQueue} className="brut-btn brut-btn-secondary py-1.5 text-[10px]">
                  Retry
                </button>
              </div>
            ) : orders.length === 0 ? (
              <p className="p-8 text-center font-mono text-xs uppercase text-neutral-500">No orders in this filter.</p>
            ) : (
              <div className="divide-y-2 divide-black">
                {orders.map((order) => {
                  const nextStatus = NEXT_STATUS_MAP[order.status];
                  const isExpanded = selectedOrderId === order.id;
                  return (
                    <article key={order.id} className="p-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">
                          <Link
                            href={`/orders/${order.id}`}
                            className="font-mono text-base font-black uppercase hover:underline"
                          >
                            Order #{order.id}
                          </Link>
                          <OrderStatusBadge status={order.status} />
                          <span className="font-mono text-xs text-neutral-600">
                            Buyer #{order.buyer_id ?? "—"}
                            {order.assigned_ops_id ? ` · Ops #${order.assigned_ops_id}` : ""}
                          </span>
                          {order.tracking_number && (
                            <span className="border border-black bg-[#f5f5f0] px-2 py-0.5 font-mono text-[10px] font-bold">
                              TRK: {order.tracking_number}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="font-mono text-sm font-black">{formatCurrency(order.total_amount ?? 0)}</span>
                          <span className="font-mono text-[11px] text-neutral-500">
                            {formatDateTime(order.created_at)}
                          </span>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
                        <div className="text-xs text-neutral-700">
                          <p>
                            {(order.items || []).map((i) => `${i.quantity}× ${i.product?.title || `#${i.product_id}`}`).join(", ")}
                          </p>
                          {order.shipping_address && (
                            <p className="mt-1 font-mono text-[11px] text-neutral-500">
                              Ship to: {order.shipping_address}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <Link href={`/orders/${order.id}`} className="brut-btn brut-btn-secondary py-1.5 text-[10px]">
                            Inspect
                          </Link>
                          {order.assigned_ops_id !== user?.id && (
                            <button
                              type="button"
                              disabled={updatingId === order.id}
                              onClick={() => handleClaimOrder(order.id)}
                              className="brut-btn brut-btn-secondary py-1.5 text-[10px]"
                            >
                              Claim
                            </button>
                          )}
                          {nextStatus && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  if (isExpanded) {
                                    setSelectedOrderId(null);
                                  } else {
                                    setSelectedOrderId(order.id);
                                    setTrackingInput(order.tracking_number || "");
                                    setNoteInput("");
                                  }
                                }}
                                className="brut-btn brut-btn-secondary py-1.5 text-[10px]"
                              >
                                {isExpanded ? "Hide Note" : "Add Tracking/Note"}
                              </button>
                              <button
                                type="button"
                                disabled={updatingId === order.id}
                                onClick={() => handleAdvanceStatus(order, nextStatus)}
                                className="brut-btn brut-btn-accent py-1.5 text-[10px]"
                              >
                                {updatingId === order.id ? "Updating..." : `Mark ${nextStatus} →`}
                              </button>
                            </>
                          )}
                          {(order.status === "Placed" || order.status === "Packed") && (
                            <button
                              type="button"
                              disabled={updatingId === order.id}
                              onClick={() => handleCancelOrder(order)}
                              className="brut-btn brut-btn-danger py-1.5 text-[10px]"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded && nextStatus && (
                        <div className="mt-4 grid grid-cols-1 gap-3 border-2 border-black bg-[#fafaf7] p-4 md:grid-cols-2">
                          <div>
                            <label className="brut-label">Tracking Number (auto-generated on Ship if blank)</label>
                            <input
                              type="text"
                              value={trackingInput}
                              onChange={(e) => setTrackingInput(e.target.value)}
                              placeholder="TRK-XXXXXXXX"
                              className="brut-input font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label className="brut-label">Fulfillment Note (optional)</label>
                            <input
                              type="text"
                              value={noteInput}
                              onChange={(e) => setNoteInput(e.target.value)}
                              placeholder="Packed at warehouse B"
                              className="brut-input text-xs"
                            />
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
          <Pagination page={page} limit={15} total={totalOrders} onPageChange={setPage} />
        </div>

        <aside className="flex flex-col gap-4 lg:col-span-3">
          {analytics && (
            <>
              <div className="brut-card p-5">
                <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-500">
                  Net Delivered Revenue
                </p>
                <p className="mt-1 font-mono text-2xl font-black">
                  {formatCurrency(analytics.sales.total_delivered_revenue)}
                </p>
                {analytics.sales.gross_delivered_revenue !== undefined && (
                  <p className="mt-1 font-mono text-[10px] uppercase text-neutral-600">
                    Gross {formatCurrency(analytics.sales.gross_delivered_revenue)} · -
                    {formatCurrency(analytics.sales.total_delivered_discounts ?? 0)} disc.
                  </p>
                )}
                <p className="mt-2 font-mono text-[11px] uppercase text-neutral-600">
                  {analytics.orders.successful_count} active // {analytics.orders.failed_count} failed
                </p>
              </div>

              <div className="brut-card">
                <div className="border-b-2 border-black bg-[#f5f5f0] px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-widest">
                  Inventory Watch ({analytics.inventory.out_of_stock_count + analytics.inventory.low_stock_count})
                </div>
                {analytics.inventory.out_of_stock_items.length === 0 &&
                analytics.inventory.low_stock_items.length === 0 ? (
                  <p className="p-4 font-mono text-xs uppercase text-neutral-500">No stock alerts.</p>
                ) : (
                  <ul className="divide-y-2 divide-black">
                    {[...analytics.inventory.out_of_stock_items, ...analytics.inventory.low_stock_items].map((item) => (
                      <li key={item.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                        <span className="truncate font-bold">{item.title}</span>
                        <StockBadge stock={item.stock} threshold={item.low_stock_threshold ?? 5} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
