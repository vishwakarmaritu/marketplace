"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency } from "@/lib/format";
import type { WishlistItem } from "@/lib/types";
import { ProductCardImage } from "@/components/ProductCardImage";
import { StarDisplay, StockBadge } from "@/components/StatusBadge";

interface SharedWishlistPayload {
  owner_name: string;
  items: WishlistItem[];
  count: number;
}

export default function SharedWishlistPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token;
  const router = useRouter();
  const { user, wishlistIds, toggleWishlist, refreshCartCount } = useAuth();
  const { pushToast } = useToast();

  const [data, setData] = useState<SharedWishlistPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    async function load() {
      try {
        const res = await apiFetch<SharedWishlistPayload>(`/wishlist/shared/${encodeURIComponent(token)}`);
        if (!cancelled) {
          setData(res);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err, "Shared wishlist not found"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleCopyLink() {
    const url = window.location.href;
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(url);
      pushToast("Wishlist link copied", "success");
    } catch {
      pushToast(`Copy this link: ${url}`, "info");
    }
  }

  async function handleAddToCart(item: WishlistItem) {
    if (!user) {
      pushToast("Please sign in as a buyer to add items to cart", "info");
      router.push(`/login?next=${encodeURIComponent(`/wishlist/shared/${token}`)}`);
      return;
    }
    if (user.role !== "buyer") {
      pushToast("Only buyer accounts can add items to cart", "error");
      return;
    }
    setBusyId(item.product_id);
    try {
      await apiFetch("/cart", {
        method: "POST",
        body: { product_id: item.product_id, quantity: 1 },
      });
      await refreshCartCount();
      pushToast(`Added "${item.product.title}" to cart`, "success");
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not add item to cart"), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function handleSave(item: WishlistItem) {
    if (!user) {
      pushToast("Sign in as a buyer to save items", "info");
      router.push(`/login?next=${encodeURIComponent(`/wishlist/shared/${token}`)}`);
      return;
    }
    if (user.role !== "buyer") {
      pushToast("Only buyer accounts have a wishlist", "error");
      return;
    }
    setBusyId(item.product_id);
    try {
      const saved = await toggleWishlist(item.product_id);
      pushToast(saved ? `Saved "${item.product.title}" to your wishlist` : "Removed from your wishlist", "info");
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not update wishlist"), "error");
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <div className="brut-card-shadow p-8 font-mono text-xs font-bold uppercase tracking-widest">
        Loading Shared Wishlist...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="brut-card-shadow max-w-xl p-8">
        <h1 className="text-2xl font-black uppercase">Wishlist Unavailable</h1>
        <p className="mt-2 text-sm text-neutral-700">{error || "This link may have been disabled."}</p>
        <Link href="/" className="brut-btn brut-btn-primary mt-6">
          ← Browse Catalog
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-black pb-4">
        <div>
          <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider">
            Shared Wishlist
          </p>
          <h1 className="text-3xl font-black uppercase tracking-tight md:text-4xl">
            {data.owner_name}&apos;s Picks ({data.count})
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={handleCopyLink} className="brut-btn brut-btn-accent">
            Copy Link
          </button>
          <Link href="/" className="brut-btn brut-btn-secondary">
            ← Browse Catalog
          </Link>
        </div>
      </div>

      {data.items.length === 0 ? (
        <div className="brut-card p-12 text-center text-sm text-neutral-600">
          This wishlist currently has no available items.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {data.items.map((item) => {
            const p = item.product;
            const isSaved = wishlistIds.includes(item.product_id);
            return (
              <article key={item.id} className="brut-card flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2 border-b-2 border-black bg-[#f5f5f0] px-4 py-2 font-mono text-[11px] font-bold uppercase">
                    <span className="truncate">{p.category || "General"}</span>
                    <button
                      type="button"
                      disabled={busyId === item.product_id}
                      onClick={() => void handleSave(item)}
                      className={`shrink-0 cursor-pointer border border-black px-1.5 py-0.5 ${
                        isSaved ? "bg-[#ffe500] text-black" : "bg-white hover:bg-[#ffe500]"
                      }`}
                    >
                      {isSaved ? "Saved" : "Save"}
                    </button>
                  </div>
                  <Link href={`/product/${item.product_id}`} className="block border-b-2 border-black">
                    <ProductCardImage
                      src={p.image_url}
                      alt={p.title}
                      category={p.category}
                      aspectClassName="aspect-[4/3]"
                    />
                  </Link>
                  <div className="p-4">
                    <Link href={`/product/${item.product_id}`} className="group block">
                      <h2 className="line-clamp-2 text-base font-black uppercase tracking-tight group-hover:underline">
                        {p.title}
                      </h2>
                    </Link>
                    <p className="mt-1 font-mono text-[11px] uppercase text-neutral-600">
                      {p.seller_name || "Independent Seller"}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <StarDisplay rating={p.average_rating || 0} count={p.review_count || 0} />
                      <StockBadge stock={p.stock} threshold={p.low_stock_threshold ?? 5} />
                    </div>
                  </div>
                </div>
                <div className="border-t-2 border-black p-4">
                  <div className="mb-3 flex items-baseline justify-between">
                    <span className="font-mono text-[11px] font-bold uppercase text-neutral-600">Price</span>
                    <span className="font-mono text-lg font-black">{formatCurrency(p.price)}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Link href={`/product/${item.product_id}`} className="brut-btn brut-btn-secondary py-1.5 text-[11px]">
                      View
                    </Link>
                    <button
                      type="button"
                      disabled={p.stock <= 0 || busyId === item.product_id}
                      onClick={() => void handleAddToCart(item)}
                      className="brut-btn brut-btn-primary py-1.5 text-[11px]"
                    >
                      {p.stock <= 0 ? "Sold Out" : "+ Cart"}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
