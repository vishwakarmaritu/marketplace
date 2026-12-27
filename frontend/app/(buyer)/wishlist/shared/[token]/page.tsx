"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency } from "@/lib/format";
import type { WishlistItem } from "@/lib/types";
import { StarDisplay, StockBadge } from "@/components/StatusBadge";

interface SharedWishlistPayload {
  owner_name: string;
  items: WishlistItem[];
  count: number;
}

export default function SharedWishlistPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token;

  const [data, setData] = useState<SharedWishlistPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
        <p className="mt-2 text-sm text-neutral-600">{error || "This link may have been disabled."}</p>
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
          <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest">
            Shared Wishlist
          </p>
          <h1 className="text-3xl font-black uppercase tracking-tight md:text-4xl">
            {data.owner_name}&apos;s Picks ({data.count})
          </h1>
        </div>
        <Link href="/" className="brut-btn brut-btn-secondary">
          ← Browse Catalog
        </Link>
      </div>

      {data.items.length === 0 ? (
        <div className="brut-card p-12 text-center font-mono text-xs uppercase text-neutral-500">
          This wishlist currently has no available items.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {data.items.map((item) => {
            const p = item.product;
            return (
              <article key={item.id} className="brut-card flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between border-b-2 border-black bg-[#f5f5f0] px-4 py-2 font-mono text-[10px] font-bold uppercase">
                    <span>{p.category || "General"}</span>
                    <span className="truncate">{p.seller_name || `Seller #${p.seller_id}`}</span>
                  </div>
                  <div className="p-4">
                    <Link href={`/product/${item.product_id}`} className="group block">
                      <h2 className="line-clamp-2 text-base font-black uppercase tracking-tight group-hover:underline">
                        {p.title}
                      </h2>
                    </Link>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <StarDisplay rating={p.average_rating || 0} count={p.review_count || 0} />
                      <StockBadge stock={p.stock} threshold={p.low_stock_threshold ?? 5} />
                    </div>
                  </div>
                </div>
                <div className="border-t-2 border-black p-4">
                  <div className="mb-3 flex items-baseline justify-between">
                    <span className="font-mono text-[10px] font-bold uppercase text-neutral-500">Price</span>
                    <span className="font-mono text-lg font-black">{formatCurrency(p.price)}</span>
                  </div>
                  <Link href={`/product/${item.product_id}`} className="brut-btn brut-btn-primary w-full py-2 text-[10px]">
                    View Item →
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
