"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { roleHomePath } from "@/lib/format";
import type { Role } from "@/lib/types";

interface RoleGuardProps {
  allowedRoles: Role[];
  children: React.ReactNode;
}

export function RoleGuard({ allowedRoles, children }: RoleGuardProps) {
  const { user, isLoading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!isLoading && !user) {
      const nextParam = encodeURIComponent(pathname || "/");
      router.replace(`/login?next=${nextParam}`);
    }
  }, [isLoading, user, pathname, router]);

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-8">
        <div className="brut-card-shadow px-8 py-6 font-mono text-xs font-bold uppercase tracking-widest">
          Checking access...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-8">
        <div className="brut-card-shadow px-8 py-6 font-mono text-xs font-bold uppercase tracking-widest">
          Redirecting to sign in...
        </div>
      </div>
    );
  }

  if (!allowedRoles.includes(user.role)) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <div className="brut-card-shadow p-8">
          <p className="mb-2 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider">
            Restricted Access
          </p>
          <h1 className="mb-3 text-2xl font-black uppercase tracking-tight">You Don&apos;t Have Access</h1>
          <p className="mb-6 text-sm text-neutral-700">
            Your account role (<span className="font-mono font-bold uppercase">{user.role}</span>) does not have
            permission to view this workspace.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href={roleHomePath(user.role)} className="brut-btn brut-btn-primary">
              Go to my workspace
            </Link>
            <Link href="/" className="brut-btn brut-btn-secondary">
              Storefront
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
