"use client";

import React, { useState } from "react";
import { formatCurrency } from "@/lib/format";
import type { AnalyticsRange, OrderStatus, OrderVolumePoint, RevenueTrendPoint } from "@/lib/types";

export function AnalyticsRangeToggle({
  value,
  onChange,
  inactive = false,
}: {
  value: AnalyticsRange;
  onChange: (next: AnalyticsRange) => void;
  inactive?: boolean;
}) {
  return (
    <div className="inline-flex border-2 border-black bg-white">
      {(["7d", "30d", "90d"] as AnalyticsRange[]).map((opt, idx) => (
        <button
          key={opt}
          type="button"
          onClick={() => onChange(opt)}
          className={`cursor-pointer px-3 py-1.5 font-mono text-xs font-bold uppercase tracking-wider transition-colors ${
            idx > 0 ? "border-l-2 border-black" : ""
          } ${!inactive && value === opt ? "bg-[#ffe500] text-black" : "bg-white text-neutral-700 hover:bg-[#f5f5f0]"}`}
        >
          {opt.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

export function GrowthDeltaBadge({
  growthPct,
  currentValue = 0,
}: {
  growthPct?: number | null;
  currentValue?: number;
}) {
  if (growthPct === undefined || growthPct === null) {
    if (currentValue > 0) {
      return (
        <span className="inline-block border border-black bg-black px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[#ffe500]">
          NEW
        </span>
      );
    }
    return (
      <span className="inline-block border border-neutral-400 bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-neutral-600">
        —
      </span>
    );
  }
  const positive = growthPct > 0;
  const negative = growthPct < 0;
  return (
    <span
      className={`inline-block border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
        positive
          ? "border-black bg-[#ffe500] text-black"
          : negative
            ? "border-[#b91c1c] bg-[#fef2f2] text-[#b91c1c]"
            : "border-black bg-white text-neutral-700"
      }`}
    >
      {positive ? `▲ +${growthPct.toFixed(1)}%` : negative ? `▼ ${growthPct.toFixed(1)}%` : "0.0%"}
    </span>
  );
}

type TrendMetric = "revenue" | "orders" | "aov" | "lifecycle";

export function RevenueBarChart({
  data,
  ordersTrend,
  title = "Delivered Sales Trend",
  rangeLabel = "30D",
}: {
  data: RevenueTrendPoint[];
  ordersTrend?: OrderVolumePoint[];
  title?: string;
  rangeLabel?: string;
}) {
  const [metric, setMetric] = useState<TrendMetric>("revenue");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const hasLifecycle = Boolean(ordersTrend && ordersTrend.length > 0);
  const effectiveMetric: TrendMetric = metric === "lifecycle" && !hasLifecycle ? "revenue" : metric;
  const safeData = data.length > 0 ? data : [];
  const safeLifecycle = ordersTrend && ordersTrend.length > 0 ? ordersTrend : [];
  const activeCount = effectiveMetric === "lifecycle" ? safeLifecycle.length : safeData.length;

  const getValue = (p: RevenueTrendPoint): number => {
    if (effectiveMetric === "orders") return p.orders;
    if (effectiveMetric === "aov") return p.aov ?? (p.orders > 0 ? p.revenue / p.orders : 0);
    return p.revenue;
  };
  const formatVal = (v: number): string =>
    effectiveMetric === "orders" || effectiveMetric === "lifecycle" ? `${Math.round(v)}` : formatCurrency(v);

  const values =
    effectiveMetric === "lifecycle"
      ? safeLifecycle.map((p) => Math.max(p.placed, p.cancelled + p.refunded))
      : safeData.map(getValue);
  const rawMax = Math.max(0, ...values);
  const maxVal = rawMax > 0 ? rawMax * 1.12 : 1;
  const totalRevenue = safeData.reduce((sum, d) => sum + d.revenue, 0);
  const totalOrders = safeData.reduce((sum, d) => sum + d.orders, 0);
  const avgAOV = totalOrders > 0 ? totalRevenue / totalOrders : 0;
  const totalPlaced = safeLifecycle.reduce((sum, d) => sum + d.placed, 0);
  const totalCancelled = safeLifecycle.reduce((sum, d) => sum + d.cancelled, 0);
  const totalRefunded = safeLifecycle.reduce((sum, d) => sum + d.refunded, 0);

  // SVG coordinate system
  const width = 640;
  const height = 220;
  const padL = 56;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xFor = (i: number) =>
    activeCount <= 1 ? padL + plotW / 2 : padL + (i / (activeCount - 1)) * plotW;
  const yFor = (v: number) => padT + plotH - (v / maxVal) * plotH;

  const linePath =
    effectiveMetric === "lifecycle"
      ? safeLifecycle
          .map((p, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yFor(p.placed).toFixed(1)}`)
          .join(" ")
      : safeData
          .map((p, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yFor(getValue(p)).toFixed(1)}`)
          .join(" ");
  const areaPath =
    activeCount > 0
      ? `${linePath} L ${xFor(activeCount - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${xFor(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : "";

  const yTicks =
    rawMax <= 0
      ? [0]
      : effectiveMetric === "orders" || effectiveMetric === "lifecycle"
        ? Array.from(new Set([0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(t * maxVal))))
        : [0, 0.25, 0.5, 0.75, 1].map((t) => t * maxVal);
  const hovered = effectiveMetric !== "lifecycle" && hoveredIdx !== null ? safeData[hoveredIdx] : null;
  const hoveredLife = effectiveMetric === "lifecycle" && hoveredIdx !== null ? safeLifecycle[hoveredIdx] : null;
  const firstDate = effectiveMetric === "lifecycle" ? safeLifecycle[0]?.date : safeData[0]?.date;
  const lastDate =
    effectiveMetric === "lifecycle"
      ? safeLifecycle[safeLifecycle.length - 1]?.date
      : safeData[safeData.length - 1]?.date;
  const midDate =
    activeCount > 2
      ? effectiveMetric === "lifecycle"
        ? safeLifecycle[Math.floor(safeLifecycle.length / 2)]?.date
        : safeData[Math.floor(safeData.length / 2)]?.date
      : "";
  const metricOptions: TrendMetric[] = hasLifecycle ? ["revenue", "orders", "aov", "lifecycle"] : ["revenue", "orders", "aov"];

  return (
    <div className="brut-card p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b-2 border-black pb-3">
        <div>
          <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-500">
            {effectiveMetric === "lifecycle" ? `Order Creation Trend // ${rangeLabel}` : `Sales Trend // ${rangeLabel}`}
          </p>
          <h3 className="text-base font-black uppercase tracking-tight">{title}</h3>
        </div>

        <div className="inline-flex border-2 border-black bg-white">
          {metricOptions.map((m, idx) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMetric(m);
                setHoveredIdx(null);
              }}
              className={`cursor-pointer px-2.5 py-1 font-mono text-[11px] font-bold uppercase ${
                idx > 0 ? "border-l-2 border-black" : ""
              } ${effectiveMetric === m ? "bg-black text-[#ffe500]" : "bg-white text-black hover:bg-[#f5f5f0]"}`}
            >
              {m === "aov" ? "AOV" : m === "lifecycle" ? "Order Volume" : m}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-2 flex min-h-[1.75rem] flex-wrap items-center justify-between gap-2 font-mono text-xs">
        {hoveredLife ? (
          <span className="border-2 border-black bg-[#ffe500] px-2 py-0.5 font-bold">
            {hoveredLife.date} · {hoveredLife.placed} placed · {hoveredLife.cancelled} cancelled · {hoveredLife.refunded} refunded
          </span>
        ) : hovered ? (
          <span className="border-2 border-black bg-[#ffe500] px-2 py-0.5 font-bold">
            {hovered.date} · {formatCurrency(hovered.revenue)} · {hovered.orders} orders · AOV{" "}
            {formatCurrency(hovered.aov ?? (hovered.orders > 0 ? hovered.revenue / hovered.orders : 0))}
          </span>
        ) : effectiveMetric === "lifecycle" ? (
          <span className="font-bold text-neutral-800">
            {rangeLabel} Created: {totalPlaced} placed · {totalCancelled} cancelled · {totalRefunded} refunded
          </span>
        ) : (
          <span className="font-bold text-neutral-800">
            {rangeLabel} Total: {formatCurrency(totalRevenue)} · {totalOrders} orders · Avg AOV {formatCurrency(avgAOV)}
          </span>
        )}
        <span className="text-[10px] uppercase text-neutral-500">Peak: {formatVal(rawMax)}</span>
      </div>

      {effectiveMetric === "lifecycle" && (
        <div className="mb-2 flex flex-wrap items-center gap-4 font-mono text-[11px] text-neutral-700">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-black" aria-hidden="true" /> Placed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-4 border-t-2 border-dashed border-[#b91c1c]" aria-hidden="true" /> Cancelled + Refunded
          </span>
        </div>
      )}

      <div className="w-full overflow-hidden border-2 border-black bg-[#fafaf7]">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-56 w-full select-none"
          role="img"
          aria-label={title}
          onMouseLeave={() => setHoveredIdx(null)}
        >
          {yTicks.map((tick, idx) => {
            const y = yFor(rawMax > 0 ? tick : 0);
            return (
              <g key={`${idx}-${tick}`}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke={idx === 0 ? "#000000" : "#d4d4d4"}
                  strokeWidth={idx === 0 ? 1.5 : 1}
                  strokeDasharray={idx === 0 ? undefined : "4 3"}
                />
                <text
                  x={padL - 6}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-neutral-600 font-mono text-[9px] font-bold"
                >
                  {effectiveMetric === "orders" || effectiveMetric === "lifecycle"
                    ? `${Math.round(tick)}`
                    : `$${tick >= 1000 ? `${(tick / 1000).toFixed(1)}k` : Math.round(tick)}`}
                </text>
              </g>
            );
          })}

          {rawMax <= 0 && (
            <text
              x={padL + plotW / 2}
              y={padT + plotH / 2}
              textAnchor="middle"
              className="fill-neutral-500 font-mono text-xs font-bold uppercase"
            >
              No data for this period
            </text>
          )}

          {areaPath && (
            <path
              d={areaPath}
              fill={effectiveMetric === "orders" || effectiveMetric === "lifecycle" ? "#000000" : "#ffe500"}
              fillOpacity={effectiveMetric === "orders" || effectiveMetric === "lifecycle" ? 0.12 : 0.45}
            />
          )}

          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke="#000000"
              strokeWidth={2.5}
              strokeLinejoin="round"
            />
          )}

          {effectiveMetric === "lifecycle" && safeLifecycle.length > 0 && (
            <path
              d={safeLifecycle
                .map((p, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yFor(p.cancelled + p.refunded).toFixed(1)}`)
                .join(" ")}
              fill="none"
              stroke="#b91c1c"
              strokeWidth={2}
              strokeDasharray="4 3"
              strokeLinejoin="round"
            />
          )}

          {effectiveMetric === "lifecycle"
            ? safeLifecycle.map((p, i) => {
                const x = xFor(i);
                const y = yFor(p.placed);
                const active = hoveredIdx === i;
                const hitW = safeLifecycle.length > 1 ? plotW / safeLifecycle.length : plotW;
                return (
                  <g key={p.date}>
                    {active && (
                      <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="#000000" strokeWidth={1} strokeDasharray="3 2" />
                    )}
                    {(active || p.placed > 0) && (
                      <circle
                        cx={x}
                        cy={y}
                        r={active ? 5 : safeLifecycle.length <= 31 ? 2.5 : 0}
                        fill={active ? "#ffe500" : "#000000"}
                        stroke="#000000"
                        strokeWidth={active ? 2 : 0}
                      />
                    )}
                    {(active || p.cancelled + p.refunded > 0) && (
                      <circle
                        cx={x}
                        cy={yFor(p.cancelled + p.refunded)}
                        r={active ? 4 : safeLifecycle.length <= 31 ? 2 : 0}
                        fill="#b91c1c"
                      />
                    )}
                    <rect
                      x={x - hitW / 2}
                      y={padT}
                      width={Math.max(hitW, 4)}
                      height={plotH}
                      fill="transparent"
                      className="cursor-crosshair"
                      onMouseEnter={() => setHoveredIdx(i)}
                    />
                  </g>
                );
              })
            : safeData.map((p, i) => {
                const x = xFor(i);
                const y = yFor(getValue(p));
                const active = hoveredIdx === i;
                const hitW = safeData.length > 1 ? plotW / safeData.length : plotW;
                return (
                  <g key={p.date}>
                    {active && (
                      <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="#000000" strokeWidth={1} strokeDasharray="3 2" />
                    )}
                    {(active || getValue(p) > 0) && (
                      <circle
                        cx={x}
                        cy={y}
                        r={active ? 5 : safeData.length <= 31 ? 2.5 : 0}
                        fill={active ? "#ffe500" : "#000000"}
                        stroke="#000000"
                        strokeWidth={active ? 2 : 0}
                      />
                    )}
                    <rect
                      x={x - hitW / 2}
                      y={padT}
                      width={Math.max(hitW, 4)}
                      height={plotH}
                      fill="transparent"
                      className="cursor-crosshair"
                      onMouseEnter={() => setHoveredIdx(i)}
                    />
                  </g>
                );
              })}

          {activeCount > 0 && firstDate && lastDate && (
            <>
              <text x={padL} y={height - 8} textAnchor="start" className="fill-neutral-600 font-mono text-[9px] font-bold">
                {firstDate}
              </text>
              {midDate && (
                <text x={padL + plotW / 2} y={height - 8} textAnchor="middle" className="fill-neutral-500 font-mono text-[9px]">
                  {midDate}
                </text>
              )}
              <text x={width - padR} y={height - 8} textAnchor="end" className="fill-neutral-600 font-mono text-[9px] font-bold">
                {lastDate}
              </text>
            </>
          )}
        </svg>
      </div>
    </div>
  );
}

const ORDER_BAR_ORDER: OrderStatus[] = ["Placed", "Packed", "Shipped", "Delivered", "Cancelled", "Refunded", "Failed"];

const STATUS_COLORS: Record<OrderStatus, { hex: string; bar: string }> = {
  Placed: { hex: "#737373", bar: "bg-neutral-500" },
  Packed: { hex: "#ffe500", bar: "bg-[#ffe500]" },
  Shipped: { hex: "#262626", bar: "bg-neutral-800" },
  Delivered: { hex: "#000000", bar: "bg-black" },
  Cancelled: { hex: "#a3a3a3", bar: "bg-neutral-400" },
  Refunded: { hex: "#dc2626", bar: "bg-[#dc2626]" },
  Failed: { hex: "#991b1b", bar: "bg-[#991b1b]" },
};

export function OrderStatusBars({ byStatus }: { byStatus: Record<OrderStatus, number> }) {
  const [hoveredStatus, setHoveredStatus] = useState<OrderStatus | null>(null);
  const rawTotal = ORDER_BAR_ORDER.reduce((sum, key) => sum + (byStatus[key] || 0), 0);
  const safeTotal = Math.max(1, rawTotal);

  // Build SVG donut arcs using stroke-dasharray on a circle of radius 42
  const r = 42;
  const circumference = 2 * Math.PI * r;
  const segments = ORDER_BAR_ORDER.reduce<Array<{ status: OrderStatus; count: number; frac: number; offset: number }>>(
    (acc, status) => {
      const count = byStatus[status] || 0;
      const prevEnd = acc.length > 0 ? acc[acc.length - 1].offset + acc[acc.length - 1].frac : 0;
      if (count > 0 && rawTotal > 0) {
        acc.push({ status, count, frac: count / rawTotal, offset: prevEnd });
      }
      return acc;
    },
    []
  );

  return (
    <div className="brut-card flex h-full flex-col p-5">
      <div className="mb-4 border-b-2 border-black pb-3">
        <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-500">Pipeline</p>
        <h3 className="text-base font-black uppercase tracking-tight">Orders by Status</h3>
      </div>

      <div className="mb-4 flex items-center gap-4">
        <div className="relative h-28 w-28 shrink-0">
          <svg viewBox="0 0 112 112" className="h-full w-full -rotate-90" role="img" aria-label="Order status donut chart">
            <circle cx="56" cy="56" r={r} fill="none" stroke="#e5e5e5" strokeWidth="18" />
            {segments.map((seg) => (
              <circle
                key={seg.status}
                cx="56"
                cy="56"
                r={r}
                fill="none"
                stroke={STATUS_COLORS[seg.status].hex}
                strokeWidth={hoveredStatus === seg.status ? 22 : 18}
                strokeDasharray={`${seg.frac * circumference} ${circumference}`}
                strokeDashoffset={-seg.offset * circumference}
                className="cursor-pointer transition-all"
                onMouseEnter={() => setHoveredStatus(seg.status)}
                onMouseLeave={() => setHoveredStatus(null)}
              />
            ))}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center font-mono">
            <span className="text-lg font-black leading-none">
              {hoveredStatus ? byStatus[hoveredStatus] || 0 : rawTotal}
            </span>
            <span className="text-[9px] font-bold uppercase text-neutral-500">
              {hoveredStatus || "Total"}
            </span>
          </div>
        </div>
        <div className="min-w-0 flex-1 font-mono text-[10px] uppercase text-neutral-600">
          {rawTotal === 0
            ? "No orders recorded yet."
            : `${byStatus.Delivered || 0} delivered · ${(byStatus.Cancelled || 0) + (byStatus.Refunded || 0)} cancel/refund · ${byStatus.Failed || 0} failed`}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {ORDER_BAR_ORDER.map((status) => {
          const count = byStatus[status] || 0;
          const pct = Math.round((count / safeTotal) * 100);
          return (
            <div
              key={status}
              tabIndex={0}
              onMouseEnter={() => setHoveredStatus(status)}
              onMouseLeave={() => setHoveredStatus(null)}
              onFocus={() => setHoveredStatus(status)}
              onBlur={() => setHoveredStatus(null)}
              className={`cursor-default px-1 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-black ${
                hoveredStatus === status ? "bg-[#fffef0]" : ""
              }`}
            >
              <div className="mb-0.5 flex items-center justify-between font-mono text-[11px] font-bold uppercase">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`inline-block h-2.5 w-2.5 border border-black ${STATUS_COLORS[status].bar}`}
                    aria-hidden="true"
                  />
                  {status}
                </span>
                <span>
                  {count} <span className="text-neutral-600">({count > 0 ? pct : 0}%)</span>
                </span>
              </div>
              <div className="h-3 w-full border-2 border-black bg-[#f5f5f0]">
                <div
                  className={`h-full ${STATUS_COLORS[status].bar}`}
                  style={{ width: `${count > 0 ? Math.max(2, (count / safeTotal) * 100) : 0}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
