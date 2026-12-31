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
  const triggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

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
    inputRef.current?.focus();
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsOpen(false);
        triggerBtnRef.current?.focus();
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
      setMessages((prev) => prev.filter((m) => m.id !== userMsg.id));
      setInput(trimmed);
      setError(getErrorMessage(err, "Unable to reach the assistant right now."));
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

  const isCartPage = pathname === "/cart";
  const helperScope =
    roleKey === "seller"
      ? "Ask about your sales, stock, and active offers"
      : roleKey === "operations"
        ? "Ask about fulfillment queues and stock alerts"
        : roleKey === "admin"
          ? "Ask about platform metrics, orders, and disputes"
          : roleKey === "buyer"
            ? "Ask about products, coupons, and your orders"
            : "Ask about products, pricing, and shopping help";

  return (
    <div
      className={`fixed right-4 z-[90] flex flex-col items-end gap-3 ${
        isCartPage ? "bottom-20 md:bottom-4" : "bottom-4"
      }`}
    >
      {isOpen && (
        <section
          role="dialog"
          aria-modal="false"
          aria-label="Bazaar Assistant"
          className="flex h-[min(34rem,calc(100vh-7rem))] w-[min(25rem,calc(100vw-2rem))] flex-col border-2 border-black bg-white shadow-[6px_6px_0_0_#000]"
        >
          <header className="flex items-center justify-between gap-2 border-b-2 border-black bg-black px-3 py-2.5 text-white">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-black uppercase tracking-wider">
                Bazaar Assistant
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="cursor-pointer border border-white px-2 py-0.5 font-mono text-[11px] font-bold uppercase hover:bg-white hover:text-black"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  triggerBtnRef.current?.focus();
                }}
                aria-label="Close assistant"
                className="cursor-pointer border border-[#ffe500] bg-[#ffe500] px-2 py-0.5 font-mono text-[11px] font-black text-black hover:border-white hover:bg-white"
              >
                ×
              </button>
            </div>
          </header>

          <div className="border-b-2 border-black bg-[#f5f5f0] px-3 py-1.5 text-xs font-medium text-neutral-700">
            {helperScope}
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
                    <span className="mb-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-neutral-600">
                      {msg.role === "user" ? "You" : "Assistant"}
                    </span>
                    <div
                      className={`max-w-[92%] whitespace-pre-wrap border-2 border-black px-3 py-2 text-xs leading-relaxed ${
                        msg.role === "user" ? "bg-[#ffe500] font-medium text-black" : "bg-white text-black"
                      }`}
                    >
                      {msg.content}
                      {msg.warning && (
                        <p className="mt-2 border-t border-black pt-1.5 text-[11px] text-neutral-600">
                          Showing instant catalog lookup while the live assistant is unavailable.
                        </p>
                      )}
                      {msg.references && msg.references.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5 border-t border-black pt-2">
                          {msg.references.map((ref) => (
                            <Link
                              key={`${ref.type}-${ref.id}`}
                              href={ref.type === "product" ? `/product/${ref.id}` : `/orders/${ref.id}`}
                              onClick={() => setIsOpen(false)}
                              className="border border-black bg-[#f5f5f0] px-1.5 py-0.5 font-mono text-[11px] font-bold hover:bg-[#ffe500]"
                            >
                              {ref.type === "product" ? "Product" : "Order"}: {ref.label}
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
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={1000}
              disabled={sending}
              placeholder="Type your question..."
              aria-label="Ask the marketplace assistant"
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
        ref={triggerBtnRef}
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        className="inline-flex cursor-pointer items-center gap-2 border-2 border-black bg-[#ffe500] px-4 py-2.5 font-mono text-xs font-black uppercase tracking-wider text-black shadow-[4px_4px_0_0_#000] transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-black hover:text-[#ffe500]"
        aria-expanded={isOpen}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
        {isOpen ? "Close" : "Ask AI"}
      </button>
    </div>
  );
}
