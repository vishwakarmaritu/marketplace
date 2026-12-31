"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency, formatDateTime } from "@/lib/format";
import type { Order, OrderStatus, PaginatedResponse, PlatformAnalytics } from "@/lib/types";
import { ConfirmModal } from "@/components/ConfirmModal";
import { Pagination } from "@/components/Pagination";
import { OrderStatusBadge, StockBadge } from "@/components/StatusBadge";

const NEXT_STATUS_MAP: Partial<Record<OrderStatus, OrderStatus>> = {
  Placed: "Packed",
  Packed: "Shipped",
  Shipped: "Delivered",
};

const TERMINAL_STATUSES: OrderStatus[] = ["Delivered", "Cancelled", "Refunded", "Failed"];

export default function OpsPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();

  const [statusFilter, setStatusFilter] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [assignedToMe, setAssignedToMe] = useState(false);
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("oldest");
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

  const [bulkSelected, setBulkSelected] = useState<number[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function run() {
      setLoadError(null);
      try {
        const params = new URLSearchParams();
        params.set("page", String(page));
        params.set("limit", "15");
        params.set("sort", sortOrder);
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
          setBulkSelected([]);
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
  }, [page, statusFilter, appliedSearch, assignedToMe, sortOrder, refreshTick, pushToast]);

  function reloadQueue() {
    setRefreshTick((t) => t + 1);
  }

  async function handleClaimOrder(orderId: number) {
    setUpdatingId(orderId);
    try {
      await apiFetch(`/orders/${orderId}/claim`, { method: "POST" });
      pushToast(`Order #${orderId} assigned to you`, "success");
      reloadQueue();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to claim order"), "error");
    } finally {
      setUpdatingId(null);
    }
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

  async function handleBulkPack() {
    if (bulkSelected.length === 0) return;
    setBulkBusy(true);
    let ok = 0;
    let failed = 0;
    for (const id of bulkSelected) {
      try {
        await apiFetch(`/orders/${id}/status`, {
          method: "PATCH",
          body: { status: "Packed", note: "Marked Packed in batch queue" },
        });
        ok += 1;
      } catch {
        failed += 1;
      }
    }
    setBulkBusy(false);
    setBulkSelected([]);
    if (ok > 0) pushToast(`Marked ${ok} order${ok === 1 ? "" : "s"} as Packed`, "success");
    if (failed > 0) pushToast(`${failed} order${failed === 1 ? "" : "s"} could not be updated`, "error");
    reloadQueue();
  }

  async function handleConfirmCancel(reason: string) {
    if (!cancelTarget) return;
    setUpdatingId(cancelTarget.id);
    try {
      await apiFetch(`/orders/${cancelTarget.id}/cancel`, {
        method: "POST",
        body: { reason },
      });
      pushToast(`Order #${cancelTarget.id} cancelled`, "info");
      if (selectedOrderId === cancelTarget.id) {
        setSelectedOrderId(null);
        setTrackingInput("");
        setNoteInput("");
      }
      setCancelTarget(null);
      reloadQueue();
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to cancel order"), "error");
    } finally {
      setUpdatingId(null);
    }
  }

  const packableIds = orders.filter((o) => o.status === "Placed").map((o) => o.id);
  const unassignedCount = orders.filter(
    (o) => !TERMINAL_STATUSES.includes(o.status) && !o.assigned_ops_id
  ).length;
  const watchItems = analytics
    ? [...analytics.inventory.out_of_stock_items, ...analytics.inventory.low_stock_items].slice(0, 8)
    : [];

  return (
    <div className="flex flex-col gap-6">
      <section className="brut-card-shadow flex flex-col justify-between gap-3 bg-white p-6 md:flex-row md:items-end">
        <div>
          <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider">
            Fulfillment Control
          </p>
          <h1 className="text-3xl font-black uppercase tracking-tight md:text-4xl">Operations Order Queue</h1>
          <p className="mt-1 text-sm text-neutral-700">
            Advance orders in sequence: Placed → Packed → Shipped → Delivered.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {statusFilter && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter("");
                setPage(1);
              }}
              className="brut-btn brut-btn-secondary"
            >
              Show All Orders
            </button>
          )}
          <button type="button" onClick={reloadQueue} className="brut-btn brut-btn-secondary">
            Refresh Queue
          </button>
        </div>
      </section>

      {analytics && (
        <section className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7" aria-label="Filter queue by order status">
          {(["Placed", "Packed", "Shipped", "Delivered", "Cancelled", "Refunded", "Failed"] as OrderStatus[]).map((status) => (
            <button
              key={status}
              type="button"
              aria-pressed={statusFilter === status}
              onClick={() => {
                setStatusFilter(statusFilter === status ? "" : status);
                setPage(1);
              }}
              className={`cursor-pointer border-2 border-black p-4 text-left transition-colors ${
                statusFilter === status ? "bg-[#ffe500] shadow-[3px_3px_0_0_#000]" : "bg-white hover:bg-[#fafaf7]"
              }`}
            >
              <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-neutral-700">{status}</p>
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
          aria-label="Search fulfillment queue"
          className="brut-input min-w-[16rem] flex-1"
        />
        <select
          value={sortOrder}
          onChange={(e) => {
            setSortOrder(e.target.value as "newest" | "oldest");
            setPage(1);
          }}
          aria-label="Sort orders"
          className="border-2 border-black bg-white px-3 py-2 font-mono text-xs font-bold uppercase outline-none"
        >
          <option value="oldest">Oldest First (FIFO)</option>
          <option value="newest">Newest First</option>
        </select>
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

      {packableIds.length > 0 && (
        <div className="brut-card flex flex-wrap items-center justify-between gap-3 bg-[#fffef0] px-4 py-3">
          <label className="inline-flex cursor-pointer items-center gap-2 font-mono text-xs font-bold uppercase">
            <input
              type="checkbox"
              checked={packableIds.every((id) => bulkSelected.includes(id))}
              onChange={(e) => {
                setBulkSelected(e.target.checked ? packableIds : []);
              }}
              className="h-4 w-4 accent-black"
            />
            Select all Placed orders on this page ({packableIds.length})
          </label>
          {bulkSelected.length > 0 && (
            <button
              type="button"
              disabled={bulkBusy}
              onClick={handleBulkPack}
              className="brut-btn brut-btn-accent py-1.5 text-[11px]"
            >
              {bulkBusy ? "Updating..." : `Mark ${bulkSelected.length} Selected Packed →`}
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-9">
          <div className="brut-card">
            {loading ? (
              <p className="p-8 font-mono text-xs font-bold uppercase">Loading Queue...</p>
            ) : loadError && orders.length === 0 ? (
              <div className="flex flex-col items-center gap-3 p-8 text-center">
                <p className="font-mono text-xs font-bold text-[#b91c1c]">{loadError}</p>
                <button type="button" onClick={reloadQueue} className="brut-btn brut-btn-secondary py-1.5 text-[11px]">
                  Retry
                </button>
              </div>
            ) : orders.length === 0 ? (
              <p className="p-8 text-center text-sm text-neutral-600">No orders match your current filters.</p>
            ) : (
              <div className="divide-y-2 divide-black">
                {orders.map((order) => {
                  const nextStatus = NEXT_STATUS_MAP[order.status];
                  const isTerminal = TERMINAL_STATUSES.includes(order.status);
                  const isExpanded = selectedOrderId === order.id;
                  const canBulkPack = order.status === "Placed";
                  return (
                    <article key={order.id} className="p-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">
                          {canBulkPack && (
                            <input
                              type="checkbox"
                              checked={bulkSelected.includes(order.id)}
                              onChange={(e) => {
                                setBulkSelected((prev) =>
                                  e.target.checked ? [...prev, order.id] : prev.filter((id) => id !== order.id)
                                );
                              }}
                              aria-label={`Select order #${order.id} for batch packing`}
                              className="h-4 w-4 accent-black"
                            />
                          )}
                          <Link
                            href={`/orders/${order.id}`}
                            className="font-mono text-base font-black uppercase hover:underline"
                          >
                            Order #{order.id}
                          </Link>
                          <OrderStatusBadge status={order.status} />
                          <span className="text-xs text-neutral-700">
                            <strong>{order.buyer_name || `Buyer #${order.buyer_id ?? "—"}`}</strong>
                            {order.buyer_email ? ` (${order.buyer_email})` : ""}
                            {order.assigned_ops_id
                              ? ` · Assigned: ${order.assigned_ops_name || `Ops #${order.assigned_ops_id}`}`
                              : !isTerminal
                                ? " · Unassigned"
                                : ""}
                          </span>
                          {order.tracking_number && (
                            <span className="border border-black bg-[#f5f5f0] px-2 py-0.5 font-mono text-[11px] font-bold">
                              Tracking: {order.tracking_number}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="font-mono text-sm font-black">{formatCurrency(order.total_amount ?? 0)}</span>
                          <span className="font-mono text-[11px] text-neutral-600">
                            {formatDateTime(order.created_at)}
                          </span>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
                        <div className="min-w-0 flex-1 text-xs text-neutral-800">
                          <ul className="space-y-0.5">
                            {(order.items || []).map((i) => (
                              <li key={i.id}>
                                <strong>{i.quantity}×</strong> {i.product?.title || "Item"}
                                {i.seller_name ? (
                                  <span className="text-neutral-600"> — {i.seller_name}</span>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                          {order.shipping_address && (
                            <p className="mt-2 text-sm font-medium text-black">
                              <span className="font-mono text-[11px] font-bold uppercase text-neutral-600">Ship to: </span>
                              {order.shipping_address}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <Link href={`/orders/${order.id}`} className="brut-btn brut-btn-secondary py-1.5 text-[11px]">
                            Inspect
                          </Link>
                          {!isTerminal && order.assigned_ops_id !== user?.id && (
                            <button
                              type="button"
                              disabled={updatingId === order.id}
                              onClick={() => handleClaimOrder(order.id)}
                              className="brut-btn brut-btn-secondary py-1.5 text-[11px]"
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
                                className="brut-btn brut-btn-secondary py-1.5 text-[11px]"
                              >
                                {isExpanded ? "Hide Details" : "Add Tracking/Note"}
                              </button>
                              <button
                                type="button"
                                disabled={updatingId === order.id}
                                onClick={() => handleAdvanceStatus(order, nextStatus)}
                                className="brut-btn brut-btn-accent py-1.5 text-[11px]"
                              >
                                {updatingId === order.id
                                  ? "Updating..."
                                  : isExpanded
                                    ? `Save & Mark ${nextStatus} →`
                                    : `Mark ${nextStatus} →`}
                              </button>
                            </>
                          )}
                          {(order.status === "Placed" || order.status === "Packed") && (
                            <button
                              type="button"
                              disabled={updatingId === order.id}
                              onClick={() => setCancelTarget(order)}
                              className="brut-btn brut-btn-danger py-1.5 text-[11px]"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded && nextStatus && (
                        <div className="mt-4 grid grid-cols-1 gap-3 border-2 border-black bg-[#fafaf7] p-4 md:grid-cols-2">
                          <div>
                            <label htmlFor={`ops-trk-${order.id}`} className="brut-label">
                              Tracking Number (auto-generated on Ship if blank)
                            </label>
                            <input
                              id={`ops-trk-${order.id}`}
                              type="text"
                              value={trackingInput}
                              onChange={(e) => setTrackingInput(e.target.value)}
                              placeholder="TRK-XXXXXXXX"
                              className="brut-input font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label htmlFor={`ops-note-${order.id}`} className="brut-label">
                              Fulfillment Note (optional)
                            </label>
                            <input
                              id={`ops-note-${order.id}`}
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
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-neutral-600">
                  Queue Backlog
                </p>
                <dl className="mt-3 flex flex-col gap-2 font-mono text-xs">
                  <div className="flex justify-between">
                    <dt className="uppercase text-neutral-700">Ready to Pack</dt>
                    <dd className="font-black">{analytics.orders.by_status.Placed || 0}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="uppercase text-neutral-700">Awaiting Carrier</dt>
                    <dd className="font-black">{analytics.orders.by_status.Packed || 0}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="uppercase text-neutral-700">In Transit</dt>
                    <dd className="font-black">{analytics.orders.by_status.Shipped || 0}</dd>
                  </div>
                  <div className="flex justify-between border-t-2 border-black pt-2">
                    <dt className="uppercase text-neutral-700">Unassigned (page)</dt>
                    <dd className="font-black">{unassignedCount}</dd>
                  </div>
                </dl>
              </div>

              <div className="brut-card">
                <div className="border-b-2 border-black bg-[#f5f5f0] px-4 py-2.5 font-mono text-[11px] font-bold uppercase tracking-wider">
                  Inventory Watch ({analytics.inventory.out_of_stock_count + analytics.inventory.low_stock_count})
                </div>
                {watchItems.length === 0 ? (
                  <p className="p-4 text-xs text-neutral-600">No low or out-of-stock alerts.</p>
                ) : (
                  <ul className="divide-y-2 divide-black">
                    {watchItems.map((item) => (
                      <li key={item.id}>
                        <Link
                          href={`/product/${item.id}`}
                          className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs hover:bg-[#fffef0]"
                        >
                          <span className="truncate font-bold">{item.title}</span>
                          <StockBadge stock={item.stock} threshold={item.low_stock_threshold ?? 5} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </aside>
      </div>

      <ConfirmModal
        open={cancelTarget !== null}
        title={cancelTarget ? `Cancel Order #${cancelTarget.id}?` : "Cancel Order?"}
        description="Item stock will be restored, coupon usage released, and payment marked refunded."
        confirmLabel="Cancel Order"
        danger
        busy={cancelTarget !== null && updatingId === cancelTarget.id}
        inputLabel="Cancellation Reason (Optional)"
        inputPlaceholder="e.g. Out of delivery zone or customer request"
        inputDefaultValue={cancelTarget && selectedOrderId === cancelTarget.id ? noteInput : ""}
        onConfirm={handleConfirmCancel}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}
