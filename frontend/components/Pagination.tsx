import React from "react";

interface PaginationProps {
  page: number;
  limit: number;
  total: number;
  onPageChange: (nextPage: number) => void;
}

export function Pagination({ page, limit, total, onPageChange }: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  if (totalPages <= 1) return null;

  return (
    <nav
      aria-label="Pagination"
      className="mt-6 flex items-center justify-between border-2 border-black bg-white px-4 py-3 font-mono text-xs"
    >
      <button
        type="button"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
        className="brut-btn brut-btn-secondary py-1.5"
      >
        ← Prev
      </button>
      <span className="font-bold uppercase tracking-wider" aria-live="polite">
        Page {page} / {totalPages} <span className="text-neutral-600">({total} total)</span>
      </span>
      <button
        type="button"
        disabled={page >= totalPages}
        onClick={() => onPageChange(page + 1)}
        className="brut-btn brut-btn-secondary py-1.5"
      >
        Next →
      </button>
    </nav>
  );
}
