"use client";

import React, { useEffect, useRef, useState } from "react";

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  /** Optional text prompt shown inside the modal (e.g. cancellation reason). */
  inputLabel?: string;
  inputPlaceholder?: string;
  inputDefaultValue?: string;
  inputRequired?: boolean;
  onConfirm: (inputValue: string) => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  busy = false,
  inputLabel,
  inputPlaceholder,
  inputDefaultValue = "",
  inputRequired = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const [inputValue, setInputValue] = useState(inputDefaultValue);
  const [prevOpen, setPrevOpen] = useState(open);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setInputValue(inputDefaultValue);
    }
  }

  useEffect(() => {
    if (!open) return;
    if (inputLabel) {
      inputRef.current?.focus();
    } else {
      confirmBtnRef.current?.focus();
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) {
        onCancel();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, inputLabel, onCancel]);

  if (!open) return null;

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (inputLabel && inputRequired && !inputValue.trim()) return;
    void onConfirm(inputValue.trim());
  }

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 p-4"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-modal-title"
        aria-describedby="confirm-modal-desc"
        className="w-full max-w-md border-2 border-black bg-white p-6 shadow-[6px_6px_0_0_#000]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="confirm-modal-title" className="text-xl font-black uppercase tracking-tight">
          {title}
        </h2>
        <p id="confirm-modal-desc" className="mt-2 text-sm leading-relaxed text-neutral-700">
          {description}
        </p>

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-4">
          {inputLabel && (
            <div>
              <label htmlFor="confirm-modal-input" className="brut-label">
                {inputLabel}
              </label>
              <input
                ref={inputRef}
                id="confirm-modal-input"
                type="text"
                required={inputRequired}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder={inputPlaceholder}
                className="brut-input"
              />
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="brut-btn brut-btn-secondary"
            >
              {cancelLabel}
            </button>
            <button
              ref={confirmBtnRef}
              type="submit"
              disabled={busy || (Boolean(inputLabel) && inputRequired && !inputValue.trim())}
              className={`brut-btn ${danger ? "brut-btn-danger bg-[#b91c1c] text-white hover:bg-[#991b1b]" : "brut-btn-primary"}`}
            >
              {busy ? "Working..." : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
