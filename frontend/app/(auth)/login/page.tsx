"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { getErrorMessage } from "@/lib/api";
import { isSafeRelativePath, roleHomePath } from "@/lib/format";

function LoginForm() {
  const { login } = useAuth();
  const { pushToast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await login(email.trim(), password);
      pushToast(`Signed in as ${user.name} (${user.role})`, "success");
      const next = searchParams.get("next");
      if (isSafeRelativePath(next)) {
        router.push(next);
      } else {
        router.push(roleHomePath(user.role));
      }
    } catch (err) {
      setError(getErrorMessage(err, "Invalid email or password"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="brut-card-shadow w-full max-w-md bg-white p-8">
      <div className="mb-6 border-b-2 border-black pb-4">
        <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest">
          Auth // 01
        </p>
        <h1 className="text-3xl font-black uppercase tracking-tight">Sign In</h1>
        <p className="mt-1 text-sm text-neutral-600">Access your buyer, seller, operations, or admin workspace.</p>
      </div>

      {error && (
        <div className="mb-5 border-2 border-[#b91c1c] bg-[#fef2f2] px-4 py-3 font-mono text-xs font-bold text-[#b91c1c]">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div>
          <label htmlFor="email" className="brut-label">
            Email Address
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="brut-input"
          />
        </div>

        <div>
          <label htmlFor="password" className="brut-label">
            Password
          </label>
          <input
            id="password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="brut-input"
          />
        </div>

        <button type="submit" disabled={submitting} className="brut-btn brut-btn-primary mt-2 w-full py-3">
          {submitting ? "Signing In..." : "Sign In →"}
        </button>
      </form>

      <div className="mt-6 border-t-2 border-black pt-4 text-center font-mono text-xs">
        No account yet?{" "}
        <Link href="/signup" className="font-bold uppercase underline underline-offset-4 hover:bg-[#ffe500]">
          Create Account
        </Link>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="brut-card-shadow px-8 py-6 font-mono text-xs font-bold uppercase tracking-widest">
          Loading...
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
