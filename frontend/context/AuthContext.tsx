"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import type { CartPayload, Role, User, WishlistPayload } from "@/lib/types";

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  cartCount: number;
  wishlistIds: number[];
  wishlistCount: number;
  login: (email: string, password: string) => Promise<User>;
  signup: (payload: { name: string; email: string; password: string; role: Extract<Role, "buyer" | "seller"> }) => Promise<User>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<User | null>;
  refreshCartCount: (currentUser?: User | null) => Promise<void>;
  refreshWishlist: (currentUser?: User | null) => Promise<void>;
  syncWishlistFromPayload: (payload: WishlistPayload) => void;
  toggleWishlist: (productId: number) => Promise<boolean>;
  setCartCount: (count: number) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [cartCount, setCartCount] = useState(0);
  const [wishlistIds, setWishlistIds] = useState<number[]>([]);
  const [wishlistCount, setWishlistCount] = useState(0);

  const syncWishlistFromPayload = useCallback((payload: WishlistPayload) => {
    setWishlistIds(payload.product_ids || []);
    setWishlistCount(payload.count ?? (payload.items || []).length);
  }, []);

  const refreshWishlist = useCallback(async (targetUser?: User | null) => {
    const active = targetUser === undefined ? user : targetUser;
    if (!active || active.role !== "buyer") {
      setWishlistIds([]);
      setWishlistCount(0);
      return;
    }
    try {
      const data = await apiFetch<WishlistPayload>("/wishlist");
      syncWishlistFromPayload(data);
    } catch {
      setWishlistIds([]);
      setWishlistCount(0);
    }
  }, [user, syncWishlistFromPayload]);

  const toggleWishlist = useCallback(async (productId: number): Promise<boolean> => {
    const currentlySaved = wishlistIds.includes(productId);
    if (currentlySaved) {
      const data = await apiFetch<WishlistPayload>(`/wishlist/${productId}`, { method: "DELETE" });
      syncWishlistFromPayload(data);
      return false;
    }
    const data = await apiFetch<WishlistPayload>("/wishlist", {
      method: "POST",
      body: { product_id: productId },
    });
    syncWishlistFromPayload(data);
    return true;
  }, [wishlistIds, syncWishlistFromPayload]);

  const refreshCartCount = useCallback(async (targetUser?: User | null) => {
    const active = targetUser === undefined ? user : targetUser;
    if (!active || active.role !== "buyer") {
      setCartCount(0);
      return;
    }
    try {
      const cart = await apiFetch<CartPayload>("/cart");
      const totalQty = (cart.items || []).reduce((sum, item) => sum + item.quantity, 0);
      setCartCount(totalQty);
    } catch {
      setCartCount(0);
    }
  }, [user]);

  const refreshUser = useCallback(async (): Promise<User | null> => {
    try {
      const data = await apiFetch<{ user: User }>("/auth/me");
      setUser(data.user);
      if (data.user.role === "buyer") {
        await Promise.all([
          apiFetch<CartPayload>("/cart")
            .then((cart) => setCartCount((cart.items || []).reduce((sum, item) => sum + item.quantity, 0)))
            .catch(() => setCartCount(0)),
          apiFetch<WishlistPayload>("/wishlist")
            .then((wl) => syncWishlistFromPayload(wl))
            .catch(() => {
              setWishlistIds([]);
              setWishlistCount(0);
            }),
        ]);
      } else {
        setCartCount(0);
        setWishlistIds([]);
        setWishlistCount(0);
      }
      return data.user;
    } catch {
      setUser(null);
      setCartCount(0);
      setWishlistIds([]);
      setWishlistCount(0);
      return null;
    }
  }, [syncWishlistFromPayload]);

  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      try {
        const data = await apiFetch<{ user: User }>("/auth/me");
        if (cancelled) return;
        setUser(data.user);
        if (data.user.role === "buyer") {
          try {
            const [cart, wl] = await Promise.all([
              apiFetch<CartPayload>("/cart").catch(() => null),
              apiFetch<WishlistPayload>("/wishlist").catch(() => null),
            ]);
            if (!cancelled) {
              setCartCount(cart ? (cart.items || []).reduce((sum, item) => sum + item.quantity, 0) : 0);
              if (wl) {
                syncWishlistFromPayload(wl);
              } else {
                setWishlistIds([]);
                setWishlistCount(0);
              }
            }
          } catch {
            if (!cancelled) {
              setCartCount(0);
              setWishlistIds([]);
              setWishlistCount(0);
            }
          }
        }
      } catch {
        if (!cancelled) {
          setUser(null);
          setCartCount(0);
          setWishlistIds([]);
          setWishlistCount(0);
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [syncWishlistFromPayload]);

  const login = useCallback(async (email: string, password: string): Promise<User> => {
    const data = await apiFetch<{ user: User }>("/auth/login", {
      method: "POST",
      body: { email, password },
    });
    setUser(data.user);
    if (data.user.role === "buyer") {
      const [cart, wl] = await Promise.all([
        apiFetch<CartPayload>("/cart").catch(() => null),
        apiFetch<WishlistPayload>("/wishlist").catch(() => null),
      ]);
      setCartCount(cart ? (cart.items || []).reduce((sum, item) => sum + item.quantity, 0) : 0);
      if (wl) {
        syncWishlistFromPayload(wl);
      } else {
        setWishlistIds([]);
        setWishlistCount(0);
      }
    } else {
      setCartCount(0);
      setWishlistIds([]);
      setWishlistCount(0);
    }
    return data.user;
  }, [syncWishlistFromPayload]);

  const signup = useCallback(
    async (payload: {
      name: string;
      email: string;
      password: string;
      role: Extract<Role, "buyer" | "seller">;
    }): Promise<User> => {
      const data = await apiFetch<{ user: User }>("/auth/signup", {
        method: "POST",
        body: payload,
      });
      return data.user;
    },
    []
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await apiFetch("/auth/logout", { method: "POST" });
    } finally {
      setUser(null);
      setCartCount(0);
      setWishlistIds([]);
      setWishlistCount(0);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        cartCount,
        wishlistIds,
        wishlistCount,
        login,
        signup,
        logout,
        refreshUser,
        refreshCartCount,
        refreshWishlist,
        syncWishlistFromPayload,
        toggleWishlist,
        setCartCount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}
