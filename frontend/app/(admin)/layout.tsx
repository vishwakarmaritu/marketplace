"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { RoleGuard } from "@/components/RoleGuard";
import { NotificationBell } from "@/components/NotificationBell";
import { RoleBadge } from "@/components/StatusBadge";

function AdminShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const { pushToast } = useToast();
  const router = useRouter();

  async function handleLogout() {
    await logout();
    pushToast("Signed out", "info");
    router.push("/");
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#f5f5f0]">
      <header className="sticky top-0 z-50 border-b-2 border-black bg-black text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 md:px-6">
          <div className="flex items-center gap-4">
            <Link href="/" className="font-mono text-2xl font-black tracking-tighter uppercase">
              BAZAAR<span className="ml-1 inline-block h-3 w-3 border-2 border-white bg-[#ffe500]" />
            </Link>
            <span className="border-2 border-[#ffe500] bg-[#ffe500] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest text-black">
              Admin Console
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-xs font-bold uppercase">
            <NotificationBell />
            {user && <RoleBadge role={user.role} />}
            <Link href="/account" className="border-2 border-white px-3 py-1.5 hover:bg-white hover:text-black">
              Account
            </Link>
            <Link href="/" className="border-2 border-white px-3 py-1.5 hover:bg-white hover:text-black">
              Storefront
            </Link>
            <Link href="/ops" className="border-2 border-white px-3 py-1.5 hover:bg-[#ffe500] hover:border-[#ffe500] hover:text-black">
              Ops
            </Link>
            <Link href="/dashboard" className="border-2 border-white px-3 py-1.5 hover:bg-[#ffe500] hover:border-[#ffe500] hover:text-black">
              Seller View
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="cursor-pointer border-2 border-[#ffe500] bg-[#ffe500] px-3 py-1.5 text-black hover:bg-white hover:border-white"
            >
              Logout
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 md:px-6">{children}</main>
    </div>
  );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <RoleGuard allowedRoles={["admin"]}>
      <AdminShell>{children}</AdminShell>
    </RoleGuard>
  );
}
