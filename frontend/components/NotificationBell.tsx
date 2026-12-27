"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useNotifications } from "@/context/NotificationContext";
import { useAuth } from "@/context/AuthContext";
import { formatDateTime } from "@/lib/format";

export function NotificationBell() {
  const { user } = useAuth();
  const { items, unreadCount, connected, markRead, markAllRead, refresh } = useNotifications();
  const [open, setOpen] = useState(false);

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
        className={`cursor-pointer border-2 border-black px-2.5 py-1.5 font-mono text-xs font-bold uppercase tracking-wider ${
          unreadCount > 0 ? "bg-[#ffe500] text-black" : "bg-white text-black hover:bg-[#f5f5f0]"
        }`}
        aria-label={`Notifications (${unreadCount} unread)`}
      >
        Bell [{unreadCount}]
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] border-2 border-black bg-white text-black shadow-[4px_4px_0_0_#000] sm:w-96">
            <div className="flex items-center justify-between border-b-2 border-black bg-[#f5f5f0] px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] font-bold uppercase tracking-widest">Notifications</span>
                <span
                  className={`border border-black px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${
                    connected ? "bg-[#ffe500] text-black" : "bg-white text-neutral-600"
                  }`}
                >
                  {connected ? "WS Live" : "Polling"}
                </span>
              </div>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllRead()}
                  className="cursor-pointer font-mono text-[10px] font-bold uppercase underline underline-offset-2 hover:bg-[#ffe500]"
                >
                  Mark All Read
                </button>
              )}
            </div>

            <div className="max-h-96 overflow-y-auto">
              {items.length === 0 ? (
                <p className="p-6 text-center font-mono text-xs uppercase text-neutral-500">No notifications yet.</p>
              ) : (
                <ul className="divide-y-2 divide-black">
                  {items.map((item) => {
                    const inner = (
                      <div className="flex flex-col gap-1">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-black uppercase tracking-tight">{item.title}</span>
                          {!item.is_read && (
                            <span className="shrink-0 border border-black bg-black px-1 font-mono text-[9px] font-bold uppercase text-[#ffe500]">
                              New
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-neutral-700 normal-case font-normal">{item.body}</p>
                        <span className="font-mono text-[10px] text-neutral-500">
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
