"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { getErrorMessage } from "@/lib/api";
import { isSafeRelativePath, roleHomePath } from "@/lib/format";

function SignupForm() {
  const { signup, login } = useAuth();
  const { pushToast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<"buyer" | "seller">(
    searchParams.get("role") === "seller" ? "seller" : "buyer"
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const next = searchParams.get("next");
  const loginHref = isSafeRelativePath(next)
    ? `/login?next=${encodeURIComponent(next)}`
    : "/login";

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }

    setSubmitting(true);
    try {
      await signup({ name: name.trim(), email: email.trim(), password, role });
      const user = await login(email.trim(), password);
      pushToast(`Account created. Welcome, ${user.name}!`, "success");
      if (isSafeRelativePath(next) && user.role === "buyer") {
        router.push(next);
      } else {
        router.push(roleHomePath(user.role));
      }
    } catch (err) {
      setError(getErrorMessage(err, "Unable to create account"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="brut-card-shadow w-full max-w-md bg-white p-8">
      <div className="mb-6 border-b-2 border-black pb-4">
        <h1 className="text-3xl font-black uppercase tracking-tight">Create Account</h1>
        <p className="mt-1 text-sm text-neutral-700">Shop as a buyer or list products as an independent seller.</p>
      </div>

      {error && (
        <div role="alert" className="mb-5 border-2 border-[#b91c1c] bg-[#fef2f2] px-4 py-3 text-xs font-bold text-[#b91c1c]">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div>
          <span className="brut-label">I want to</span>
          <div className="grid grid-cols-2 gap-2">
            {(["buyer", "seller"] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setRole(option)}
                aria-pressed={role === option}
                className={`cursor-pointer border-2 border-black px-3 py-2.5 text-left ${
                  role === option ? "bg-[#ffe500] text-black shadow-[3px_3px_0_0_#000]" : "bg-white text-black hover:bg-[#f5f5f0]"
                }`}
              >
                <span className="block font-mono text-xs font-bold uppercase tracking-wider">
                  {option === "buyer" ? "Buyer" : "Seller"}
                </span>
                <span className="mt-0.5 block text-xs text-neutral-700">
                  {option === "buyer" ? "Buy products" : "Sell your products"}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="name" className="brut-label">
            Full Name
          </label>
          <input
            id="name"
            type="text"
            required
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Alex Rivera"
            className="brut-input"
          />
        </div>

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
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label htmlFor="password" className="brut-label mb-0">
              Password (Min 8 chars)
            </label>
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="cursor-pointer font-mono text-[11px] font-bold uppercase underline underline-offset-2 hover:bg-[#ffe500]"
            >
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>
          <input
            id="password"
            type={showPassword ? "text" : "password"}
            required
            minLength={8}
            maxLength={72}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 8 characters"
            className="brut-input"
          />
        </div>

        <button type="submit" disabled={submitting} className="brut-btn brut-btn-primary mt-2 w-full py-3">
          {submitting ? "Creating Account..." : "Create Account →"}
        </button>
      </form>

      <div className="mt-6 border-t-2 border-black pt-4 text-center font-mono text-xs">
        Already registered?{" "}
        <Link href={loginHref} className="font-bold uppercase underline underline-offset-4 hover:bg-[#ffe500]">
          Sign In
        </Link>
      </div>
    </div>
  );
}

export default function SignupPage() {
  return (
    <Suspense
      fallback={
        <div className="brut-card-shadow px-8 py-6 font-mono text-xs font-bold uppercase tracking-widest">
          Loading...
        </div>
      }
    >
      <SignupForm />
    </Suspense>
  );
}
