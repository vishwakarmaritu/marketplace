"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency } from "@/lib/format";
import type { RecommendationsResponse, RecommendedProduct, WishlistItem, WishlistPayload } from "@/lib/types";
import { ConfirmModal } from "@/components/ConfirmModal";
import { ProductCardImage } from "@/components/ProductCardImage";
import { RecommendationStrip } from "@/components/RecommendationStrip";
import { RoleGuard } from "@/components/RoleGuard";
import { StarDisplay, StockBadge } from "@/components/StatusBadge";

function WishlistContent() {
  const { syncWishlistFromPayload, refreshCartCount } = useAuth();
  const { pushToast } = useToast();

  const [items, setItems] = useState<WishlistItem[]>([]);
  const [shareToken, setShareToken] = useState("");
  const [sharing, setSharing] = useState(false);
  const [recs, setRecs] = useState<RecommendedProduct[]>([]);
  const [recStrategy, setRecStrategy] = useState("popular_and_top_rated");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [wl, recRes] = await Promise.all([
          apiFetch<WishlistPayload>("/wishlist"),
          apiFetch<RecommendationsResponse>("/recommendations?limit=4").catch(() => ({
            items: [] as RecommendedProduct[],
            strategy: "popular_and_top_rated",
          })),
        ]);
        if (!cancelled) {
          setItems(wl.items || []);
          setShareToken(wl.share_token || "");
          syncWishlistFromPayload(wl);
          setRecs(recRes.items || []);
          setRecStrategy(recRes.strategy || "popular_and_top_rated");
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(getErrorMessage(err, "Failed to load wishlist"));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshTick, syncWishlistFromPayload]);

  async function handleRemove(productId: number) {
    setBusyId(productId);
    try {
      const updated = await apiFetch<WishlistPayload>(`/wishlist/${productId}`, { method: "DELETE" });
      setItems(updated.items || []);
      syncWishlistFromPayload(updated);
      pushToast("Removed from wishlist", "info");
      setRefreshTick((t) => t + 1);
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to remove item"), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function handleMoveToCart(item: WishlistItem) {
    setBusyId(item.product_id);
    try {
      const updated = await apiFetch<WishlistPayload>(`/wishlist/${item.product_id}/move-to-cart`, {
        method: "POST",
      });
      setItems(updated.items || []);
      syncWishlistFromPayload(updated);
      await refreshCartCount();
      pushToast(`Moved "${item.product.title}" to cart`, "success");
      setRefreshTick((t) => t + 1);
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not move item to cart"), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function copyFullShareLink(token: string) {
    const url = `${window.location.origin}/wishlist/shared/${token}`;
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(url);
      pushToast("Share link copied to clipboard", "success");
    } catch {
      pushToast(`Copy this link: ${url}`, "info");
    }
  }

  async function handleShareWishlist() {
    setSharing(true);
    try {
      const res = await apiFetch<{ share_token: string; share_path: string }>("/wishlist/share", { method: "POST" });
      setShareToken(res.share_token);
      await copyFullShareLink(res.share_token);
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to create share link"), "error");
    } finally {
      setSharing(false);
    }
  }

  async function handleRevokeShare() {
    setSharing(true);
    try {
      await apiFetch("/wishlist/share", { method: "DELETE" });
      setShareToken("");
      setConfirmRevoke(false);
      pushToast("Share link disabled", "info");
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to disable share link"), "error");
    } finally {
      setSharing(false);
    }
  }

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-black pb-4">
        <div>
          <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest">
            Saved Items
          </p>
          <h1 className="text-3xl font-black uppercase tracking-tight md:text-4xl">My Wishlist</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={sharing} onClick={handleShareWishlist} className="brut-btn brut-btn-accent">
            {shareToken ? "Copy Share Link" : "Share Wishlist"}
          </button>
          {shareToken && (
            <button type="button" disabled={sharing} onClick={() => setConfirmRevoke(true)} className="brut-btn brut-btn-danger">
              Disable Link
            </button>
          )}
          <Link href="/" className="brut-btn brut-btn-secondary">
            ← Browse Catalog
          </Link>
        </div>
      </div>

      {shareToken && (
        <div className="brut-card flex flex-wrap items-center justify-between gap-3 bg-[#fffef0] px-4 py-3 font-mono text-xs">
          <span className="min-w-0 break-all">
            Public read-only link:{" "}
            <Link href={`/wishlist/shared/${shareToken}`} className="font-bold underline">
              {typeof window !== "undefined" ? `${window.location.origin}/wishlist/shared/${shareToken}` : `/wishlist/shared/${shareToken}`}
            </Link>
          </span>
          <button
            type="button"
            onClick={() => void copyFullShareLink(shareToken)}
            className="brut-btn brut-btn-secondary shrink-0 py-1 text-[11px]"
          >
            Copy URL
          </button>
        </div>
      )}

      {error && (
        <div className="border-2 border-[#b91c1c] bg-[#fef2f2] p-4 font-mono text-xs font-bold text-[#b91c1c]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="brut-card-shadow p-8 font-mono text-xs font-bold uppercase tracking-widest">
          Loading Wishlist...
        </div>
      ) : items.length === 0 ? (
        <div className="brut-card p-12 text-center">
          <p className="font-mono text-sm font-bold uppercase tracking-widest">Your wishlist is empty</p>
          <p className="mt-2 text-sm text-neutral-600">
            Save products from the catalog or product pages to keep track of favorites and get tailored picks.
          </p>
          <Link href="/" className="brut-btn brut-btn-accent mt-5">
            Explore Marketplace →
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {items.map((item) => {
            const p = item.product;
            const disabledCart = !item.available || p.stock <= 0 || busyId === item.product_id;
            return (
              <article key={item.id} className="brut-card flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2 border-b-2 border-black bg-[#f5f5f0] px-4 py-2 font-mono text-[11px] font-bold uppercase">
                    <span className="truncate">{p.sku ? p.sku : p.category || "Saved"}</span>
                    <span className="truncate">{p.seller_name || "Independent Seller"}</span>
                  </div>
                  <Link href={`/product/${item.product_id}`} className="block border-b-2 border-black">
                    <ProductCardImage
                      src={p.image_url}
                      alt={p.title || "Wishlist item"}
                      category={p.category}
                      aspectClassName="aspect-[4/3]"
                    />
                  </Link>
                  <div className="p-4">
                    {item.available ? (
                      <Link href={`/product/${item.product_id}`} className="group block">
                        <h2 className="line-clamp-2 text-lg font-black uppercase leading-snug tracking-tight group-hover:underline">
                          {p.title}
                        </h2>
                      </Link>
                    ) : (
                      <h2 className="text-lg font-black uppercase leading-snug text-neutral-600 line-through">
                        {p.title || "Removed product"}
                      </h2>
                    )}
                    {!item.available && (
                      <p className="mt-2 text-xs text-neutral-700">
                        This product is no longer available in the catalog.
                      </p>
                    )}
                    {item.available && p.description && (
                      <p className="mt-2 line-clamp-2 text-xs text-neutral-700">{p.description}</p>
                    )}
                    {item.available && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <StarDisplay rating={p.average_rating || 0} count={p.review_count || 0} />
                        <StockBadge stock={p.stock} threshold={p.low_stock_threshold ?? 5} />
                      </div>
                    )}
                  </div>
                </div>

                <div className="border-t-2 border-black p-4">
                  <div className="mb-3 flex items-baseline justify-between">
                    <span className="font-mono text-[10px] font-bold uppercase text-neutral-500">Price</span>
                    <span className="font-mono text-xl font-black">{formatCurrency(p.price || 0)}</span>
                  </div>
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      disabled={disabledCart}
                      onClick={() => handleMoveToCart(item)}
                      className="brut-btn brut-btn-accent w-full py-2"
                    >
                      {!item.available
                        ? "Unavailable"
                        : p.stock <= 0
                          ? "Out of Stock"
                          : busyId === item.product_id
                            ? "Moving..."
                            : "Move to Cart →"}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === item.product_id}
                      onClick={() => handleRemove(item.product_id)}
                      className="brut-btn brut-btn-danger w-full py-1.5 text-[10px]"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {recs.length > 0 && (
        <RecommendationStrip
          title={recStrategy === "personalized" ? "Recommended For You" : "Popular & Top Rated"}
          subtitle={recStrategy === "personalized" ? "Based on your wishlist & orders" : "Trending Picks"}
          items={recs}
        />
      )}

      <ConfirmModal
        open={confirmRevoke}
        title="Disable Share Link?"
        description="Anyone with your current public wishlist link will no longer be able to view it. You can generate a new link later."
        confirmLabel="Disable Link"
        danger
        busy={sharing}
        onConfirm={handleRevokeShare}
        onCancel={() => setConfirmRevoke(false)}
      />
    </div>
  );
}

export default function WishlistPage() {
  return (
    <RoleGuard allowedRoles={["buyer"]}>
      <WishlistContent />
    </RoleGuard>
  );
}
