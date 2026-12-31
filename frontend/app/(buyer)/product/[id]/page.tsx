"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { ApiError, apiFetch, getErrorMessage } from "@/lib/api";
import { formatCurrency, formatDate } from "@/lib/format";
import type { Product, ProductReviewsResponse, RecommendationsResponse, RecommendedProduct, Review, ReviewSummaryResponse } from "@/lib/types";
import { ConfirmModal } from "@/components/ConfirmModal";
import { ProductCardImage } from "@/components/ProductCardImage";
import { RecommendationStrip } from "@/components/RecommendationStrip";
import { Pagination } from "@/components/Pagination";
import { StarDisplay, StockBadge } from "@/components/StatusBadge";

export default function ProductDetailPage() {
  const params = useParams<{ id: string }>();
  const productId = params?.id;
  const router = useRouter();
  const { user, wishlistIds, toggleWishlist, refreshCartCount } = useAuth();
  const { pushToast } = useToast();

  const [product, setProduct] = useState<Product | null>(null);
  const [reviewsData, setReviewsData] = useState<ProductReviewsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const [quantity, setQuantity] = useState(1);
  const [adding, setAdding] = useState(false);
  const [savingWish, setSavingWish] = useState(false);
  const [recs, setRecs] = useState<RecommendedProduct[]>([]);
  const [reviewSummary, setReviewSummary] = useState<ReviewSummaryResponse | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [editingReviewId, setEditingReviewId] = useState<number | null>(null);
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewSort, setReviewSort] = useState("newest");
  const [reviewPage, setReviewPage] = useState(1);
  const [replyingReviewId, setReplyingReviewId] = useState<number | null>(null);
  const [replyText, setReplyText] = useState("");
  const [savingReply, setSavingReply] = useState(false);
  const [confirmDeleteReviewId, setConfirmDeleteReviewId] = useState<number | null>(null);
  const [deletingReview, setDeletingReview] = useState(false);
  const [qtyInput, setQtyInput] = useState("1");

  useEffect(() => {
    if (!productId) return;
    let cancelled = false;
    async function run() {
      try {
        const [prod, revs, recRes] = await Promise.all([
          apiFetch<Product>(`/products/${productId}`),
          apiFetch<ProductReviewsResponse>(`/products/${productId}/reviews?page=${reviewPage}&limit=10&sort=${reviewSort}`),
          apiFetch<RecommendationsResponse>(`/products/${productId}/recommendations?limit=4`).catch(() => ({
            items: [] as RecommendedProduct[],
            strategy: "similar_and_copurchased",
          })),
        ]);
        if (!cancelled) {
          setProduct(prod);
          setReviewsData(revs);
          setRecs(recRes.items || []);
          setError(null);
        }
        if (!cancelled && (revs.review_count ?? (revs.reviews || []).length) >= 3) {
          setSummaryLoading(true);
          try {
            const sum = await apiFetch<ReviewSummaryResponse>(`/products/${productId}/reviews/summary`);
            if (!cancelled) setReviewSummary(sum);
          } catch {
            if (!cancelled) setReviewSummary(null);
          } finally {
            if (!cancelled) setSummaryLoading(false);
          }
        } else if (!cancelled) {
          setReviewSummary(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(getErrorMessage(err, "Product not found"));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [productId, refreshTick, reviewPage, reviewSort]);

  async function handleAddToCart() {
    if (!product) return;
    if (!user) {
      pushToast("Please sign in as a buyer to add items to cart", "info");
      router.push(`/login?next=${encodeURIComponent(`/product/${product.id}`)}`);
      return;
    }
    if (user.role !== "buyer") {
      pushToast("Only buyer accounts can add items to cart", "error");
      return;
    }
    setAdding(true);
    try {
      await apiFetch("/cart", {
        method: "POST",
        body: { product_id: product.id, quantity },
      });
      await refreshCartCount();
      pushToast(`Added ${quantity} × "${product.title}" to cart`, "success");
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not add item to cart"), "error");
    } finally {
      setAdding(false);
    }
  }

  async function handleToggleWishlist() {
    if (!product) return;
    if (!user) {
      pushToast("Please sign in as a buyer to save items", "info");
      router.push(`/login?next=${encodeURIComponent(`/product/${product.id}`)}`);
      return;
    }
    if (user.role !== "buyer") {
      pushToast("Only buyer accounts have a wishlist", "error");
      return;
    }
    setSavingWish(true);
    try {
      const saved = await toggleWishlist(product.id);
      pushToast(saved ? `Saved "${product.title}" to wishlist` : `Removed "${product.title}" from wishlist`, "info");
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not update wishlist"), "error");
    } finally {
      setSavingWish(false);
    }
  }

  function startEditReview(review: Review) {
    setEditingReviewId(review.id);
    setRating(review.rating);
    setComment(review.comment);
    setReviewError(null);
  }

  function cancelEdit() {
    setEditingReviewId(null);
    setRating(5);
    setComment("");
    setReviewError(null);
  }

  async function handleReviewSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!product) return;
    setReviewError(null);
    setSubmittingReview(true);
    try {
      if (editingReviewId !== null) {
        await apiFetch(`/products/${product.id}/reviews/${editingReviewId}`, {
          method: "PUT",
          body: { rating, comment: comment.trim() },
        });
        pushToast("Review updated", "success");
      } else {
        await apiFetch(`/products/${product.id}/reviews`, {
          method: "POST",
          body: { rating, comment: comment.trim() },
        });
        pushToast("Review published", "success");
      }
      cancelEdit();
      setRefreshTick((t) => t + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setReviewError("Verified purchases only: you can review this item after a matching order is Delivered.");
      } else {
        setReviewError(getErrorMessage(err, "Failed to submit review"));
      }
    } finally {
      setSubmittingReview(false);
    }
  }

  async function handleDeleteReview(reviewId: number) {
    if (!product) return;
    setDeletingReview(true);
    try {
      await apiFetch(`/products/${product.id}/reviews/${reviewId}`, { method: "DELETE" });
      pushToast("Review deleted", "info");
      setConfirmDeleteReviewId(null);
      if (editingReviewId === reviewId) cancelEdit();
      setRefreshTick((t) => t + 1);
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to delete review"), "error");
    } finally {
      setDeletingReview(false);
    }
  }

  async function handleToggleHelpful(reviewId: number) {
    if (!product) return;
    if (!user) {
      pushToast("Sign in to vote reviews as helpful", "info");
      return;
    }
    try {
      await apiFetch(`/products/${product.id}/reviews/${reviewId}/helpful`, { method: "POST" });
      setRefreshTick((t) => t + 1);
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not update vote"), "error");
    }
  }

  async function handleSellerReply(e: React.FormEvent<HTMLFormElement>, reviewId: number) {
    e.preventDefault();
    if (!product || !replyText.trim()) return;
    setSavingReply(true);
    try {
      await apiFetch(`/products/${product.id}/reviews/${reviewId}/reply`, {
        method: "POST",
        body: { reply: replyText.trim() },
      });
      setReplyingReviewId(null);
      setReplyText("");
      pushToast("Reply published", "success");
      setRefreshTick((t) => t + 1);
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not publish reply"), "error");
    } finally {
      setSavingReply(false);
    }
  }

  async function handleRefreshSummary() {
    if (!product) return;
    setSummaryLoading(true);
    try {
      const sum = await apiFetch<ReviewSummaryResponse>(`/products/${product.id}/reviews/summary?refresh=true`);
      setReviewSummary(sum);
      pushToast("Review summary refreshed", "info");
    } catch (err) {
      pushToast(getErrorMessage(err, "Could not refresh review summary"), "error");
    } finally {
      setSummaryLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="brut-card-shadow p-8 font-mono text-xs font-bold uppercase tracking-widest">
        Loading Product...
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="brut-card-shadow max-w-xl p-8">
        <p className="mb-2 inline-block border-2 border-[#b91c1c] bg-[#fef2f2] px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-[#b91c1c]">
          404
        </p>
        <h1 className="text-2xl font-black uppercase">Product Not Found</h1>
        <p className="mt-2 text-sm text-neutral-600">{error}</p>
        <Link href="/" className="brut-btn brut-btn-primary mt-6">
          ← Back to Catalog
        </Link>
      </div>
    );
  }

  const reviews = reviewsData?.reviews || [];
  const myReview =
    reviewsData?.my_review ??
    (user ? reviews.find((r) => r.buyer_id === user.id) : undefined) ??
    undefined;
  const canReview = reviewsData?.can_review;
  const isSaved = wishlistIds.includes(product.id);
  const canRefreshSummary = user?.role === "admin" || (user?.role === "seller" && user.id === product.seller_id);

  function commitQuantity(next: number) {
    if (!product) return;
    const clamped = Math.max(1, Math.min(Math.max(1, product.stock), Math.round(next)));
    setQuantity(clamped);
    setQtyInput(String(clamped));
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="font-mono text-xs uppercase tracking-wider">
        <Link href="/" className="font-bold underline-offset-4 hover:bg-[#ffe500] hover:underline">
          ← Back to Catalog
        </Link>
      </div>

      <section className="brut-card-shadow grid grid-cols-1 bg-white md:grid-cols-12">
        <div className="flex flex-col justify-between border-b-2 border-black bg-[#f5f5f0] p-8 md:col-span-5 md:border-r-2 md:border-b-0">
          <div className="flex items-center justify-between gap-2 font-mono text-xs font-bold uppercase">
            <span>{product.sku ? `SKU: ${product.sku}` : product.category || "Item"}</span>
            <StockBadge stock={product.stock} threshold={product.low_stock_threshold ?? 5} />
          </div>
          <div className="my-6 overflow-hidden border-2 border-black bg-white shadow-[4px_4px_0_0_#000]">
            <ProductCardImage
              src={product.image_url}
              alt={product.title}
              category={product.category}
              aspectClassName="aspect-[4/3]"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] uppercase text-neutral-700">
            <span>Listed {formatDate(product.created_at)}</span>
            <span>Sold by {product.seller_name || "Independent Seller"}</span>
          </div>
        </div>

        <div className="flex flex-col justify-between p-6 md:col-span-7 md:p-8">
          <div>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <span className="border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest">
                {product.category || "General"}
              </span>
              <StarDisplay rating={reviewsData?.average_rating || 0} count={reviewsData?.review_count || 0} />
            </div>
            <h1 className="text-3xl font-black uppercase leading-tight tracking-tight md:text-4xl">
              {product.title}
            </h1>
            <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-neutral-800">
              {product.description || "No detailed description provided by this seller."}
            </p>
          </div>

          <div className="mt-8 border-t-2 border-black pt-6">
            <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-mono text-xs font-bold uppercase tracking-widest text-neutral-500">Unit Price</span>
              <span className="font-mono text-4xl font-black">{formatCurrency(product.price)}</span>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="qty" className="brut-label">
                  Quantity
                </label>
                <div className="flex border-2 border-black">
                  <button
                    type="button"
                    disabled={product.stock <= 0 || quantity <= 1}
                    onClick={() => commitQuantity(quantity - 1)}
                    aria-label="Decrease quantity"
                    className="cursor-pointer bg-white px-3 py-2 font-mono text-sm font-black hover:bg-[#ffe500] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    -
                  </button>
                  <input
                    id="qty"
                    type="number"
                    min={1}
                    max={Math.max(1, product.stock)}
                    disabled={product.stock <= 0}
                    value={qtyInput}
                    onChange={(e) => {
                      setQtyInput(e.target.value);
                      const parsed = parseInt(e.target.value, 10);
                      if (!Number.isNaN(parsed) && parsed >= 1) {
                        setQuantity(Math.min(Math.max(1, product.stock), parsed));
                      }
                    }}
                    onBlur={() => {
                      const parsed = parseInt(qtyInput, 10);
                      commitQuantity(Number.isNaN(parsed) ? 1 : parsed);
                    }}
                    className="w-16 border-x-2 border-black bg-[#f5f5f0] py-2 text-center font-mono text-sm font-bold outline-none focus:bg-[#fffef0]"
                  />
                  <button
                    type="button"
                    disabled={product.stock <= 0 || quantity >= product.stock}
                    onClick={() => commitQuantity(quantity + 1)}
                    aria-label="Increase quantity"
                    className="cursor-pointer bg-white px-3 py-2 font-mono text-sm font-black hover:bg-[#ffe500] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    +
                  </button>
                </div>
              </div>
              <button
                type="button"
                disabled={product.stock <= 0 || adding}
                onClick={handleAddToCart}
                className="brut-btn brut-btn-accent flex-1 py-3"
              >
                {adding ? "Adding..." : product.stock <= 0 ? "Out of Stock" : "Add to Cart →"}
              </button>
              <button
                type="button"
                disabled={savingWish}
                onClick={handleToggleWishlist}
                className={`brut-btn py-3 ${
                  isSaved ? "bg-[#ffe500] text-black" : "brut-btn-secondary"
                }`}
              >
                {isSaved ? "Saved" : "Save"}
              </button>
              {user?.role === "buyer" && (
                <Link href="/cart" className="brut-btn brut-btn-secondary py-3">
                  View Cart
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <div className="brut-card p-6">
            <div className="mb-4 border-b-2 border-black pb-3">
              <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-500">
                Verified Purchase Only
              </p>
              <h2 className="text-xl font-black uppercase">
                {editingReviewId !== null ? "Edit Your Review" : "Write a Review"}
              </h2>
            </div>

            {!user ? (
              <div className="text-sm text-neutral-700">
                <p className="mb-4">Sign in as a buyer with a delivered order for this item to leave a review.</p>
                <Link href={`/login?next=${encodeURIComponent(`/product/${product.id}`)}`} className="brut-btn brut-btn-primary">
                  Sign In to Review
                </Link>
              </div>
            ) : user.role !== "buyer" ? (
              <p className="text-sm text-neutral-600">Only buyer accounts can submit product reviews.</p>
            ) : myReview && editingReviewId === null ? (
              <div className="text-sm text-neutral-700">
                <p className="mb-4">You already reviewed this product. Edit or delete your review anytime.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => startEditReview(myReview)} className="brut-btn brut-btn-secondary">
                    Edit My Review
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteReviewId(myReview.id)}
                    className="brut-btn brut-btn-danger"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ) : canReview === false && editingReviewId === null ? (
              <div className="border-2 border-black bg-[#fafaf7] p-4 text-sm text-neutral-700">
                <p className="font-mono text-xs font-bold uppercase text-black">Verified Buyers Only</p>
                <p className="mt-1">
                  Once an order containing this item is marked Delivered, you&apos;ll be able to rate and review it here.
                </p>
              </div>
            ) : (
              <form onSubmit={handleReviewSubmit} className="flex flex-col gap-4">
                {reviewError && (
                  <div className="border-2 border-[#b91c1c] bg-[#fef2f2] px-3 py-2 font-mono text-xs font-bold text-[#b91c1c]">
                    {reviewError}
                  </div>
                )}

                <div>
                  <span className="brut-label">Rating</span>
                  <div className="flex gap-1.5">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setRating(star)}
                        className={`cursor-pointer border-2 border-black px-3 py-2 font-mono text-sm font-black ${
                          rating >= star ? "bg-[#ffe500] text-black" : "bg-white text-neutral-600"
                        }`}
                        aria-label={`Set rating to ${star} stars`}
                        aria-pressed={rating === star}
                      >
                        {star}★
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label htmlFor="review-comment" className="brut-label">
                    Comment
                  </label>
                  <textarea
                    id="review-comment"
                    rows={4}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Share build quality, delivery experience, and accuracy..."
                    className="brut-input resize-y"
                  />
                </div>

                <div className="flex gap-2">
                  <button type="submit" disabled={submittingReview} className="brut-btn brut-btn-primary flex-1">
                    {submittingReview ? "Saving..." : editingReviewId !== null ? "Update Review" : "Publish Review"}
                  </button>
                  {editingReviewId !== null && (
                    <button type="button" onClick={cancelEdit} className="brut-btn brut-btn-secondary">
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>

        <div className="lg:col-span-7">
          <div className="brut-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black bg-[#f5f5f0] px-6 py-4">
              <h2 className="text-xl font-black uppercase">Reviews ({reviewsData?.review_count ?? reviews.length})</h2>
              <div className="flex items-center gap-3">
                <select
                  value={reviewSort}
                  onChange={(e) => {
                    setReviewSort(e.target.value);
                    setReviewPage(1);
                  }}
                  aria-label="Sort reviews"
                  className="border-2 border-black bg-white px-2 py-1 font-mono text-[10px] font-bold uppercase"
                >
                  <option value="newest">Newest</option>
                  <option value="helpful">Most Helpful</option>
                  <option value="rating_desc">Highest Rating</option>
                  <option value="rating_asc">Lowest Rating</option>
                </select>
                <StarDisplay rating={reviewsData?.average_rating || 0} />
              </div>
            </div>

            {(reviewsData?.review_count ?? reviews.length) >= 3 && (reviewSummary || summaryLoading) && (
              <div className="border-b-2 border-black bg-[#fffef0] p-6">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider">
                    Review Highlights
                  </span>
                  {canRefreshSummary && (
                    <button
                      type="button"
                      disabled={summaryLoading}
                      onClick={handleRefreshSummary}
                      className="brut-btn brut-btn-secondary py-1 text-[11px]"
                    >
                      {summaryLoading ? "Updating..." : "Refresh"}
                    </button>
                  )}
                </div>

                {summaryLoading && !reviewSummary ? (
                  <p className="font-mono text-xs uppercase text-neutral-600">Summarizing customer reviews...</p>
                ) : reviewSummary ? (
                  <div className="flex flex-col gap-4">
                    <p className="text-sm leading-relaxed text-neutral-900">{reviewSummary.summary}</p>
                    <div>
                      <div className="mb-1 flex justify-between font-mono text-[11px] font-bold uppercase">
                        <span>Positive {reviewSummary.sentiment.positive_pct}%</span>
                        <span>Neutral {reviewSummary.sentiment.neutral_pct}%</span>
                        <span>Negative {reviewSummary.sentiment.negative_pct}%</span>
                      </div>
                      <div className="flex h-3 w-full overflow-hidden border-2 border-black bg-white">
                        <div className="bg-black" style={{ width: `${reviewSummary.sentiment.positive_pct}%` }} />
                        <div className="bg-[#ffe500]" style={{ width: `${reviewSummary.sentiment.neutral_pct}%` }} />
                        <div className="bg-[#b91c1c]" style={{ width: `${reviewSummary.sentiment.negative_pct}%` }} />
                      </div>
                    </div>
                    {(reviewSummary.pros.length > 0 || reviewSummary.cons.length > 0) && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {reviewSummary.pros.length > 0 && (
                          <div className="border-2 border-black bg-white p-3">
                            <p className="mb-1.5 font-mono text-[11px] font-bold uppercase tracking-wider">Pros</p>
                            <ul className="space-y-1 text-xs text-neutral-800">
                              {reviewSummary.pros.map((pro, idx) => (
                                <li key={idx}>+ {pro}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {reviewSummary.cons.length > 0 && (
                          <div className="border-2 border-black bg-white p-3">
                            <p className="mb-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[#b91c1c]">
                              Cons / Watch-outs
                            </p>
                            <ul className="space-y-1 text-xs text-neutral-800">
                              {reviewSummary.cons.map((con, idx) => (
                                <li key={idx}>- {con}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            )}

            {reviews.length === 0 ? (
              <div className="p-8 text-center font-mono text-xs uppercase text-neutral-500">
                No reviews yet. Be the first verified buyer to review this item.
              </div>
            ) : (
              <ul className="divide-y-2 divide-black">
                {reviews.map((review) => {
                  const canEdit = user?.role === "buyer" && user.id === review.buyer_id;
                  const canDelete = canEdit || user?.role === "admin";
                  return (
                    <li key={review.id} className="p-6">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-3">
                          <span className="font-mono text-xs font-bold uppercase">{review.buyer_name}</span>
                          <StarDisplay rating={review.rating} />
                        </div>
                        <span className="font-mono text-[11px] text-neutral-500">{formatDate(review.created_at)}</span>
                      </div>
                      <p className="whitespace-pre-wrap text-sm text-neutral-800">
                        {review.comment || "Rated without written comment."}
                      </p>
                      {review.seller_reply && (
                        <div className="mt-3 border-l-4 border-black bg-[#f5f5f0] px-4 py-2.5 text-xs">
                          <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-600">
                            Seller Response
                          </p>
                          <p className="mt-1 text-neutral-900">{review.seller_reply}</p>
                        </div>
                      )}
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleToggleHelpful(review.id)}
                          className={`cursor-pointer border border-black px-2 py-1 font-mono text-[10px] font-bold uppercase ${
                            review.viewer_helpful ? "bg-[#ffe500]" : "bg-white hover:bg-[#f5f5f0]"
                          }`}
                        >
                          ▲ Helpful ({review.helpful_count ?? 0})
                        </button>
                        {(user?.role === "admin" || (user?.role === "seller" && user.id === product.seller_id)) && (
                          <button
                            type="button"
                            onClick={() => {
                              setReplyingReviewId(replyingReviewId === review.id ? null : review.id);
                              setReplyText(review.seller_reply || "");
                            }}
                            className="brut-btn brut-btn-secondary py-1 text-[10px]"
                          >
                            {review.seller_reply ? "Edit Reply" : "Reply"}
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => startEditReview(review)}
                            className="brut-btn brut-btn-secondary py-1 text-[10px]"
                          >
                            Edit
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteReviewId(review.id)}
                            className="brut-btn brut-btn-danger py-1 text-[11px]"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                      {replyingReviewId === review.id && (
                        <form onSubmit={(e) => handleSellerReply(e, review.id)} className="mt-3 flex flex-col gap-2 border-2 border-black bg-[#fffef0] p-3">
                          <label htmlFor={`seller-reply-${review.id}`} className="brut-label mb-0">
                            Seller Response
                          </label>
                          <textarea
                            id={`seller-reply-${review.id}`}
                            rows={2}
                            required
                            value={replyText}
                            onChange={(e) => setReplyText(e.target.value)}
                            placeholder="Respond to this buyer's review..."
                            className="brut-input resize-y text-xs"
                          />
                          <div className="flex gap-2">
                            <button type="submit" disabled={savingReply} className="brut-btn brut-btn-primary py-1 text-[10px]">
                              {savingReply ? "Posting..." : "Post Reply"}
                            </button>
                            <button type="button" onClick={() => setReplyingReviewId(null)} className="brut-btn brut-btn-secondary py-1 text-[10px]">
                              Cancel
                            </button>
                          </div>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <Pagination
              page={reviewsData?.page ?? reviewPage}
              limit={reviewsData?.limit ?? 10}
              total={reviewsData?.total ?? reviews.length}
              onPageChange={setReviewPage}
            />
          </div>
        </div>
      </section>

      {recs.length > 0 && (
        <RecommendationStrip
          title="You May Also Like"
          subtitle="Similar & Co-Purchased"
          items={recs}
        />
      )}

      <ConfirmModal
        open={confirmDeleteReviewId !== null}
        title="Delete Review?"
        description="This review will be permanently removed. You can post a new review later if you still have a delivered order for this item."
        confirmLabel="Delete Review"
        danger
        busy={deletingReview}
        onConfirm={() => {
          if (confirmDeleteReviewId !== null) {
            return handleDeleteReview(confirmDeleteReviewId);
          }
        }}
        onCancel={() => setConfirmDeleteReviewId(null)}
      />
    </div>
  );
}
