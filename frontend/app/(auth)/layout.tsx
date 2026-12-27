import React from "react";
import Link from "next/link";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-[#f5f5f0]">
      <header className="border-b-2 border-black bg-white px-6 py-4">
        <div className="mx-auto flex max-w-6xl items-center justify-between">
          <Link href="/" className="font-mono text-2xl font-black tracking-tighter uppercase">
            BAZAAR<span className="ml-1 inline-block h-3 w-3 border-2 border-black bg-[#ffe500]" />
          </Link>
          <Link href="/" className="font-mono text-xs font-bold uppercase tracking-wider underline-offset-4 hover:underline">
            ← Back to Catalog
          </Link>
        </div>
      </header>
      <main className="flex flex-1 items-center justify-center p-6">{children}</main>
      <footer className="border-t-2 border-black bg-white px-6 py-4 text-center font-mono text-[11px] uppercase tracking-widest text-neutral-600">
        BAZAAR // Multi-Vendor Marketplace
      </footer>
    </div>
  );
}
