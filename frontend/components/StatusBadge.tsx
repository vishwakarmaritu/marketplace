import React from "react";
import type { DisputeStatus, OrderStatus, RefundStatus, Role } from "@/lib/types";

const ORDER_STATUS_STYLES: Record<OrderStatus, string> = {
  Placed: "bg-white text-black border-black",
  Packed: "bg-[#ffe500] text-black border-black",
  Shipped: "bg-neutral-900 text-[#ffe500] border-black",
  Delivered: "bg-black text-white border-black",
  Cancelled: "bg-neutral-200 text-neutral-700 border-black line-through",
  Refunded: "bg-[#fffef0] text-[#b91c1c] border-[#b91c1c]",
  Failed: "bg-[#b91c1c] text-white border-[#b91c1c]",
};

const REFUND_STATUS_STYLES: Record<RefundStatus, string> = {
  Requested: "bg-[#ffe500] text-black border-black",
  Approved: "bg-neutral-200 text-black border-black",
  Processed: "bg-black text-white border-black",
  Rejected: "bg-[#b91c1c] text-white border-[#b91c1c]",
};

const DISPUTE_STATUS_STYLES: Record<DisputeStatus, string> = {
  Open: "bg-[#ffe500] text-black border-black",
  "Under Review": "bg-neutral-200 text-black border-black",
  Resolved: "bg-black text-white border-black",
  Rejected: "bg-[#b91c1c] text-white border-[#b91c1c]",
};

const ROLE_STYLES: Record<Role, string> = {
  buyer: "bg-white text-black border-black",
  seller: "bg-[#ffe500] text-black border-black",
  operations: "bg-neutral-900 text-[#ffe500] border-black",
  admin: "bg-black text-white border-black",
};

export function OrderStatusBadge({ status }: { status: OrderStatus | string }) {
  const style = ORDER_STATUS_STYLES[status as OrderStatus] || "bg-neutral-100 text-black border-black";
  return (
    <span className={`inline-block border-2 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${style}`}>
      {status}
    </span>
  );
}

export function DisputeStatusBadge({ status }: { status: DisputeStatus | string }) {
  const style = DISPUTE_STATUS_STYLES[status as DisputeStatus] || "bg-neutral-100 text-black border-black";
  return (
    <span className={`inline-block border-2 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${style}`}>
      {status}
    </span>
  );
}

export function RefundStatusBadge({ status }: { status: RefundStatus | string }) {
  const style = REFUND_STATUS_STYLES[status as RefundStatus] || "bg-neutral-100 text-black border-black";
  return (
    <span className={`inline-block border-2 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${style}`}>
      {status}
    </span>
  );
}

export function RoleBadge({ role }: { role: Role }) {
  return (
    <span className={`inline-block border-2 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${ROLE_STYLES[role]}`}>
      {role}
    </span>
  );
}

export function StockBadge({ stock, threshold = 5 }: { stock: number; threshold?: number }) {
  if (stock <= 0) {
    return (
      <span className="inline-block border-2 border-[#b91c1c] bg-[#b91c1c] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-white">
        Out of Stock
      </span>
    );
  }
  if (threshold > 0 && stock <= threshold) {
    return (
      <span className="inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-black">
        Low: {stock}
      </span>
    );
  }
  return (
    <span className="inline-block border-2 border-black bg-white px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-black">
      In Stock: {stock}
    </span>
  );
}

export function StarDisplay({ rating, count }: { rating: number; count?: number }) {
  const rounded = Math.round(rating);
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-xs">
      <span className="tracking-tight text-black" aria-label={`Rated ${rating} out of 5`}>
        {"★".repeat(Math.max(0, Math.min(5, rounded)))}
        <span className="text-neutral-300">{"★".repeat(Math.max(0, 5 - Math.max(0, Math.min(5, rounded))))}</span>
      </span>
      <span className="font-bold">{rating > 0 ? rating.toFixed(1) : "—"}</span>
      {count !== undefined && <span className="text-neutral-500">({count})</span>}
    </span>
  );
}
