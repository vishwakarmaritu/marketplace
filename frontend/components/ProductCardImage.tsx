"use client";

import React, { useState } from "react";

interface ProductCardImageProps {
  src?: string | null;
  alt: string;
  category?: string;
  className?: string;
  aspectClassName?: string;
}

export function ProductCardImage({
  src,
  alt,
  category,
  className = "",
  aspectClassName = "aspect-[4/3]",
}: ProductCardImageProps) {
  const cleanSrc = src?.trim() || "";
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = Boolean(cleanSrc) && failedSrc !== cleanSrc;

  return (
    <div className={`relative w-full overflow-hidden bg-[#fafaf7] ${aspectClassName} ${className}`}>
      {showImage ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={cleanSrc}
          alt={alt}
          onError={() => setFailedSrc(cleanSrc)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-[#f5f5f0] p-4 text-center">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="h-7 w-7 text-neutral-500"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
          >
            <rect x="3" y="4" width="18" height="16" />
            <circle cx="9" cy="10" r="1.75" />
            <path d="M21 16l-5-5-6 6-2-2-5 5" />
          </svg>
          <span className="max-w-full truncate font-mono text-[11px] font-bold uppercase tracking-wider text-neutral-600">
            {category || "No Preview"}
          </span>
        </div>
      )}
    </div>
  );
}
