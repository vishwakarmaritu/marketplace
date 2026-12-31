"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency } from "@/lib/format";
import type { AvailableCoupon, PaginatedResponse, Product, RecommendationsResponse, RecommendedProduct } from "@/lib/types";
import { Pagination } from "@/components/Pagination";
import { ProductCardImage } from "@/components/ProductCardImage";
import { RecommendationStrip } from "@/components/RecommendationStrip";
import { StarDisplay, StockBadge } from "@/components/StatusBadge";

const PAGE_LIMIT = 12;

function CatalogContent() {
  const { user, wishlistIds, toggleWishlist, refreshCartCount } = useAuth();
  const { pushToast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialSearch = searchParams.get("search") || "";
  const [prevUrlSearch, setPrevUrlSearch] = useState(initialSearch);
  const [searchInput, setSearchInput] = useState(initialSearch);
  const [appliedSearch, setAppliedSearch] = useState(initialSearch);
  const [category, setCategory] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [offers, setOffers] = useState<AvailableCoupon[]>([]);
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [debouncedMinPrice, setDebouncedMinPrice] = useState("");
  const [debouncedMaxPrice, setDebouncedMaxPrice] = useState("");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);

  const [products, setProducts] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [loadedKey, setLoadedKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<number | null>(null);
  const [savingWishId, setSavingWishId] = useState<number | null>(null);
  const [recs, setRecs] = useState<RecommendedProduct[]>([]);
  const [recStrategy, setRecStrategy] = useState("popular_and_top_rated");

  const urlSearch = searchParams.get("search") || "";
  if (urlSearch !== prevUrlSearch) {
    setPrevUrlSearch(urlSearch);
    setSearchInput(urlSearch);
    setAppliedSearch(urlSearch);
    setPage(1);
  }

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedMinPrice(minPrice.trim());
      setDebouncedMaxPrice(maxPrice.trim());
    }, 300);
    return () => window.clearTimeout(t);
  }, [minPrice, maxPrice]);

  const queryParams = new URLSearchParams();
  if (appliedSearch.trim()) queryParams.set("search", appliedSearch.trim());
  if (category) queryParams.set("category", category);
  if (debouncedMinPrice) queryParams.set("min_price", debouncedMinPrice);
  if (debouncedMaxPrice) queryParams.set("max_price", debouncedMaxPrice);
  if (inStockOnly) queryParams.set("in_stock", "true");
  if (sort) queryParams.set("sort", sort);
  queryParams.set("page", String(page));
  queryParams.set("limit", String(PAGE_LIMIT));
  const queryString = queryParams.toString();
  const loading = loadedKey !== queryString;

  useEffect(() => {
    let cancelled = false;
    async function loadProducts() {
      try {
        const data = await apiFetch<PaginatedResponse<Product>>(`/products?${queryString}`);
        if (!cancelled) {
          setProducts(data.items || []);
          setTotal(data.total || 0);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(getErrorMessage(err, "Failed to load catalog"));
        }
      } finally {
        if (!cancelled) setLoadedKey(queryString);
      }
    }
    void loadProducts();
    return () => {
      cancelled = true;
    };
  }, [queryString]);

  useEffect(() => {
    let cancelled = false;
    async function loadMeta() {
      const [catRes, offerRes] = await Promise.all([
        apiFetch<{ categories: string[] }>("/products/categories").catch(() => ({ categories: [] })),
        apiFetch<{ coupons: AvailableCoupon[] }>("/coupons/available").catch(() => ({ coupons: [] })),
      ]);
      if (!cancelled) {
        setCategories(catRes.categories || []);
        setOffers(offerRes.coupons || []);
      }
    }
    void loadMeta();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadRecs() {
      try {
        const res = await apiFetch<RecommendationsResponse>("/recommendations?limit=4");
        if (!cancelled) {
          setRecs(res.items || []);
          setRecStrategy(res.strategy || "popular_and_top_rated");
        }
      } catch {
        // Non-critical section; keep storefront usable if recommendations fail.
      }
    }
    void loadRecs();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  function handleFilterSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = searchInput.trim();
    setAppliedSearch(trimmed);
    setDebouncedMinPrice(minPrice.trim());
    setDebouncedMaxPrice(maxPrice.trim());
    setPage(1);
    if (trimmed) {
      router.replace(`/?search=${encodeURIComponent(trimmed)}`);
    } else if (urlSearch) {
      router.replace("/");
    }
  }

  function handleResetFilters() {
    setSearchInput("");
    setAppliedSearch("");
    setCategory("");
    setMinPrice("");
    setMaxPrice("");
    setDebouncedMinPrice("");
    setDebouncedMaxPrice("");
    setInStockOnly(false);
    setSort("newest");
    setPage(1);
    router.push("/");
  }

  async function handleQuickAdd(product: Product) {
    if (!user) {
      pushToast("Please sign in as a buyer to add items to cart", "info");
      router.push("/login?next=/");
      return;
    }
    if (user.role !== "buyer") {
      pushToast("Only buyer accounts can add items to cart", "error");
      return;
    }
    setAddingId(product.id);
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
      setAddingId(null);
    }
  }

  async function handleToggleWishlist(product: Product) {
    if (!user) {
      pushToast("Please sign in as a buyer to save items", "info");
      router.push("/login?next=/");
      return;
    }
    if (user.role !== "buyer") {
      pushToast("Only buyer accounts have a wishlist", "error");
      return;
    }
    setSavingWishId(product.id);
    try {
      const saved = await toggleWishlist(product.id);
      pushToast(saved ? `Saved "${product.title}" to wishlist` : `Removed "${product.title}" from wishlist`, "info");
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not update wishlist"), "error");
    } finally {
      setSavingWishId(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="brut-card-shadow flex flex-col justify-between gap-4 bg-white p-6 md:flex-row md:items-end md:p-8">
        <div>
          <p className="mb-2 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider">
            Independent Marketplace
          </p>
          <h1 className="text-4xl font-black uppercase leading-none tracking-tight md:text-5xl">
            Marketplace Catalog
          </h1>
          <p className="mt-2 max-w-xl text-sm text-neutral-700">
            Shop directly from independent sellers with transparent pricing, verified buyer reviews, and live order
            tracking.
          </p>
        </div>
        <div className="font-mono text-xs uppercase">
          <div className="border-2 border-black bg-[#f5f5f0] px-4 py-2 font-bold">
            {total} Product{total === 1 ? "" : "s"}
          </div>
        </div>
      </section>

      <form onSubmit={handleFilterSubmit} className="brut-card grid grid-cols-1 gap-3 p-4 md:grid-cols-12 md:items-end">
        <div className="md:col-span-3">
          <label htmlFor="filter-search" className="brut-label">
            Keyword / SKU
          </label>
          <input
            id="filter-search"
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Title, description, SKU..."
            className="brut-input"
          />
        </div>

        <div className="md:col-span-2">
          <label htmlFor="filter-cat" className="brut-label">
            Category
          </label>
          <select
            id="filter-cat"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(1);
            }}
            className="brut-input font-mono text-xs uppercase"
          >
            <option value="">All</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-1">
          <label htmlFor="filter-min" className="brut-label">
            Min ($)
          </label>
          <input
            id="filter-min"
            type="number"
            min="0"
            step="0.01"
            value={minPrice}
            onChange={(e) => {
              setMinPrice(e.target.value);
              setPage(1);
            }}
            placeholder="0"
            className="brut-input font-mono"
          />
        </div>

        <div className="md:col-span-1">
          <label htmlFor="filter-max" className="brut-label">
            Max ($)
          </label>
          <input
            id="filter-max"
            type="number"
            min="0"
            step="0.01"
            value={maxPrice}
            onChange={(e) => {
              setMaxPrice(e.target.value);
              setPage(1);
            }}
            placeholder="Any"
            className="brut-input font-mono"
          />
        </div>

        <div className="md:col-span-3">
          <label htmlFor="filter-sort" className="brut-label">
            Sort
          </label>
          <select
            id="filter-sort"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
            className="brut-input font-mono text-xs uppercase"
          >
            <option value="newest">Newest</option>
            <option value="popular">Popular / Best Selling</option>
            <option value="rating_desc">Highest Rated</option>
            <option value="price_asc">Price: Low → High</option>
            <option value="price_desc">Price: High → Low</option>
          </select>
        </div>

        <div className="flex gap-2 md:col-span-2">
          <button type="submit" className="brut-btn brut-btn-primary flex-1">
            Apply
          </button>
          <button type="button" onClick={handleResetFilters} className="brut-btn brut-btn-secondary">
            Clear
          </button>
        </div>

        <div className="md:col-span-12">
          <label className="inline-flex cursor-pointer items-center gap-2 font-mono text-xs font-bold uppercase">
            <input
              type="checkbox"
              checked={inStockOnly}
              onChange={(e) => {
                setInStockOnly(e.target.checked);
                setPage(1);
              }}
              className="h-4 w-4 accent-black"
            />
            In-stock items only
          </label>
        </div>
      </form>

      {offers.length > 0 && (
        <section className="brut-card flex flex-wrap items-center gap-2 bg-[#fffef0] px-4 py-3">
          <span className="border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider">
            Active Offers
          </span>
          <span className="font-mono text-[11px] text-neutral-600">Click to copy:</span>
          {offers.slice(0, 5).map((offer) => (
            <button
              key={offer.code}
              type="button"
              onClick={async () => {
                try {
                  if (!navigator.clipboard) throw new Error("clipboard unavailable");
                  await navigator.clipboard.writeText(offer.code);
                  pushToast(`Copied coupon ${offer.code}`, "success");
                } catch {
                  pushToast(`Coupon code: ${offer.code}`, "info");
                }
              }}
              className="cursor-pointer border border-black bg-white px-2.5 py-1 font-mono text-[11px] font-bold uppercase hover:bg-[#ffe500]"
            >
              {offer.code}:{" "}
              {offer.discount_type === "fixed" ? `${formatCurrency(offer.discount)} off` : `${offer.discount}% off`}
              {offer.seller_id !== null ? ` · ${offer.seller_name || "Store"}` : " · Sitewide"}
              {offer.min_order_amount > 0 ? ` (min ${formatCurrency(offer.min_order_amount)})` : ""}
              {offer.expiry_date ? ` · ends ${new Date(offer.expiry_date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}
            </button>
          ))}
        </section>
      )}

      {error && (
        <div className="border-2 border-[#b91c1c] bg-[#fef2f2] p-4 font-mono text-xs font-bold text-[#b91c1c]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="brut-card h-64 animate-pulse bg-neutral-200" />
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="brut-card p-12 text-center">
          <p className="font-mono text-sm font-bold uppercase tracking-widest">No matching products found</p>
          <p className="mt-2 text-sm text-neutral-600">Try clearing your filters or searching with another keyword.</p>
          <button type="button" onClick={handleResetFilters} className="brut-btn brut-btn-accent mt-5">
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {products.map((product) => (
            <article
              key={product.id}
              className="brut-card flex flex-col justify-between transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[4px_4px_0_0_#000]"
            >
              <div>
                <div className="flex items-center justify-between gap-2 border-b-2 border-black bg-[#f5f5f0] px-4 py-2 font-mono text-[11px] font-bold uppercase">
                  <span className="max-w-[45%] shrink-0 truncate">{product.category || "General"}</span>
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate">{product.seller_name || "Independent Seller"}</span>
                    <button
                      type="button"
                      disabled={savingWishId === product.id}
                      onClick={() => handleToggleWishlist(product)}
                      className={`shrink-0 cursor-pointer border border-black px-1.5 py-0.5 leading-none ${
                        wishlistIds.includes(product.id) ? "bg-[#ffe500] text-black" : "bg-white hover:bg-[#ffe500]"
                      }`}
                      aria-label={wishlistIds.includes(product.id) ? "Remove from wishlist" : "Save to wishlist"}
                    >
                      {wishlistIds.includes(product.id) ? "Saved" : "Save"}
                    </button>
                  </div>
                </div>

                <Link href={`/product/${product.id}`} className="block border-b-2 border-black">
                  <ProductCardImage
                    src={product.image_url}
                    alt={product.title}
                    category={product.category}
                    aspectClassName="aspect-[4/3]"
                  />
                </Link>

                <div className="p-4">
                  <Link href={`/product/${product.id}`} className="group block">
                    <h2 className="line-clamp-2 text-lg font-black uppercase leading-snug tracking-tight group-hover:underline">
                      {product.title}
                    </h2>
                  </Link>

                  {product.description && (
                    <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-neutral-700">
                      {product.description}
                    </p>
                  )}

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                    <StarDisplay rating={product.average_rating || 0} count={product.review_count || 0} />
                    <StockBadge stock={product.stock} threshold={product.low_stock_threshold ?? 5} />
                  </div>
                </div>
              </div>

              <div className="border-t-2 border-black p-4">
                <div className="mb-3 flex items-baseline justify-between">
                  <span className="font-mono text-[10px] font-bold uppercase text-neutral-500">Price</span>
                  <span className="font-mono text-xl font-black">{formatCurrency(product.price)}</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Link href={`/product/${product.id}`} className="brut-btn brut-btn-secondary py-2">
                    View
                  </Link>
                  <button
                    type="button"
                    disabled={product.stock <= 0 || addingId === product.id}
                    onClick={() => handleQuickAdd(product)}
                    className="brut-btn brut-btn-primary py-2"
                  >
                    {addingId === product.id ? "..." : product.stock <= 0 ? "Sold Out" : "+ Cart"}
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <Pagination page={page} limit={PAGE_LIMIT} total={total} onPageChange={setPage} />

      {!appliedSearch.trim() && recs.length > 0 && (
        <div className="pt-4">
          <RecommendationStrip
            title={recStrategy === "personalized" ? "Recommended For You" : "Popular & Top Rated"}
            subtitle={recStrategy === "personalized" ? "Based on your wishlist & orders" : "Featured Picks"}
            items={recs}
          />
        </div>
      )}
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="brut-card-shadow p-8 text-center font-mono text-xs font-bold uppercase tracking-widest">
          Loading Catalog...
        </div>
      }
    >
      <CatalogContent />
    </Suspense>
  );
}
