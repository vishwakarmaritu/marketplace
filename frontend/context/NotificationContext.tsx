"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { apiFetch } from "@/lib/api";
import type { NotificationItem, NotificationsResponse } from "@/lib/types";

interface NotificationContextValue {
  items: NotificationItem[];
  unreadCount: number;
  connected: boolean;
  refresh: () => Promise<void>;
  markRead: (id: number) => Promise<void>;
  markAllRead: () => Promise<void>;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

function resolveWSUrl(): string | null {
  if (typeof window === "undefined") return null;
  const configured = process.env.NEXT_PUBLIC_WS_ORIGIN?.trim().replace(/\/$/, "");
  if (configured) {
    return `${configured}/api/ws/notifications`;
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  if (
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") &&
    window.location.port === "3000"
  ) {
    return `${proto}//${window.location.hostname}:8080/api/ws/notifications`;
  }
  return `${proto}//${window.location.host}/api/ws/notifications`;
}

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { pushToast } = useToast();

  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [connected, setConnected] = useState(false);

  const activeUserId = user?.id ?? null;
  const [prevUserId, setPrevUserId] = useState<number | null>(activeUserId);
  if (activeUserId !== prevUserId) {
    setPrevUserId(activeUserId);
    setItems([]);
    setUnreadCount(0);
    setConnected(false);
  }

  const wsRef = useRef<WebSocket | null>(null);
  const retryRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    if (!user) {
      setItems([]);
      setUnreadCount(0);
      return;
    }
    try {
      const data = await apiFetch<NotificationsResponse>("/notifications");
      setItems(data.items || []);
      setUnreadCount(data.unread_count || 0);
    } catch {
      // Keep UI usable if notification API is temporarily unreachable.
    }
  }, [user]);

  useEffect(() => {
    if (!activeUserId) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    void apiFetch<NotificationsResponse>("/notifications")
      .then((data) => {
        if (!cancelled) {
          setItems(data.items || []);
          setUnreadCount(data.unread_count || 0);
        }
      })
      .catch(() => {
        // Non-critical initial fetch.
      });

    function connect() {
      if (cancelled) return;
      const wsUrl = resolveWSUrl();
      if (!wsUrl) return;
      try {
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (cancelled) {
            ws.close();
            return;
          }
          retryRef.current = 0;
          setConnected(true);
        };

        ws.onmessage = (event) => {
          if (cancelled) return;
          try {
            const parsed = JSON.parse(event.data as string) as {
              event?: string;
              notification?: NotificationItem;
            };
            if (parsed.event === "notification" && parsed.notification) {
              const incoming = parsed.notification;
              let isNew = false;
              setItems((prev) => {
                if (prev.some((n) => n.id === incoming.id)) return prev;
                isNew = true;
                return [incoming, ...prev].slice(0, 30);
              });
              if (isNew && !incoming.is_read) {
                setUnreadCount((c) => c + 1);
              }
              if (isNew) {
                pushToast(`${incoming.title} — ${incoming.body}`, "info");
              }
            }
          } catch {
            // Ignore malformed WS frame.
          }
        };

        ws.onerror = () => {
          ws.close();
        };

        ws.onclose = () => {
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          if (cancelled) return;
          setConnected(false);
          const delay = Math.min(30000, 3000 * Math.pow(2, retryRef.current));
          retryRef.current += 1;
          reconnectTimerRef.current = window.setTimeout(connect, delay);
        };
      } catch {
        setConnected(false);
      }
    }

    connect();

    const pollInterval = window.setInterval(() => {
      const wsOpen = wsRef.current?.readyState === WebSocket.OPEN;
      if (!cancelled && !wsOpen) {
        void apiFetch<NotificationsResponse>("/notifications")
          .then((data) => {
            if (!cancelled) {
              setItems(data.items || []);
              setUnreadCount(data.unread_count || 0);
            }
          })
          .catch(() => {});
      }
    }, 30000);

    return () => {
      cancelled = true;
      window.clearInterval(pollInterval);
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setConnected(false);
    };
  }, [activeUserId, pushToast]);

  const markRead = useCallback(async (id: number) => {
    try {
      await apiFetch(`/notifications/${id}/read`, { method: "PATCH" });
      let wasUnread = false;
      setItems((prev) =>
        prev.map((item) => {
          if (item.id === id) {
            if (!item.is_read) wasUnread = true;
            return { ...item, is_read: true };
          }
          return item;
        })
      );
      if (wasUnread) {
        setUnreadCount((c) => Math.max(0, c - 1));
      }
    } catch {
      // Ignore transient error.
    }
  }, []);

  const markAllRead = useCallback(async () => {
    try {
      await apiFetch("/notifications/read-all", { method: "POST" });
      setItems((prev) => prev.map((item) => ({ ...item, is_read: true })));
      setUnreadCount(0);
    } catch {
      // Ignore transient error.
    }
  }, []);

  return (
    <NotificationContext.Provider
      value={{
        items: user ? items : [],
        unreadCount: user ? unreadCount : 0,
        connected: user ? connected : false,
        refresh,
        markRead,
        markAllRead,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications(): NotificationContextValue {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error("useNotifications must be used within NotificationProvider");
  }
  return ctx;
}
