"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency, formatDateTime } from "@/lib/format";
import type { DisputeSummary, Order, PaginatedResponse, RefundsListResponse, RefundSummary } from "@/lib/types";
import { Pagination } from "@/components/Pagination";
import { RoleGuard } from "@/components/RoleGuard";
import { DisputeStatusBadge, OrderStatusBadge, RefundStatusBadge } from "@/components/StatusBadge";

const PAGE_LIMIT = 10;
type OrdersTab = "orders" | "refunds" | "disputes";

function normalizeTab(raw: string | null): OrdersTab {
  if (raw === "refunds" || raw === "disputes") return raw;
  return "orders";
}

function OrdersContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlTab = normalizeTab(searchParams.get("tab"));

  const [tab, setTab] = useState<OrdersTab>(urlTab);
  const [prevUrlTab, setPrevUrlTab] = useState<OrdersTab>(urlTab);
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [refundsPage, setRefundsPage] = useState(1);
  const [disputesPage, setDisputesPage] = useState(1);

  const [orders, setOrders] = useState<Order[]>([]);
  const [totalOrders, setTotalOrders] = useState(0);
  const [refunds, setRefunds] = useState<RefundSummary[]>([]);
  const [totalRefunds, setTotalRefunds] = useState(0);
  const [disputes, setDisputes] = useState<DisputeSummary[]>([]);
  const [totalDisputes, setTotalDisputes] = useState(0);
  const [loadedKey, setLoadedKey] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (urlTab !== prevUrlTab) {
    setPrevUrlTab(urlTab);
    setTab(urlTab);
  }

  function selectTab(next: OrdersTab) {
    setTab(next);
    if (next === "orders") {
      router.replace("/orders");
    } else {
      router.replace(`/orders?tab=${next}`);
    }
  }

  const currentKey =
    tab === "orders"
      ? `orders:${statusFilter}:${page}`
      : tab === "refunds"
        ? `refunds:${refundsPage}`
        : `disputes:${disputesPage}`;
  const loading = loadedKey !== currentKey;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        if (tab === "orders") {
          const params = new URLSearchParams();
          if (statusFilter) params.set("status", statusFilter);
          params.set("page", String(page));
          params.set("limit", String(PAGE_LIMIT));
          const data = await apiFetch<PaginatedResponse<Order>>(`/orders?${params.toString()}`);
          if (!cancelled) {
            setOrders(data.items || []);
            setTotalOrders(data.total || 0);
            setError(null);
          }
        } else if (tab === "refunds") {
          const data = await apiFetch<RefundsListResponse>(`/refunds?page=${refundsPage}&limit=${PAGE_LIMIT}`);
          if (!cancelled) {
            setRefunds(data.refunds || []);
            setTotalRefunds(data.total || 0);
            setError(null);
          }
        } else {
          const data = await apiFetch<{ disputes: DisputeSummary[]; total?: number }>(`/disputes?page=${disputesPage}&limit=${PAGE_LIMIT}`);
          if (!cancelled) {
            setDisputes(data.disputes || []);
            setTotalDisputes(data.total ?? (data.disputes || []).length);
            setError(null);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(getErrorMessage(err, "Failed to load records"));
        }
      } finally {
        if (!cancelled) setLoadedKey(currentKey);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [tab, statusFilter, page, refundsPage, disputesPage, currentKey]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-black pb-4">
        <div>
          <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider">
            Buyer Account
          </p>
          <h1 className="text-3xl font-black uppercase tracking-tight md:text-4xl">Orders, Refunds &amp; Disputes</h1>
        </div>

        <div role="tablist" aria-label="Order sections" className="flex flex-wrap gap-2">
          {(
            [
              ["orders", "Order History"],
              ["refunds", "Refunds"],
              ["disputes", "My Disputes"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => selectTab(key)}
              className={`brut-btn ${tab === key ? "brut-btn-primary" : "brut-btn-secondary"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === "orders" && (
        <div className="flex flex-wrap gap-2">
          {["", "Placed", "Packed", "Shipped", "Delivered", "Cancelled", "Refunded", "Failed"].map((status) => (
            <button
              key={status || "ALL"}
              type="button"
              onClick={() => {
                setStatusFilter(status);
                setPage(1);
              }}
              className={`cursor-pointer border-2 border-black px-3 py-1.5 font-mono text-[11px] font-bold uppercase ${
                statusFilter === status ? "bg-[#ffe500] text-black" : "bg-white hover:bg-[#f5f5f0]"
              }`}
            >
              {status || "All"}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div role="alert" className="border-2 border-[#b91c1c] bg-[#fef2f2] p-4 font-mono text-xs font-bold text-[#b91c1c]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="brut-card-shadow p-8 font-mono text-xs font-bold uppercase tracking-widest">
          Loading...
        </div>
      ) : tab === "orders" ? (
        orders.length === 0 ? (
          <div className="brut-card p-12 text-center">
            <p className="font-mono text-sm font-bold uppercase tracking-widest">
              {statusFilter ? `No ${statusFilter} orders found` : "No orders yet"}
            </p>
            {statusFilter ? (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter("");
                  setPage(1);
                }}
                className="brut-btn brut-btn-secondary mt-5"
              >
                Clear Filter
              </button>
            ) : (
              <Link href="/" className="brut-btn brut-btn-accent mt-5">
                Start Shopping →
              </Link>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-4">
              {orders.map((order) => (
                <article key={order.id} className="brut-card p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-black pb-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-mono text-sm font-black uppercase">Order #{order.id}</span>
                      <OrderStatusBadge status={order.status} />
                      {order.tracking_number && (
                        <span className="font-mono text-[11px] text-neutral-700">
                          Tracking: <strong className="text-black">{order.tracking_number}</strong>
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-xs text-neutral-600">{formatDateTime(order.created_at)}</span>
                  </div>

                  <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
                    <div>
                      <p className="font-mono text-xs uppercase text-neutral-600">
                        {(order.items || []).length} item{(order.items || []).length === 1 ? "" : "s"}
                        {order.coupon_code ? ` · Coupon: ${order.coupon_code}` : ""}
                      </p>
                      <ul className="mt-1 text-sm font-medium text-neutral-900">
                        {(order.items || []).slice(0, 3).map((item) => (
                          <li key={item.id}>
                            {item.quantity} × {item.product?.title || "Item"}
                          </li>
                        ))}
                        {(order.items || []).length > 3 && (
                          <li className="font-mono text-xs text-neutral-600">
                            + {(order.items || []).length - 3} more
                          </li>
                        )}
                      </ul>
                    </div>

                    <div className="flex items-center gap-4">
                      <div className="text-right font-mono">
                        <p className="text-[11px] font-bold uppercase text-neutral-600">Total</p>
                        <p className="text-xl font-black">{formatCurrency(order.total_amount ?? 0)}</p>
                      </div>
                      <Link href={`/orders/${order.id}`} className="brut-btn brut-btn-primary">
                        Track →
                      </Link>
                    </div>
                  </div>
                </article>
              ))}
            </div>
            <Pagination page={page} limit={PAGE_LIMIT} total={totalOrders} onPageChange={setPage} />
          </>
        )
      ) : tab === "refunds" ? (
        refunds.length === 0 ? (
          <div className="brut-card p-12 text-center text-sm text-neutral-600">
            No cancellation or refund records yet.
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-4">
              {refunds.map((refund) => (
                <article key={refund.id} className="brut-card p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black pb-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-mono text-sm font-black uppercase">
                        {refund.type === "cancellation" ? "Cancellation" : "Refund"} #{refund.id}
                      </span>
                      <RefundStatusBadge status={refund.status} />
                      <Link
                        href={`/orders/${refund.order_id}`}
                        className="font-mono text-xs font-bold underline underline-offset-4 hover:bg-[#ffe500]"
                      >
                        Order #{refund.order_id}
                      </Link>
                      <span className="font-mono text-xs font-black">{formatCurrency(refund.amount ?? 0)}</span>
                    </div>
                    <span className="font-mono text-xs text-neutral-600">{formatDateTime(refund.created_at)}</span>
                  </div>
                  <p className="mt-3 text-sm">
                    <span className="font-mono text-xs font-bold uppercase text-neutral-600">Reason: </span>
                    {refund.reason}
                  </p>
                  {refund.refund_reference && (
                    <p className="mt-2 font-mono text-xs">
                      Reference: <strong>{refund.refund_reference}</strong>
                    </p>
                  )}
                  {refund.return_tracking_number && (
                    <p className="mt-1 font-mono text-xs">
                      Return Tracking:{" "}
                      <strong>
                        {refund.return_carrier ? `${refund.return_carrier} ` : ""}
                        {refund.return_tracking_number}
                      </strong>
                    </p>
                  )}
                  {refund.admin_note && (
                    <div className="mt-3 border-2 border-black bg-[#f5f5f0] p-3 text-sm">
                      <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-neutral-600">
                        Support Note
                      </p>
                      <p className="mt-1">{refund.admin_note}</p>
                    </div>
                  )}
                </article>
              ))}
            </div>
            <Pagination page={refundsPage} limit={PAGE_LIMIT} total={totalRefunds} onPageChange={setRefundsPage} />
          </>
        )
      ) : disputes.length === 0 ? (
        <div className="brut-card p-12 text-center text-sm text-neutral-600">
          You have not raised any disputes.
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-4">
            {disputes.map((dispute) => (
              <article key={dispute.id} className="brut-card p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black pb-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-mono text-sm font-black uppercase">Dispute #{dispute.id}</span>
                    <DisputeStatusBadge status={dispute.status} />
                    <Link
                      href={`/orders/${dispute.order_id}`}
                      className="font-mono text-xs font-bold underline underline-offset-4 hover:bg-[#ffe500]"
                    >
                      Order #{dispute.order_id}
                    </Link>
                  </div>
                  <span className="font-mono text-xs text-neutral-600">{formatDateTime(dispute.created_at)}</span>
                </div>
                <p className="mt-3 text-sm">
                  <span className="font-mono text-xs font-bold uppercase text-neutral-600">Reason: </span>
                  {dispute.reason}
                </p>
                {dispute.seller_response && (
                  <div className="mt-3 border-l-4 border-black bg-[#fffef0] p-3 text-sm">
                    <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-neutral-600">
                      Seller Response
                    </p>
                    <p className="mt-1">{dispute.seller_response}</p>
                  </div>
                )}
                {dispute.admin_response && (
                  <div className="mt-3 border-2 border-black bg-[#f5f5f0] p-3 text-sm">
                    <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-neutral-600">
                      Support Response
                    </p>
                    <p className="mt-1">{dispute.admin_response}</p>
                  </div>
                )}
              </article>
            ))}
          </div>
          <Pagination page={disputesPage} limit={PAGE_LIMIT} total={totalDisputes} onPageChange={setDisputesPage} />
        </>
      )}
    </div>
  );
}

export default function OrdersPage() {
  return (
    <RoleGuard allowedRoles={["buyer"]}>
      <Suspense
        fallback={
          <div className="brut-card-shadow p-8 font-mono text-xs font-bold uppercase tracking-widest">
            Loading...
          </div>
        }
      >
        <OrdersContent />
      </Suspense>
    </RoleGuard>
  );
}
