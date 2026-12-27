"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { getErrorMessage } from "@/lib/api";
import { roleHomePath } from "@/lib/format";

export default function SignupPage() {
  const { signup, login } = useAuth();
  const { pushToast } = useToast();
  const router = useRouter();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"buyer" | "seller">("buyer");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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
      router.push(roleHomePath(user.role));
    } catch (err) {
      setError(getErrorMessage(err, "Unable to create account"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="brut-card-shadow w-full max-w-md bg-white p-8">
      <div className="mb-6 border-b-2 border-black pb-4">
        <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest">
          Auth // 02
        </p>
        <h1 className="text-3xl font-black uppercase tracking-tight">Create Account</h1>
        <p className="mt-1 text-sm text-neutral-600">
          Register as a buyer or seller. Operations and admin accounts are provisioned via CLI.
        </p>
      </div>

      {error && (
        <div className="mb-5 border-2 border-[#b91c1c] bg-[#fef2f2] px-4 py-3 font-mono text-xs font-bold text-[#b91c1c]">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div>
          <span className="brut-label">Account Role</span>
          <div className="grid grid-cols-2 gap-2">
            {(["buyer", "seller"] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setRole(option)}
                className={`cursor-pointer border-2 border-black px-3 py-2.5 font-mono text-xs font-bold uppercase tracking-wider ${
                  role === option ? "bg-[#ffe500] text-black shadow-[3px_3px_0_0_#000]" : "bg-white text-black hover:bg-[#f5f5f0]"
                }`}
              >
                {option === "buyer" ? "Buyer // Shop" : "Seller // Sell"}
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
          <label htmlFor="password" className="brut-label">
            Password (Min 8 chars)
          </label>
          <input
            id="password"
            type="password"
            required
            minLength={8}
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
        <Link href="/login" className="font-bold uppercase underline underline-offset-4 hover:bg-[#ffe500]">
          Sign In
        </Link>
      </div>
    </div>
  );
}
