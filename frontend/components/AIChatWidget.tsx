"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { apiFetch, getErrorMessage } from "@/lib/api";
import type { AIChatMessage, AIChatReference, AIChatResponse, AIStatusResponse, Role } from "@/lib/types";

interface DisplayMessage extends AIChatMessage {
  id: number;
  references?: AIChatReference[];
  warning?: string;
}

const DEFAULT_PROMPTS: Record<Role | "guest", string[]> = {
  guest: [
    "What is in stock under $50?",
    "Show top-rated products",
    "How do checkout and tracking work?",
  ],
  buyer: [
    "What is in stock under $50?",
    "Show top-rated products",
    "Check my recent orders",
    "How do coupons and reviews work?",
  ],
  seller: [
    "Summarize my sales performance",
    "Which of my products are low on stock?",
    "Show my top-selling items",
    "List my active coupons",
  ],
  operations: [
    "Summarize pending orders",
    "Which items need restocking?",
    "Show orders ready to pack",
  ],
  admin: [
    "Give me a platform overview",
    "How many disputes are open?",
    "Show inventory and stock alerts",
    "Break down users by role",
  ],
};

let nextMsgId = 1;

export function AIChatWidget() {
  const pathname = usePathname();
  const { user } = useAuth();

  const [isOpen, setIsOpen] = useState(false);
  const [status, setStatus] = useState<AIStatusResponse | null>(null);
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[] | null>(null);

  const listEndRef = useRef<HTMLDivElement | null>(null);

  const userScopeKey = user ? `${user.id}:${user.role}` : "guest";
  const [prevUserScopeKey, setPrevUserScopeKey] = useState(userScopeKey);
  if (userScopeKey !== prevUserScopeKey) {
    setPrevUserScopeKey(userScopeKey);
    setMessages([]);
    setSuggestions(null);
    setInput("");
    setError(null);
    setSending(false);
  }

  useEffect(() => {
    if (!isOpen || status) return;
    let cancelled = false;
    async function fetchStatus() {
      try {
        const data = await apiFetch<AIStatusResponse>("/ai/status");
        if (!cancelled) setStatus(data);
      } catch {
        if (!cancelled) {
          setStatus({ enabled: true, mode: "local_fallback", provider: "local", model: "db-assistant" });
        }
      }
    }
    void fetchStatus();
    return () => {
      cancelled = true;
    };
  }, [isOpen, status]);

  useEffect(() => {
    if (isOpen) {
      listEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, sending, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen]);

  if (pathname === "/login" || pathname === "/signup") {
    return null;
  }

  const roleKey: Role | "guest" = user?.role ?? "guest";
  const promptChips = suggestions && suggestions.length > 0 ? suggestions : DEFAULT_PROMPTS[roleKey];

  async function sendMessage(rawText: string) {
    const trimmed = rawText.trim();
    if (!trimmed || sending) return;

    const historyPayload: AIChatMessage[] = messages.slice(-10).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const userMsg: DisplayMessage = {
      id: nextMsgId++,
      role: "user",
      content: trimmed,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setError(null);
    setSending(true);

    try {
      const data = await apiFetch<AIChatResponse>("/ai/chat", {
        method: "POST",
        body: {
          message: trimmed,
          history: historyPayload,
        },
      });

      if (data.suggested_prompts && data.suggested_prompts.length > 0) {
        setSuggestions(data.suggested_prompts);
      }

      if (!data.warning) {
        setStatus({
          enabled: true,
          mode: data.mode,
          provider: data.provider,
          model: data.model,
        });
      }

      const assistantMsg: DisplayMessage = {
        id: nextMsgId++,
        role: "assistant",
        content: data.reply,
        references: data.references,
        warning: data.warning,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      setError(getErrorMessage(err, "AI assistant request failed"));
    } finally {
      setSending(false);
    }
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void sendMessage(input);
  }

  function handleClear() {
    setMessages([]);
    setSuggestions(null);
    setError(null);
  }

  const modeLabel =
    status?.mode === "live" ? `LIVE: ${status.provider.toUpperCase()}` : "LOCAL DB MODE";

  return (
    <div className="fixed right-4 bottom-4 z-[90] flex flex-col items-end gap-3">
      {isOpen && (
        <section
          aria-label="BAZAAR AI Assistant"
          className="flex h-[min(34rem,calc(100vh-6rem))] w-[min(25rem,calc(100vw-2rem))] flex-col border-2 border-black bg-white shadow-[6px_6px_0_0_#000]"
        >
          <header className="flex items-center justify-between gap-2 border-b-2 border-black bg-black px-3 py-2.5 text-white">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-black uppercase tracking-wider">
                BAZAAR {"//"} AI
              </span>
              <span
                title={status ? `Model: ${status.model}` : "Checking assistant mode"}
                className={`border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider ${
                  status?.mode === "live"
                    ? "border-[#ffe500] bg-[#ffe500] text-black"
                    : "border-white text-white"
                }`}
              >
                {modeLabel}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="cursor-pointer border border-white px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase hover:bg-white hover:text-black"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close AI Assistant"
                className="cursor-pointer border border-[#ffe500] bg-[#ffe500] px-1.5 py-0.5 font-mono text-[10px] font-black text-black hover:border-white hover:bg-white"
              >
                X
              </button>
            </div>
          </header>

          <div className="border-b-2 border-black bg-[#f5f5f0] px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-neutral-700">
            Scope: <span className="text-black">{roleKey}</span> {"//"}{" "}
            {roleKey === "seller"
              ? "Your sales, stock & coupons"
              : roleKey === "operations"
                ? "Fulfillment & stock alerts"
                : roleKey === "admin"
                  ? "Platform overview & disputes"
                  : roleKey === "buyer"
                    ? "Catalog & your orders"
                    : "Public catalog & help"}
          </div>

          <div className="flex-1 overflow-y-auto bg-[#fafaf7] p-3">
            {messages.length === 0 ? (
              <div className="flex flex-col gap-3">
                <div className="border-2 border-black bg-white p-3 text-xs leading-relaxed">
                  <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                    Assistant Ready
                  </p>
                  <p className="mt-1">
                    Ask about products, prices, ratings, orders, coupons, or dashboard insights. Answers are grounded
                    directly in live marketplace data scoped to your role.
                  </p>
                </div>

                <div className="flex flex-col gap-1.5">
                  <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                    Quick Prompts
                  </p>
                  {promptChips.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={sending}
                      onClick={() => void sendMessage(prompt)}
                      className="cursor-pointer border-2 border-black bg-white px-3 py-2 text-left font-mono text-[11px] font-bold hover:bg-[#ffe500]"
                    >
                      → {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${msg.role === "user" ? "items-end" : "items-start"}`}
                  >
                    <span className="mb-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-neutral-500">
                      {msg.role === "user" ? "You" : "BAZAAR AI"}
                    </span>
                    <div
                      className={`max-w-[92%] whitespace-pre-wrap border-2 border-black px-3 py-2 text-xs leading-relaxed ${
                        msg.role === "user" ? "bg-[#ffe500] font-medium text-black" : "bg-white text-black"
                      }`}
                    >
                      {msg.content}
                      {msg.warning && (
                        <p className="mt-2 border-t border-black pt-1.5 font-mono text-[9px] uppercase text-neutral-600">
                          {msg.warning}
                        </p>
                      )}
                      {msg.references && msg.references.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5 border-t border-black pt-2">
                          {msg.references.map((ref) => (
                            <Link
                              key={`${ref.type}-${ref.id}`}
                              href={ref.type === "product" ? `/product/${ref.id}` : `/orders/${ref.id}`}
                              onClick={() => setIsOpen(false)}
                              className="border border-black bg-[#f5f5f0] px-1.5 py-0.5 font-mono text-[10px] font-bold hover:bg-[#ffe500]"
                            >
                              {ref.type === "product" ? "ITEM" : "ORD"}: {ref.label}
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}

                {sending && (
                  <div className="self-start border-2 border-black bg-white px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-widest">
                    Thinking...
                  </div>
                )}
              </div>
            )}

            {error && (
              <div className="mt-3 border-2 border-[#b91c1c] bg-[#fef2f2] px-3 py-2 font-mono text-[11px] font-bold text-[#b91c1c]">
                {error}
              </div>
            )}

            <div ref={listEndRef} />
          </div>

          <form onSubmit={handleSubmit} className="flex border-t-2 border-black bg-white">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={1000}
              disabled={sending}
              placeholder="Ask the marketplace assistant..."
              aria-label="Ask the marketplace AI assistant"
              className="flex-1 bg-white px-3 py-2.5 text-xs outline-none focus:bg-[#fffef0]"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="cursor-pointer border-l-2 border-black bg-[#ffe500] px-4 py-2.5 font-mono text-xs font-black uppercase tracking-wider text-black hover:bg-black hover:text-[#ffe500] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Send
            </button>
          </form>
        </section>
      )}

      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        className="cursor-pointer border-2 border-black bg-[#ffe500] px-4 py-2.5 font-mono text-xs font-black uppercase tracking-widest text-black shadow-[4px_4px_0_0_#000] transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-black hover:text-[#ffe500]"
        aria-expanded={isOpen}
      >
        {isOpen ? "Close AI [X]" : "Ask AI [*]"}
      </button>
    </div>
  );
}
