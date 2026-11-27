"use client";

import { CheckCircle2, Info, Loader2, TriangleAlert, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

type ToastKind = "success" | "error" | "info";

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastApi {
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const TOAST_STYLES: Record<ToastKind, string> = {
  success: "border-emerald-900 bg-emerald-700 text-white",
  error: "border-rose-900 bg-rose-700 text-white",
  info: "border-brand-900 bg-brand-700 text-white",
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const dismiss = useCallback((id: number) => setItems((current) => current.filter((item) => item.id !== id)), []);

  const push = useCallback(
    (kind: ToastKind, message: string) => {
      counter.current += 1;
      const id = counter.current;
      setItems((current) => [...current.slice(-3), { id, kind, message }]);
      window.setTimeout(() => dismiss(id), kind === "error" ? 8000 : 4500);
    },
    [dismiss],
  );

  const api = useMemo<ToastApi>(
    () => ({
      success: (message) => push("success", message),
      error: (message) => push("error", message),
      info: (message) => push("info", message),
    }),
    [push],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed bottom-20 start-4 z-[10000] sm:bottom-4 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
        {items.map((item) => (
          <div
            key={item.id}
            role={item.kind === "error" ? "alert" : "status"}
            className={`pointer-events-auto flex items-start gap-2 rounded-2xl border-2 px-3.5 py-3 text-sm font-semibold shadow-lift animate-pop ${TOAST_STYLES[item.kind]}`}
          >
            {item.kind === "success" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            ) : item.kind === "error" ? (
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            ) : (
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            )}
            <span className="min-w-0 flex-1 break-words">{item.message}</span>
            <button type="button" onClick={() => dismiss(item.id)} className="shrink-0 opacity-60 hover:opacity-100" aria-label="إغلاق">
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const value = useContext(ToastContext);
  if (!value) throw new Error("useToast يجب أن يُستخدم داخل ToastProvider");
  return value;
}

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return <Loader2 className={`animate-spin ${className}`} aria-hidden />;
}

type ButtonTone = "primary" | "secondary" | "danger" | "success" | "ghost" | "light";

const BUTTON_TONES: Record<ButtonTone, string> = {
  primary: "bg-gradient-to-b from-brand-500 to-brand-700 text-white shadow-sm shadow-brand-900/25 hover:from-brand-600 hover:to-brand-800 hover:shadow-glow active:translate-y-px disabled:from-ink-300 disabled:to-ink-400 disabled:shadow-none",
  secondary: "border border-ink-300 bg-white text-ink-800 shadow-sm hover:border-brand-300 hover:bg-brand-50 hover:text-brand-800 active:translate-y-px disabled:text-ink-400 disabled:hover:bg-white",
  danger: "bg-gradient-to-b from-rose-500 to-rose-700 text-white shadow-sm shadow-rose-900/25 hover:from-rose-600 hover:to-rose-800 active:translate-y-px disabled:from-ink-300 disabled:to-ink-400 disabled:shadow-none",
  success: "bg-gradient-to-b from-emerald-500 to-emerald-700 text-white shadow-sm shadow-emerald-900/25 hover:from-emerald-600 hover:to-emerald-800 active:translate-y-px disabled:from-ink-300 disabled:to-ink-400 disabled:shadow-none",
  light: "bg-white text-brand-800 shadow-md shadow-black/20 hover:bg-brand-50 active:translate-y-px disabled:bg-white/60 disabled:text-ink-500 disabled:shadow-none",
  ghost: "text-ink-600 hover:bg-ink-100 hover:text-ink-900 disabled:text-ink-300",
};

export function Button({
  tone = "secondary",
  busy = false,
  small = false,
  className = "",
  children,
  disabled,
  ...rest
}: {
  tone?: ButtonTone;
  busy?: boolean;
  small?: boolean;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      className={`inline-flex items-center justify-center gap-1.5 rounded-xl font-bold transition duration-150 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2 focus-visible:ring-offset-white ${
        small ? "px-3 py-1.5 text-xs" : "px-4 py-2.5 text-sm"
      } ${BUTTON_TONES[tone]} ${className}`}
      {...rest}
    >
      {busy ? <Spinner className="h-3.5 w-3.5" /> : null}
      {children}
    </button>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-semibold text-ink-700">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-ink-500">{hint}</span> : null}
    </label>
  );
}

export const INPUT_CLASS =
  "w-full rounded-xl border border-ink-300 bg-white px-3.5 py-2.5 text-sm text-ink-900 shadow-inner shadow-ink-100/60 placeholder:text-ink-400 transition focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100 disabled:bg-ink-50 disabled:text-ink-500";

/** نافذة حوار بسيطة: خلفية معتمة، إغلاق بـ Esc أو النقر خارجها. */
export function Modal({ open, onClose, title, children, wide = false }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="absolute inset-0 bg-brand-950/50 backdrop-blur-sm" aria-label="إغلاق" onClick={onClose} tabIndex={-1} />
      <div className={`relative flex max-h-[90vh] w-full flex-col animate-pop rounded-t-3xl bg-white shadow-2xl ring-1 ring-ink-200 sm:rounded-3xl ${wide ? "sm:max-w-2xl" : "sm:max-w-md"}`}>
        <div className="flex items-center justify-between gap-2 rounded-t-3xl border-b border-brand-900/40 bg-gradient-to-l from-brand-500 via-brand-700 to-brand-900 px-5 py-3.5">
          <h2 className="text-base font-extrabold text-white">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-white/85 hover:bg-white/20 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70" aria-label="إغلاق">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}
