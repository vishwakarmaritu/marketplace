"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { ApiError, apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency } from "@/lib/format";
import type { AvailableCoupon, CartPayload, CouponValidationResponse, Order, PaymentMethod, ShippingAddress } from "@/lib/types";
import { ConfirmModal } from "@/components/ConfirmModal";
import { RoleGuard } from "@/components/RoleGuard";

const PAYMENT_HINTS: Record<PaymentMethod, { label: string; placeholder: string; passValue: string; failValue: string }> = {
  card: {
    label: "Mock Card",
    placeholder: "1234-mock",
    passValue: "1234-mock",
    failValue: "0000-fail",
  },
  upi: {
    label: "Mock UPI",
    placeholder: "mock@upi",
    passValue: "mock@upi",
    failValue: "fail@upi",
  },
  wallet: {
    label: "Mock Wallet",
    placeholder: "mock-wallet",
    passValue: "mock-wallet",
    failValue: "fail-wallet",
  },
};

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `chk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function CartContent() {
  const router = useRouter();
  const { setCartCount } = useAuth();
  const { pushToast } = useToast();

  const [cart, setCart] = useState<CartPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyItemId, setBusyItemId] = useState<number | null>(null);
  const [clearing, setClearing] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const [couponInput, setCouponInput] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<CouponValidationResponse | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [validatingCoupon, setValidatingCoupon] = useState(false);

  const [shippingAddress, setShippingAddress] = useState("");
  const [savedAddresses, setSavedAddresses] = useState<ShippingAddress[]>([]);
  const [availableCoupons, setAvailableCoupons] = useState<AvailableCoupon[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("card");
  const [paymentDetail, setPaymentDetail] = useState("1234-mock");
  const [checkingOut, setCheckingOut] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [failedOrderId, setFailedOrderId] = useState<number | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  function resetIdempotencyKey() {
    idempotencyKeyRef.current = null;
  }

  function getOrCreateIdempotencyKey(): string {
    if (idempotencyKeyRef.current) return idempotencyKeyRef.current;
    const generated = generateIdempotencyKey();
    idempotencyKeyRef.current = generated;
    return generated;
  }

  const syncCartState = useCallback(
    (payload: CartPayload) => {
      setCart(payload);
      const qty = (payload.items || []).reduce((sum, item) => sum + item.quantity, 0);
      setCartCount(qty);
    },
    [setCartCount]
  );

  useEffect(() => {
    let cancelled = false;
    async function run() {
      try {
        const [payload, addrRes, couponRes] = await Promise.all([
          apiFetch<CartPayload>("/cart"),
          apiFetch<{ addresses: ShippingAddress[] }>("/addresses").catch(() => ({ addresses: [] as ShippingAddress[] })),
          apiFetch<{ coupons: AvailableCoupon[] }>("/coupons/available").catch(() => ({ coupons: [] as AvailableCoupon[] })),
        ]);
        if (!cancelled) {
          syncCartState(payload);
          const addrs = addrRes.addresses || [];
          setSavedAddresses(addrs);
          const def = addrs.find((a) => a.is_default) || addrs[0];
          if (def) setShippingAddress((curr) => curr || def.full_address);
          setAvailableCoupons(couponRes.coupons || []);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(getErrorMessage(err, "Failed to load cart"));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [syncCartState]);

  async function revalidateOrClearCoupon(activeCode: string | null) {
    if (!activeCode) return;
    try {
      const data = await apiFetch<CouponValidationResponse>("/coupons/validate", {
        method: "POST",
        body: { coupon_code: activeCode },
      });
      setAppliedCoupon(data);
      setCouponError(null);
    } catch (err) {
      setAppliedCoupon(null);
      const msg = getErrorMessage(err, "Coupon no longer applies to your updated cart");
      setCouponError(msg);
      pushToast(`Coupon ${activeCode} removed: ${msg}`, "info");
    }
  }

  async function handleUpdateQty(itemId: number, nextQty: number) {
    if (nextQty <= 0) return;
    resetIdempotencyKey();
    setBusyItemId(itemId);
    try {
      const payload = await apiFetch<CartPayload>(`/cart/items/${itemId}`, {
        method: "PATCH",
        body: { quantity: nextQty },
      });
      syncCartState(payload);
      if (appliedCoupon) {
        await revalidateOrClearCoupon(appliedCoupon.code);
      }
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to update quantity"), "error");
    } finally {
      setBusyItemId(null);
    }
  }

  async function handleRemoveItem(itemId: number) {
    resetIdempotencyKey();
    setBusyItemId(itemId);
    try {
      const payload = await apiFetch<CartPayload>(`/cart/items/${itemId}`, {
        method: "DELETE",
      });
      syncCartState(payload);
      pushToast("Item removed", "info");
      if ((payload.items || []).length === 0) {
        setAppliedCoupon(null);
        setCouponError(null);
      } else if (appliedCoupon) {
        await revalidateOrClearCoupon(appliedCoupon.code);
      }
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to remove item"), "error");
    } finally {
      setBusyItemId(null);
    }
  }

  async function handleClearCart() {
    setClearing(true);
    resetIdempotencyKey();
    try {
      const payload = await apiFetch<CartPayload>("/cart", { method: "DELETE" });
      syncCartState(payload);
      setAppliedCoupon(null);
      setCouponInput("");
      setCouponError(null);
      setConfirmClearOpen(false);
      pushToast("Cart cleared", "info");
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to clear cart"), "error");
    } finally {
      setClearing(false);
    }
  }

  async function applyCouponCode(rawCode: string) {
    const code = rawCode.trim();
    if (!code) return;
    setCouponInput(code.toUpperCase());
    setCouponError(null);
    setValidatingCoupon(true);
    resetIdempotencyKey();
    try {
      const data = await apiFetch<CouponValidationResponse>("/coupons/validate", {
        method: "POST",
        body: { coupon_code: code },
      });
      setAppliedCoupon(data);
      pushToast(`Coupon ${data.code} applied`, "success");
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(getErrorMessage(err, "Invalid coupon code"));
    } finally {
      setValidatingCoupon(false);
    }
  }

  async function handleApplyCoupon(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await applyCouponCode(couponInput);
  }

  function switchMethod(next: PaymentMethod) {
    resetIdempotencyKey();
    setPaymentMethod(next);
    setPaymentDetail(PAYMENT_HINTS[next].passValue);
    setCheckoutError(null);
    setFailedOrderId(null);
  }

  async function handleCheckout(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!shippingAddress.trim()) {
      setCheckoutError("Please enter a shipping address.");
      return;
    }
    setCheckoutError(null);
    setFailedOrderId(null);
    setCheckingOut(true);

    try {
      const bodyPayload: Record<string, string> = {
        payment_method: paymentMethod,
        shipping_address: shippingAddress.trim(),
      };
      if (paymentMethod === "card") {
        bodyPayload.payment_card = paymentDetail.trim();
      } else {
        bodyPayload.payment_detail = paymentDetail.trim();
      }
      if (appliedCoupon) {
        bodyPayload.coupon_code = appliedCoupon.code;
      }

      const idempotencyKey = getOrCreateIdempotencyKey();
      const data = await apiFetch<{ message: string; order: Order }>("/orders/checkout", {
        method: "POST",
        headers: {
          "Idempotency-Key": idempotencyKey,
        },
        body: bodyPayload,
      });

      resetIdempotencyKey();
      setCartCount(0);
      pushToast("Order placed and payment approved!", "success");
      router.push(`/orders/${data.order.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 402 && err.data && typeof err.data === "object") {
        // Payment declined is terminal for this attempt; generate a fresh key when the buyer retries.
        resetIdempotencyKey();
        const orderObj = (err.data as { order?: Order }).order;
        if (orderObj?.id) {
          setFailedOrderId(orderObj.id);
        }
      }
      setCheckoutError(getErrorMessage(err, "Checkout failed"));
    } finally {
      setCheckingOut(false);
    }
  }

  if (loading) {
    return (
      <div className="brut-card-shadow p-8 font-mono text-xs font-bold uppercase tracking-widest">
        Loading Cart...
      </div>
    );
  }

  if (error) {
    return (
      <div className="border-2 border-[#b91c1c] bg-[#fef2f2] p-6 font-mono text-xs font-bold text-[#b91c1c]">
        {error}
      </div>
    );
  }

  const items = cart?.items || [];
  const hasUnavailableItems = Boolean(
    cart?.has_unavailable_items ||
      items.some(
        (item) =>
          item.available === false ||
          (item.product && item.product.stock < item.quantity)
      )
  );
  const subtotal = cart?.total_price || 0;
  const discount = appliedCoupon && !hasUnavailableItems ? appliedCoupon.discount_amount : 0;
  const finalTotal = appliedCoupon && !hasUnavailableItems ? appliedCoupon.final_total : subtotal;
  const hint = PAYMENT_HINTS[paymentMethod];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-black pb-4">
        <div>
          <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider">
            Checkout
          </p>
          <h1 className="text-3xl font-black uppercase tracking-tight md:text-4xl">Your Cart</h1>
        </div>
        {items.length > 0 && (
          <button
            type="button"
            disabled={clearing}
            onClick={() => setConfirmClearOpen(true)}
            className="brut-btn brut-btn-danger py-2"
          >
            {clearing ? "Clearing..." : "Clear Cart"}
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="brut-card-shadow p-12 text-center">
          <p className="font-mono text-sm font-bold uppercase tracking-widest">Cart is empty</p>
          <p className="mt-2 text-sm text-neutral-600">Browse the catalog to add items from independent sellers.</p>
          <Link href="/" className="brut-btn brut-btn-accent mt-6">
            Browse Catalog →
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="flex flex-col gap-4 lg:col-span-7">
            <div className="brut-card">
              <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[10px] font-bold uppercase tracking-widest">
                {items.length} Line Item{items.length === 1 ? "" : "s"}
              </div>
              <ul className="divide-y-2 divide-black">
                {items.map((item) => {
                  const isBusy = busyItemId === item.id;
                  const isUnavailable = item.available === false;
                  const unitPrice = item.product?.price || 0;
                  const stock = item.product?.stock ?? 0;
                  return (
                    <li
                      key={item.id}
                      className={`flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center ${
                        isUnavailable ? "bg-[#fef2f2]" : ""
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex flex-wrap items-center gap-2 font-mono text-[11px] uppercase text-neutral-600">
                          {item.product?.sku && (
                            <>
                              <span>SKU: {item.product.sku}</span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          {isUnavailable ? (
                            <span className="border-2 border-[#b91c1c] bg-[#b91c1c] px-1.5 py-0.5 font-bold text-white">
                              Unavailable — Removed
                            </span>
                          ) : (
                            <>
                              <span>{item.product?.seller_name || "Independent Seller"}</span>
                              <span aria-hidden="true">·</span>
                              <span>{stock} in stock</span>
                            </>
                          )}
                        </div>
                        {isUnavailable ? (
                          <span className="text-lg font-black uppercase tracking-tight text-neutral-500 line-through">
                            {item.product?.title || `Product #${item.product_id}`}
                          </span>
                        ) : (
                          <Link
                            href={`/product/${item.product_id}`}
                            className="text-lg font-black uppercase tracking-tight hover:underline"
                          >
                            {item.product?.title || `Product #${item.product_id}`}
                          </Link>
                        )}
                        <p className="mt-1 font-mono text-xs text-neutral-700">
                          {isUnavailable
                            ? "This product was removed by the seller or admin. Remove it to continue checkout."
                            : `${formatCurrency(unitPrice)} each`}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <div className="flex border-2 border-black">
                          <button
                            type="button"
                            disabled={isBusy || isUnavailable || item.quantity <= 1}
                            onClick={() => handleUpdateQty(item.id, item.quantity - 1)}
                            className="cursor-pointer bg-white px-3 py-1.5 font-mono text-sm font-black hover:bg-[#ffe500] disabled:cursor-not-allowed disabled:opacity-40"
                            aria-label="Decrease quantity"
                          >
                            -
                          </button>
                          <span className="border-x-2 border-black bg-[#f5f5f0] px-3 py-1.5 font-mono text-sm font-bold">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            disabled={isBusy || isUnavailable || item.quantity >= stock}
                            onClick={() => handleUpdateQty(item.id, item.quantity + 1)}
                            className="cursor-pointer bg-white px-3 py-1.5 font-mono text-sm font-black hover:bg-[#ffe500] disabled:cursor-not-allowed disabled:opacity-40"
                            aria-label="Increase quantity"
                          >
                            +
                          </button>
                        </div>

                        <div className="w-24 text-right font-mono text-sm font-black">
                          {isUnavailable ? "—" : formatCurrency(unitPrice * item.quantity)}
                        </div>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRemoveItem(item.id)}
                          className="brut-btn brut-btn-danger py-1.5 text-[10px]"
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>

            <form onSubmit={handleApplyCoupon} className="brut-card p-5">
              <label htmlFor="coupon" className="brut-label">
                Discount Coupon (Seller-Scoped or Platform)
              </label>
              <div className="flex gap-2">
                <input
                  id="coupon"
                  type="text"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  placeholder="SAVE20"
                  className="brut-input font-mono uppercase"
                />
                <button
                  type="submit"
                  disabled={validatingCoupon || hasUnavailableItems}
                  className="brut-btn brut-btn-secondary shrink-0"
                >
                  {validatingCoupon ? "Checking..." : "Apply"}
                </button>
              </div>
              {couponError && (
                <p className="mt-2 font-mono text-xs font-bold text-[#b91c1c]">{couponError}</p>
              )}
              {appliedCoupon && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-2 border-black bg-[#ffe500] px-3 py-2 font-mono text-xs">
                  <span>
                    <strong>{appliedCoupon.code}</strong> (
                    {appliedCoupon.discount_type === "fixed"
                      ? `${formatCurrency(appliedCoupon.discount_value ?? appliedCoupon.discount_percent)} off `
                      : `${appliedCoupon.discount_percent}% off `}
                    {appliedCoupon.seller_id !== null
                      ? `${appliedCoupon.seller_name || "store"} items — eligible ${formatCurrency(appliedCoupon.eligible_subtotal)}`
                      : "entire cart"}
                    )
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      resetIdempotencyKey();
                      setAppliedCoupon(null);
                      setCouponInput("");
                    }}
                    className="cursor-pointer font-bold underline"
                  >
                    Remove
                  </button>
                </div>
              )}
              {availableCoupons.length > 0 && !appliedCoupon && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[11px] font-bold uppercase text-neutral-600">Tap to apply:</span>
                  {availableCoupons.slice(0, 6).map((cp) => (
                    <button
                      key={cp.code}
                      type="button"
                      disabled={validatingCoupon || hasUnavailableItems}
                      onClick={() => void applyCouponCode(cp.code)}
                      className="cursor-pointer border border-black bg-[#f5f5f0] px-2 py-0.5 font-mono text-[11px] font-bold uppercase hover:bg-[#ffe500] disabled:opacity-50"
                    >
                      {cp.code} ({cp.discount_type === "fixed" ? formatCurrency(cp.discount) : `${cp.discount}%`} off
                      {cp.min_order_amount > 0 ? `, min ${formatCurrency(cp.min_order_amount)}` : ""})
                    </button>
                  ))}
                </div>
              )}
            </form>
          </div>

          <form onSubmit={handleCheckout} className="flex flex-col gap-4 lg:col-span-5">
            <div className="brut-card-shadow bg-white p-6">
              <h2 className="mb-4 border-b-2 border-black pb-3 text-xl font-black uppercase">Order Summary</h2>

              <dl className="flex flex-col gap-2 border-b-2 border-black pb-4 font-mono text-sm">
                <div className="flex justify-between">
                  <dt className="text-neutral-700 uppercase">Subtotal</dt>
                  <dd className="font-bold">{formatCurrency(subtotal)}</dd>
                </div>
                {discount > 0 && appliedCoupon && (
                  <div className="flex justify-between">
                    <dt className="text-neutral-700 uppercase">Discount ({appliedCoupon.code})</dt>
                    <dd className="font-bold text-black">-{formatCurrency(discount)}</dd>
                  </div>
                )}
                <div className="flex justify-between">
                  <dt className="text-neutral-700 uppercase">Shipping</dt>
                  <dd className="font-bold">Free</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-neutral-700 uppercase">Taxes</dt>
                  <dd className="font-bold">Included</dd>
                </div>
              </dl>

              <div className="my-4 flex items-baseline justify-between font-mono">
                <span className="text-xs font-bold uppercase tracking-widest">Total Due</span>
                <span className="text-3xl font-black">{formatCurrency(finalTotal)}</span>
              </div>

              <div className="mb-4">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label htmlFor="shipping-address" className="brut-label mb-0">
                    Shipping Address
                  </label>
                  <Link href="/account" className="font-mono text-[10px] font-bold uppercase underline">
                    Manage Saved
                  </Link>
                </div>
                {savedAddresses.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {savedAddresses.map((addr) => {
                      const selected = shippingAddress.trim() === addr.full_address.trim();
                      return (
                        <button
                          key={addr.id}
                          type="button"
                          onClick={() => {
                            resetIdempotencyKey();
                            setShippingAddress(addr.full_address);
                          }}
                          className={`cursor-pointer border-2 border-black px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${
                            selected ? "bg-[#ffe500] text-black" : "bg-[#f5f5f0] hover:bg-[#ffe500]"
                          }`}
                        >
                          {addr.label}{addr.is_default ? " (Default)" : ""}
                        </button>
                      );
                    })}
                  </div>
                )}
                <textarea
                  id="shipping-address"
                  rows={2}
                  required
                  maxLength={500}
                  value={shippingAddress}
                  onChange={(e) => {
                    resetIdempotencyKey();
                    setShippingAddress(e.target.value);
                  }}
                  placeholder="221B Market Street, Apt 4, City, ZIP"
                  className="brut-input resize-y"
                />
              </div>

              <div className="mb-4 border-2 border-black bg-[#fffef0] p-3">
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-black">
                  Sandbox / Demo Checkout
                </p>
                <p className="mt-0.5 text-xs text-neutral-700">
                  No real charge is made. Use <strong>{hint.passValue}</strong> to approve or{" "}
                  <strong className="text-[#b91c1c]">{hint.failValue}</strong> to simulate a decline.
                </p>
              </div>

              <div className="mb-4">
                <span className="brut-label">Payment Method</span>
                <div className="grid grid-cols-3 gap-2">
                  {(["card", "upi", "wallet"] as PaymentMethod[]).map((method) => (
                    <button
                      key={method}
                      type="button"
                      onClick={() => switchMethod(method)}
                      className={`cursor-pointer border-2 border-black py-2 font-mono text-xs font-bold uppercase ${
                        paymentMethod === method ? "bg-[#ffe500] text-black" : "bg-white hover:bg-[#f5f5f0]"
                      }`}
                    >
                      {method}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mb-4">
                <label htmlFor="payment-detail" className="brut-label">
                  {hint.label.replace(/^Mock\s+/i, "")} Reference
                </label>
                <input
                  id="payment-detail"
                  type="text"
                  required
                  value={paymentDetail}
                  onChange={(e) => {
                    resetIdempotencyKey();
                    setPaymentDetail(e.target.value);
                  }}
                  placeholder={hint.placeholder}
                  className="brut-input font-mono"
                />
              </div>

              {hasUnavailableItems && (
                <div className="mb-4 border-2 border-[#b91c1c] bg-[#fef2f2] px-4 py-3 font-mono text-xs font-bold text-[#b91c1c]">
                  Remove unavailable item(s) from your cart before applying a coupon or placing your order.
                </div>
              )}

              {checkoutError && (
                <div className="mb-4 border-2 border-[#b91c1c] bg-[#fef2f2] px-4 py-3 font-mono text-xs font-bold text-[#b91c1c]">
                  <p>{checkoutError}</p>
                  {failedOrderId !== null && (
                    <Link href={`/orders/${failedOrderId}`} className="mt-2 inline-block underline">
                      View failed order record #{failedOrderId} →
                    </Link>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={checkingOut || hasUnavailableItems}
                className="brut-btn brut-btn-accent w-full py-3"
              >
                {checkingOut ? "Processing Payment..." : `Pay ${formatCurrency(finalTotal)} & Place Order →`}
              </button>
            </div>
          </form>
        </div>
      )}
      <ConfirmModal
        open={confirmClearOpen}
        title="Clear Your Cart?"
        description="This removes all items currently in your cart. Any applied coupon will also be cleared."
        confirmLabel="Clear Cart"
        danger
        busy={clearing}
        onConfirm={handleClearCart}
        onCancel={() => setConfirmClearOpen(false)}
      />
    </div>
  );
}

export default function CartPage() {
  const { user, isLoading } = useAuth();
  if (!isLoading && !user) {
    return (
      <div className="mx-auto max-w-xl py-8">
        <div className="brut-card-shadow bg-white p-8 text-center">
          <h1 className="text-2xl font-black uppercase tracking-tight">Sign In to View Your Cart</h1>
          <p className="mt-2 text-sm text-neutral-700">
            Save items from independent sellers, apply discount codes, and track your orders in one place.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link href="/login?next=%2Fcart" className="brut-btn brut-btn-primary">
              Sign In
            </Link>
            <Link href="/signup?next=%2Fcart" className="brut-btn brut-btn-accent">
              Create Account
            </Link>
          </div>
        </div>
      </div>
    );
  }
  return (
    <RoleGuard allowedRoles={["buyer"]}>
      <CartContent />
    </RoleGuard>
  );
}
