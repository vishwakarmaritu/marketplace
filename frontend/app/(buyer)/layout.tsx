"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { NotificationBell } from "@/components/NotificationBell";
import { roleHomePath } from "@/lib/format";

export default function BuyerLayout({ children }: { children: React.ReactNode }) {
  const { user, cartCount, wishlistCount, logout, isLoading } = useAuth();
  const { pushToast } = useToast();
  const router = useRouter();
  const [navSearch, setNavSearch] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  function handleSearch(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMobileMenuOpen(false);
    const trimmed = navSearch.trim();
    if (trimmed) {
      router.push(`/?search=${encodeURIComponent(trimmed)}`);
    } else {
      router.push("/");
    }
  }

  async function handleLogout() {
    setMobileMenuOpen(false);
    await logout();
    pushToast("Signed out", "info");
    router.push("/");
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#f5f5f0]">
      <header className="sticky top-0 z-50 border-b-2 border-black bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 md:px-6">
          <div className="flex items-center gap-6">
            <Link href="/" className="font-mono text-2xl font-black tracking-tighter uppercase">
              BAZAAR<span className="ml-1 inline-block h-3 w-3 border-2 border-black bg-[#ffe500]" />
            </Link>
            <nav className="hidden items-center gap-4 font-mono text-xs font-bold uppercase tracking-wider md:flex">
              <Link href="/" className="underline-offset-4 hover:bg-[#ffe500] hover:underline px-1 py-0.5">
                Catalog
              </Link>
              {user?.role === "buyer" && (
                <>
                  <Link href="/orders" className="underline-offset-4 hover:bg-[#ffe500] hover:underline px-1 py-0.5">
                    Orders
                  </Link>
                  <Link href="/wishlist" className="underline-offset-4 hover:bg-[#ffe500] hover:underline px-1 py-0.5">
                    Wishlist [{wishlistCount}]
                  </Link>
                  <Link href="/account" className="underline-offset-4 hover:bg-[#ffe500] hover:underline px-1 py-0.5">
                    Account
                  </Link>
                </>
              )}
              {user && user.role !== "buyer" && (
                <Link
                  href={roleHomePath(user.role)}
                  className="border-2 border-black bg-[#ffe500] px-2 py-0.5 hover:bg-black hover:text-[#ffe500]"
                >
                  {user.role === "seller" ? "Seller Portal" : user.role === "operations" ? "Ops Queue" : "Admin Console"}
                </Link>
              )}
            </nav>
          </div>

          <form onSubmit={handleSearch} className="order-3 flex w-full max-w-md flex-1 md:order-2 md:mx-4">
            <input
              type="text"
              value={navSearch}
              onChange={(e) => setNavSearch(e.target.value)}
              placeholder="Search products..."
              aria-label="Search marketplace products"
              className="w-full border-2 border-black bg-[#f5f5f0] px-3 py-1.5 font-mono text-xs outline-none focus:bg-[#fffef0]"
            />
            <button
              type="submit"
              className="cursor-pointer border-y-2 border-r-2 border-black bg-black px-3 py-1.5 font-mono text-xs font-bold uppercase tracking-wider text-white hover:bg-[#ffe500] hover:text-black"
            >
              Find
            </button>
          </form>

          <div className="order-2 flex items-center gap-2 font-mono text-xs font-bold uppercase md:order-3">
            {(!user || user.role === "buyer") && (
              <Link
                href="/cart"
                className="border-2 border-black bg-white px-3 py-1.5 tracking-wider hover:bg-[#ffe500]"
              >
                Cart [{cartCount}]
              </Link>
            )}

            {isLoading ? (
              <span className="border-2 border-black px-3 py-1.5 text-neutral-600">...</span>
            ) : user ? (
              <div className="flex items-center gap-2">
                <NotificationBell />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen((open) => !open)}
                  aria-expanded={mobileMenuOpen}
                  aria-label="Toggle navigation menu"
                  className="cursor-pointer border-2 border-black bg-white px-2.5 py-1.5 hover:bg-[#ffe500] md:hidden"
                >
                  {mobileMenuOpen ? "Close" : "Menu"}
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="hidden cursor-pointer border-2 border-black bg-black px-3 py-1.5 tracking-wider text-white hover:bg-[#ffe500] hover:text-black md:inline-flex"
                >
                  Logout
                </button>
              </div>
            ) : (
              <>
                <Link href="/login" className="border-2 border-black bg-white px-3 py-1.5 tracking-wider hover:bg-[#f5f5f0]">
                  Login
                </Link>
                <Link
                  href="/signup"
                  className="border-2 border-black bg-black px-3 py-1.5 tracking-wider text-white hover:bg-[#ffe500] hover:text-black"
                >
                  Sign Up
                </Link>
              </>
            )}
          </div>
        </div>

        {user && mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="flex flex-col gap-2 border-t-2 border-black bg-[#fafaf7] px-4 py-3 font-mono text-xs font-bold uppercase tracking-wider md:hidden"
          >
            <Link href="/" onClick={() => setMobileMenuOpen(false)} className="border-2 border-black bg-white px-3 py-2">
              Catalog
            </Link>
            {user.role === "buyer" ? (
              <>
                <Link href="/orders" onClick={() => setMobileMenuOpen(false)} className="border-2 border-black bg-white px-3 py-2">
                  Orders
                </Link>
                <Link href="/wishlist" onClick={() => setMobileMenuOpen(false)} className="border-2 border-black bg-white px-3 py-2">
                  Wishlist [{wishlistCount}]
                </Link>
                <Link href="/account" onClick={() => setMobileMenuOpen(false)} className="border-2 border-black bg-white px-3 py-2">
                  Account
                </Link>
              </>
            ) : (
              <Link
                href={roleHomePath(user.role)}
                onClick={() => setMobileMenuOpen(false)}
                className="border-2 border-black bg-[#ffe500] px-3 py-2"
              >
                {user.role === "seller" ? "Seller Portal" : user.role === "operations" ? "Ops Queue" : "Admin Console"}
              </Link>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="cursor-pointer border-2 border-black bg-black px-3 py-2 text-left text-white"
            >
              Logout
            </button>
          </nav>
        )}
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 md:px-6">{children}</main>

      <footer className="mt-auto border-t-2 border-black bg-white px-6 py-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 font-mono text-[11px] uppercase tracking-widest text-neutral-600">
          <span>BAZAAR // Multi-Vendor Marketplace</span>
          <span>Built with Next.js + Go + PostgreSQL</span>
        </div>
      </footer>
    </div>
  );
}
