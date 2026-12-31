"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useNotifications } from "@/context/NotificationContext";
import { useAuth } from "@/context/AuthContext";
import { formatDateTime } from "@/lib/format";

export function NotificationBell() {
  const { user } = useAuth();
  const { items, unreadCount, connected, markRead, markAllRead, refresh } = useNotifications();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!user) return null;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void refresh();
        }}
        aria-expanded={open}
        aria-haspopup="menu"
        className={`relative inline-flex cursor-pointer items-center justify-center border-2 border-black px-2.5 py-1.5 font-mono text-xs font-bold ${
          unreadCount > 0 ? "bg-[#ffe500] text-black" : "bg-white text-black hover:bg-[#f5f5f0]"
        }`}
        aria-label={`Notifications (${unreadCount} unread)`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="h-4 w-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="square"
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unreadCount > 0 && (
          <span className="ml-1.5 inline-flex min-w-[1.25rem] items-center justify-center border border-black bg-black px-1 font-mono text-[11px] font-bold leading-tight text-[#ffe500]">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            role="region"
            aria-label="Notifications"
            className="fixed top-16 right-4 z-50 w-[min(22rem,calc(100vw-2rem))] border-2 border-black bg-white text-black shadow-[4px_4px_0_0_#000] sm:absolute sm:top-auto sm:right-0 sm:mt-2 sm:w-96"
          >
            <div className="flex items-center justify-between border-b-2 border-black bg-[#f5f5f0] px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] font-bold uppercase tracking-wider">Notifications</span>
                {connected ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-neutral-700">
                    <span className="inline-block h-2 w-2 rounded-full bg-black" aria-hidden="true" />
                    Live
                  </span>
                ) : (
                  <span className="font-mono text-[11px] font-semibold text-neutral-600">Reconnecting…</span>
                )}
              </div>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllRead()}
                  className="cursor-pointer font-mono text-[11px] font-bold uppercase underline underline-offset-2 hover:bg-[#ffe500]"
                >
                  Mark All Read
                </button>
              )}
            </div>

            <div className="max-h-96 overflow-y-auto">
              {items.length === 0 ? (
                <p className="p-6 text-center text-xs text-neutral-600">You&apos;re all caught up — no notifications yet.</p>
              ) : (
                <ul className="divide-y-2 divide-black">
                  {items.map((item) => {
                    const inner = (
                      <div className="flex flex-col gap-1">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-black tracking-tight">{item.title}</span>
                          {!item.is_read && (
                            <span className="shrink-0 border border-black bg-black px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[#ffe500]">
                              New
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-normal text-neutral-700 normal-case">{item.body}</p>
                        <span className="font-mono text-[11px] text-neutral-600">
                          {formatDateTime(item.created_at)}
                        </span>
                      </div>
                    );
                    return (
                      <li key={item.id} className={item.is_read ? "bg-white" : "bg-[#fffef0]"}>
                        {item.link ? (
                          <Link
                            href={item.link}
                            onClick={() => {
                              if (!item.is_read) void markRead(item.id);
                              setOpen(false);
                            }}
                            className="block px-4 py-3 hover:bg-[#f5f5f0]"
                          >
                            {inner}
                          </Link>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (!item.is_read) void markRead(item.id);
                            }}
                            className="block w-full cursor-pointer px-4 py-3 text-left hover:bg-[#f5f5f0]"
                          >
                            {inner}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
