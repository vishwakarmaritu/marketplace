import React from "react";
import { formatDateTime } from "@/lib/format";
import type { Order } from "@/lib/types";

const STEPS = ["Placed", "Packed", "Shipped", "Delivered"] as const;

export function OrderStepper({ order }: { order: Order }) {
  if (order.status === "Failed") {
    return (
      <div className="border-2 border-[#b91c1c] bg-[#fef2f2] p-5">
        <p className="font-mono text-xs font-bold uppercase tracking-widest text-[#b91c1c]">
          Payment Failed — Order Not Fulfilled
        </p>
        <p className="mt-1 text-sm text-neutral-800">
          Your cart items and product stock were not modified. Return to your cart to retry with valid mock payment
          details.
        </p>
      </div>
    );
  }

  if (order.status === "Cancelled" || order.status === "Refunded") {
    const isCancelled = order.status === "Cancelled";
    const ts = isCancelled ? order.cancelled_at : order.refunded_at;
    return (
      <div className="flex flex-col gap-5">
        <div className={`border-2 p-5 ${isCancelled ? "border-black bg-[#f5f5f0]" : "border-[#b91c1c] bg-[#fef2f2]"}`}>
          <p className={`font-mono text-xs font-bold uppercase tracking-widest ${isCancelled ? "text-black" : "text-[#b91c1c]"}`}>
            {isCancelled ? "Order Cancelled — Stock Restored & Refund Issued" : "Order Refunded"}
            {ts ? ` // ${formatDateTime(ts)}` : ""}
          </p>
          {order.cancel_reason && isCancelled && (
            <p className="mt-1 text-sm text-neutral-800">Reason: {order.cancel_reason}</p>
          )}
          <p className="mt-1 text-xs text-neutral-600">
            {isCancelled
              ? "This order was stopped before shipment. Any approved mock payment has been marked Refunded."
              : "This order's refund request has been processed and mock payment marked Refunded."}
          </p>
        </div>

        {order.status_events && order.status_events.length > 0 && (
          <div className="border-2 border-black bg-white">
            <div className="border-b-2 border-black bg-[#f5f5f0] px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-widest">
              Status Timeline
            </div>
            <ul className="divide-y-2 divide-black">
              {order.status_events.map((event) => (
                <li key={event.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-sm">
                  <div>
                    <span className="mr-2 font-mono text-xs font-bold uppercase">[{event.status}]</span>
                    <span>{event.note}</span>
                  </div>
                  <span className="font-mono text-[11px] text-neutral-500">{formatDateTime(event.created_at)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  const currentIdx = STEPS.indexOf(order.status as (typeof STEPS)[number]);
  const timestamps: Record<(typeof STEPS)[number], string | null> = {
    Placed: order.created_at,
    Packed: order.packed_at,
    Shipped: order.shipped_at,
    Delivered: order.delivered_at,
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {STEPS.map((step, idx) => {
          const completed = idx <= currentIdx;
          const active = idx === currentIdx;
          return (
            <div
              key={step}
              className={`border-2 border-black p-4 ${
                active ? "bg-[#ffe500] shadow-[3px_3px_0_0_#000]" : completed ? "bg-black text-white" : "bg-white text-neutral-400"
              }`}
            >
              <div className="mb-2 flex items-center justify-between font-mono text-[10px] font-bold uppercase tracking-widest">
                <span>0{idx + 1}</span>
                <span>{completed ? (active ? "CURRENT" : "DONE") : "PENDING"}</span>
              </div>
              <p className="text-sm font-black uppercase tracking-wide">{step}</p>
              <p className={`mt-1 font-mono text-[10px] ${completed && !active ? "text-neutral-300" : ""}`}>
                {timestamps[step] ? formatDateTime(timestamps[step]) : "—"}
              </p>
            </div>
          );
        })}
      </div>

      {order.status_events && order.status_events.length > 0 && (
        <div className="border-2 border-black bg-white">
          <div className="border-b-2 border-black bg-[#f5f5f0] px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-widest">
            Status Timeline
          </div>
          <ul className="divide-y-2 divide-black">
            {order.status_events.map((event) => (
              <li key={event.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-sm">
                <div>
                  <span className="mr-2 font-mono text-xs font-bold uppercase">[{event.status}]</span>
                  <span>{event.note}</span>
                </div>
                <span className="font-mono text-[11px] text-neutral-500">{formatDateTime(event.created_at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
