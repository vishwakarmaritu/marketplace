"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency } from "@/lib/format";
import type { RecommendedProduct } from "@/lib/types";
import { ProductCardImage } from "@/components/ProductCardImage";
import { StarDisplay, StockBadge } from "@/components/StatusBadge";

interface RecommendationStripProps {
  title: string;
  subtitle?: string;
  items: RecommendedProduct[];
}

export function RecommendationStrip({ title, subtitle, items }: RecommendationStripProps) {
  const { user, wishlistIds, toggleWishlist, refreshCartCount } = useAuth();
  const { pushToast } = useToast();
  const router = useRouter();
  const [busyCartId, setBusyCartId] = useState<number | null>(null);
  const [busyWishId, setBusyWishId] = useState<number | null>(null);

  if (!items || items.length === 0) {
    return null;
  }

  async function handleAddToCart(product: RecommendedProduct) {
    if (!user) {
      pushToast("Please sign in as a buyer to add items to cart", "info");
      router.push(`/login?next=${encodeURIComponent(`/product/${product.id}`)}`);
      return;
    }
    if (user.role !== "buyer") {
      pushToast("Only buyer accounts can add items to cart", "error");
      return;
    }
    setBusyCartId(product.id);
    try {
      await apiFetch("/cart", {
        method: "POST",
        body: { product_id: product.id, quantity: 1 },
      });
      await refreshCartCount();
      pushToast(`Added "${product.title}" to cart`, "success");
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not add item to cart"), "error");
    } finally {
      setBusyCartId(null);
    }
  }

  async function handleToggleWishlist(product: RecommendedProduct) {
    if (!user) {
      pushToast("Sign in as a buyer to save items to your wishlist", "info");
      router.push(`/login?next=${encodeURIComponent(`/product/${product.id}`)}`);
      return;
    }
    if (user.role !== "buyer") {
      pushToast("Only buyer accounts have a wishlist", "error");
      return;
    }
    setBusyWishId(product.id);
    try {
      const saved = await toggleWishlist(product.id);
      pushToast(saved ? `Saved "${product.title}" to wishlist` : `Removed "${product.title}" from wishlist`, "info");
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not update wishlist"), "error");
    } finally {
      setBusyWishId(null);
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b-2 border-black pb-3">
        <div>
          {subtitle && (
            <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest">
              {subtitle}
            </p>
          )}
          <h2 className="text-2xl font-black uppercase tracking-tight">{title}</h2>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((item) => {
          const isSaved = wishlistIds.includes(item.id);
          return (
            <article
              key={item.id}
              className="brut-card flex flex-col justify-between transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[4px_4px_0_0_#000]"
            >
              <div>
                <div className="flex items-center justify-between gap-2 border-b-2 border-black bg-[#fafaf7] px-3 py-1.5 font-mono text-[11px] font-bold uppercase">
                  <span className="truncate">{item.reason}</span>
                  <button
                    type="button"
                    disabled={busyWishId === item.id}
                    onClick={() => handleToggleWishlist(item)}
                    className={`shrink-0 cursor-pointer border border-black px-1.5 py-0.5 ${
                      isSaved ? "bg-[#ffe500] text-black" : "bg-white hover:bg-[#ffe500]"
                    }`}
                    aria-label={isSaved ? "Remove from wishlist" : "Save to wishlist"}
                  >
                    {isSaved ? "Saved" : "Save"}
                  </button>
                </div>

                <Link href={`/product/${item.id}`} className="block border-b-2 border-black">
                  <ProductCardImage
                    src={item.image_url}
                    alt={item.title}
                    category={item.category}
                    aspectClassName="aspect-[4/3]"
                  />
                </Link>

                <div className="p-4">
                  <Link href={`/product/${item.id}`} className="group block">
                    <h3 className="line-clamp-2 text-base font-black uppercase leading-snug tracking-tight group-hover:underline">
                      {item.title}
                    </h3>
                  </Link>
                  <p className="mt-1 font-mono text-[11px] uppercase text-neutral-600">
                    {item.seller_name || "Independent Seller"}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <StarDisplay rating={item.average_rating || 0} count={item.review_count || 0} />
                    <StockBadge stock={item.stock} threshold={item.low_stock_threshold ?? 5} />
                  </div>
                </div>
              </div>

              <div className="border-t-2 border-black p-4">
                <div className="mb-2 flex items-baseline justify-between">
                  <span className="font-mono text-[10px] font-bold uppercase text-neutral-500">Price</span>
                  <span className="font-mono text-lg font-black">{formatCurrency(item.price)}</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Link href={`/product/${item.id}`} className="brut-btn brut-btn-secondary py-1.5 text-[10px]">
                    View
                  </Link>
                  <button
                    type="button"
                    disabled={item.stock <= 0 || busyCartId === item.id}
                    onClick={() => handleAddToCart(item)}
                    className="brut-btn brut-btn-primary py-1.5 text-[10px]"
                  >
                    {busyCartId === item.id ? "..." : item.stock <= 0 ? "Sold Out" : "+ Cart"}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
