"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency, formatDateTime, roleHomePath } from "@/lib/format";
import type { Order, RefundsListResponse, RefundSummary } from "@/lib/types";
import { OrderStepper } from "@/components/OrderStepper";
import { RoleGuard } from "@/components/RoleGuard";
import { OrderStatusBadge, RefundStatusBadge } from "@/components/StatusBadge";

function OrderDetailContent() {
  const params = useParams<{ id: string }>();
  const orderId = params?.id;
  const { user } = useAuth();
  const { pushToast } = useToast();

  const [order, setOrder] = useState<Order | null>(null);
  const [refunds, setRefunds] = useState<RefundSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const [reason, setReason] = useState("");
  const [disputeError, setDisputeError] = useState<string | null>(null);
  const [disputeSuccess, setDisputeSuccess] = useState<string | null>(null);
  const [submittingDispute, setSubmittingDispute] = useState(false);

  const [cancelReason, setCancelReason] = useState("");
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const [refundReason, setRefundReason] = useState("");
  const [refundAmount, setRefundAmount] = useState("");
  const [refundError, setRefundError] = useState<string | null>(null);
  const [requestingRefund, setRequestingRefund] = useState(false);

  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;
    async function run() {
      try {
        const data = await apiFetch<Order>(`/orders/track/${orderId}`);
        let orderRefunds: RefundSummary[] = [];
        if (user) {
          try {
            const rf = await apiFetch<RefundsListResponse>(`/refunds?order_id=${encodeURIComponent(orderId)}`);
            orderRefunds = rf.refunds || [];
          } catch {
            orderRefunds = [];
          }
        }
        if (!cancelled) {
          setOrder(data);
          setRefunds(orderRefunds);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(getErrorMessage(err, "Order not found"));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [orderId, user, refreshTick]);

  async function handleCancelOrder(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!order) return;
    if (!window.confirm(`Cancel Order #${order.id}? Stock will be restored and payment marked refunded.`)) return;
    setCancelError(null);
    setCancelling(true);
    try {
      await apiFetch(`/orders/${order.id}/cancel`, {
        method: "POST",
        body: { reason: cancelReason.trim() },
      });
      setCancelReason("");
      pushToast(`Order #${order.id} cancelled`, "success");
      setRefreshTick((t) => t + 1);
    } catch (err) {
      setCancelError(getErrorMessage(err, "Could not cancel order"));
    } finally {
      setCancelling(false);
    }
  }

  async function handleRequestRefund(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!order) return;
    setRefundError(null);
    if (!refundReason.trim()) {
      setRefundError("Please explain why you are requesting a refund.");
      return;
    }
    setRequestingRefund(true);
    try {
      const payload: { reason: string; amount?: number } = { reason: refundReason.trim() };
      if (refundAmount.trim()) {
        const amt = Number(refundAmount);
        if (!Number.isFinite(amt) || amt <= 0) {
          setRefundError("Enter a valid positive refund amount.");
          setRequestingRefund(false);
          return;
        }
        payload.amount = amt;
      }
      await apiFetch(`/orders/${order.id}/refund`, {
        method: "POST",
        body: payload,
      });
      setRefundReason("");
      setRefundAmount("");
      pushToast("Refund request submitted for admin review", "success");
      setRefreshTick((t) => t + 1);
    } catch (err) {
      setRefundError(getErrorMessage(err, "Could not submit refund request"));
    } finally {
      setRequestingRefund(false);
    }
  }

  async function handleRaiseDispute(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!order) return;
    setDisputeError(null);
    setDisputeSuccess(null);
    if (!reason.trim()) {
      setDisputeError("Please describe the issue before submitting.");
      return;
    }

    setSubmittingDispute(true);
    try {
      await apiFetch(`/orders/${order.id}/dispute`, {
        method: "POST",
        body: { reason: reason.trim() },
      });
      setReason("");
      setDisputeSuccess("Dispute submitted. Our admin team will review it.");
      pushToast("Dispute raised", "success");
    } catch (err) {
      setDisputeError(getErrorMessage(err, "Could not raise dispute"));
    } finally {
      setSubmittingDispute(false);
    }
  }

  if (loading) {
    return (
      <div className="brut-card-shadow p-8 font-mono text-xs font-bold uppercase tracking-widest">
        Loading Order...
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="brut-card-shadow max-w-xl p-8">
        <h1 className="text-2xl font-black uppercase">Order Unavailable</h1>
        <p className="mt-2 text-sm text-neutral-600">{error}</p>
        <Link href={user ? (user.role === "buyer" ? "/orders" : roleHomePath(user.role)) : "/"} className="brut-btn brut-btn-primary mt-6">
          ← Back
        </Link>
      </div>
    );
  }

  const backHref = user?.role === "buyer" ? "/orders" : user ? roleHomePath(user.role) : "/";

  return (
    <div className="flex flex-col gap-6">
      <div className="font-mono text-xs uppercase tracking-wider">
        <Link href={backHref} className="font-bold underline-offset-4 hover:bg-[#ffe500] hover:underline">
          ← Back to {user?.role === "buyer" ? "Orders" : "Workspace"}
        </Link>
      </div>

      <section className="brut-card-shadow bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-black pb-4">
          <div>
            <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-500">
              Placed {formatDateTime(order.created_at)}
            </p>
            <h1 className="text-3xl font-black uppercase tracking-tight">Order #{order.id}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {order.tracking_number && (
              <span className="border-2 border-black bg-[#f5f5f0] px-3 py-1 font-mono text-xs font-bold">
                TRK: {order.tracking_number}
              </span>
            )}
            <OrderStatusBadge status={order.status} />
          </div>
        </div>

        <div className="mt-6">
          <OrderStepper order={order} />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="brut-card lg:col-span-7">
          <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[10px] font-bold uppercase tracking-widest">
            {user?.role === "seller" ? "Your Line Items" : "Order Items"}
          </div>
          <ul className="divide-y-2 divide-black">
            {(order.items || []).map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-5">
                <div>
                  <Link
                    href={`/product/${item.product_id}`}
                    className="font-black uppercase tracking-tight hover:underline"
                  >
                    {item.product?.title || `Product #${item.product_id}`}
                  </Link>
                  <p className="mt-0.5 font-mono text-xs text-neutral-600">
                    Qty {item.quantity} × {formatCurrency(item.price)}
                  </p>
                  {order.status === "Delivered" && user?.role === "buyer" && (
                    <Link
                      href={`/product/${item.product_id}`}
                      className="mt-2 inline-block font-mono text-[11px] font-bold uppercase underline underline-offset-4 hover:bg-[#ffe500]"
                    >
                      Rate & Review Item →
                    </Link>
                  )}
                </div>
                <span className="font-mono text-sm font-black">
                  {formatCurrency(item.quantity * item.price)}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <div className="flex flex-col gap-6 lg:col-span-5">
          <section className="brut-card p-5">
            <h2 className="mb-3 border-b-2 border-black pb-2 text-lg font-black uppercase">
              {user?.role === "seller" ? "Summary" : "Summary & Payment"}
            </h2>
            <dl className="flex flex-col gap-2 font-mono text-xs">
              {user?.role === "seller" && order.seller_subtotal !== undefined ? (
                <div className="flex justify-between text-base font-black">
                  <dt className="uppercase">Seller Subtotal</dt>
                  <dd>{formatCurrency(order.seller_subtotal)}</dd>
                </div>
              ) : (
                <>
                  <div className="flex justify-between">
                    <dt className="text-neutral-600 uppercase">Subtotal</dt>
                    <dd className="font-bold">{formatCurrency(order.subtotal || order.total_amount || 0)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-neutral-600 uppercase">
                      Discount {order.coupon_code ? `(${order.coupon_code})` : ""}
                    </dt>
                    <dd className="font-bold">-{formatCurrency(order.discount_amount || 0)}</dd>
                  </div>
                  <div className="flex justify-between border-t-2 border-black pt-2 text-base font-black">
                    <dt className="uppercase">Total</dt>
                    <dd>{formatCurrency(order.total_amount ?? 0)}</dd>
                  </div>
                </>
              )}

              {order.shipping_address && user?.role !== "seller" && (
                <div className="mt-3 border-t-2 border-black pt-3">
                  <dt className="text-[10px] font-bold uppercase text-neutral-500">Shipping Address</dt>
                  <dd className="mt-1 whitespace-pre-wrap font-sans text-sm">{order.shipping_address}</dd>
                </div>
              )}

              {order.payment && user?.role !== "seller" && (
                <div className="mt-3 border-t-2 border-black pt-3">
                  <dt className="text-[10px] font-bold uppercase text-neutral-500">Payment Record</dt>
                  <dd className="mt-1 flex flex-col gap-1">
                    <span>
                      Method: <strong className="uppercase">{order.payment.method}</strong>
                    </span>
                    <span>
                      Status: <strong>{order.payment.status}</strong>
                    </span>
                    <span>
                      Ref: <strong>{order.payment.reference}</strong>
                    </span>
                    {order.payment.refund_reference && (
                      <span className="text-[#b91c1c]">
                        Refund Ref: <strong>{order.payment.refund_reference}</strong>
                      </span>
                    )}
                  </dd>
                </div>
              )}
            </dl>
          </section>

          {user && refunds.length > 0 && (
            <section className="brut-card p-5">
              <h2 className="mb-3 border-b-2 border-black pb-2 text-lg font-black uppercase">
                Cancellation / Refund Records
              </h2>
              <ul className="flex flex-col gap-3">
                {refunds.map((rf) => (
                  <li key={rf.id} className="border-2 border-black bg-[#fafaf7] p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold uppercase">
                        {rf.type === "cancellation" ? "Cancellation" : "Refund"} #{rf.id}
                        {rf.amount !== undefined ? ` · ${formatCurrency(rf.amount)}` : ""}
                      </span>
                      <RefundStatusBadge status={rf.status} />
                    </div>
                    {rf.reason && <p className="mt-1.5 text-neutral-800">{rf.reason}</p>}
                    {rf.restock_items && (
                      <p className="mt-1 font-mono text-[11px] text-neutral-700">Items restocked to inventory.</p>
                    )}
                    {rf.refund_reference && (
                      <p className="mt-1 font-mono text-[11px]">
                        Ref: <strong>{rf.refund_reference}</strong>
                      </p>
                    )}
                    {rf.return_tracking_number && (
                      <p className="mt-1 font-mono text-[11px]">
                        Return: <strong>{rf.return_carrier ? `${rf.return_carrier} ` : ""}{rf.return_tracking_number}</strong>
                      </p>
                    )}
                    {rf.admin_note && (
                      <p className="mt-1 font-mono text-[11px] text-neutral-600">Note: {rf.admin_note}</p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {((user?.role === "buyer" && order.status === "Placed") ||
            ((user?.role === "operations" || user?.role === "admin") &&
              (order.status === "Placed" || order.status === "Packed"))) && (
            <section className="brut-card p-5">
              <h2 className="mb-2 text-lg font-black uppercase">Cancel Order</h2>
              <p className="mb-3 text-xs text-neutral-600">
                Cancelling restores item stock, releases any applied coupon usage, and issues a mock refund.
              </p>
              {cancelError && (
                <div className="mb-3 border-2 border-[#b91c1c] bg-[#fef2f2] px-3 py-2 font-mono text-xs font-bold text-[#b91c1c]">
                  {cancelError}
                </div>
              )}
              <form onSubmit={handleCancelOrder} className="flex flex-col gap-3">
                <textarea
                  rows={2}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Optional reason for cancellation..."
                  className="brut-input resize-y"
                />
                <button type="submit" disabled={cancelling} className="brut-btn brut-btn-danger">
                  {cancelling ? "Cancelling..." : "Cancel Order & Refund"}
                </button>
              </form>
            </section>
          )}

          {user?.role === "buyer" &&
            order.status === "Delivered" &&
            (() => {
              const committed = refunds
                .filter((r) => r.status === "Requested" || r.status === "Approved" || r.status === "Processed")
                .reduce((sum, r) => sum + (r.amount ?? 0), 0);
              const remaining = Math.max(0, (order.total_amount ?? 0) - committed);
              return remaining > 0.005 ? (
                <section className="brut-card p-5">
                  <h2 className="mb-2 text-lg font-black uppercase">Request a Refund</h2>
                  <p className="mb-3 text-xs text-neutral-600">
                    Remaining refundable balance: <strong>{formatCurrency(remaining)}</strong>. Leave amount blank to
                    request the full balance, or enter a partial amount.
                  </p>
                  {refundError && (
                    <div className="mb-3 border-2 border-[#b91c1c] bg-[#fef2f2] px-3 py-2 font-mono text-xs font-bold text-[#b91c1c]">
                      {refundError}
                    </div>
                  )}
                  <form onSubmit={handleRequestRefund} className="flex flex-col gap-3">
                    <div>
                      <label htmlFor="refund-amount" className="brut-label">
                        Amount ($) — Optional (Partial Refund)
                      </label>
                      <input
                        id="refund-amount"
                        type="number"
                        min="0.01"
                        max={remaining.toFixed(2)}
                        step="0.01"
                        value={refundAmount}
                        onChange={(e) => setRefundAmount(e.target.value)}
                        placeholder={remaining.toFixed(2)}
                        className="brut-input font-mono"
                      />
                    </div>
                    <textarea
                      rows={3}
                      required
                      value={refundReason}
                      onChange={(e) => setRefundReason(e.target.value)}
                      placeholder="Why are you requesting a refund?"
                      className="brut-input resize-y"
                    />
                    <button type="submit" disabled={requestingRefund} className="brut-btn brut-btn-accent">
                      {requestingRefund ? "Submitting..." : "Submit Refund Request"}
                    </button>
                  </form>
                </section>
              ) : null;
            })()}

          {user?.role === "buyer" && order.status !== "Failed" && order.status !== "Cancelled" && (
            <section className="brut-card p-5">
              <h2 className="mb-2 text-lg font-black uppercase">Raise a Dispute</h2>
              <p className="mb-3 text-xs text-neutral-600">
                Report a missing, damaged, or incorrect item. Only one active dispute is allowed per order.
              </p>

              {disputeError && (
                <div className="mb-3 border-2 border-[#b91c1c] bg-[#fef2f2] px-3 py-2 font-mono text-xs font-bold text-[#b91c1c]">
                  {disputeError}
                </div>
              )}
              {disputeSuccess && (
                <div className="mb-3 border-2 border-black bg-[#ffe500] px-3 py-2 font-mono text-xs font-bold">
                  {disputeSuccess}{" "}
                  <Link href="/orders" className="underline">
                    View disputes
                  </Link>
                </div>
              )}

              <form onSubmit={handleRaiseDispute} className="flex flex-col gap-3">
                <textarea
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Describe what went wrong with this order..."
                  className="brut-input resize-y"
                />
                <button type="submit" disabled={submittingDispute} className="brut-btn brut-btn-secondary">
                  {submittingDispute ? "Submitting..." : "Submit Dispute"}
                </button>
              </form>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

export default function OrderDetailPage() {
  return (
    <RoleGuard allowedRoles={["buyer", "seller", "operations", "admin"]}>
      <OrderDetailContent />
    </RoleGuard>
  );
}
