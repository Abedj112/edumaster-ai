"use client";

/**
 * مكونات محادثة مشتركة بين جلسة «مرشد» والمساعد الدراسي:
 * - `ChatText`: عرض نص خفيف بقراءة مريحة (خط 15px، leading-relaxed): نقاط «-» وأرقام و**خط عريض** بلا HTML خام.
 * - `ChatComposer`: شريط الإدخال السفلي — textarea متعدد الأسطر يتمدّد تلقائياً (min 60px → max 160px) بخط 16px كي لا يكبّر iOS الشاشة
 *   عند اللمس، زر إرسال كبير للإبهام (≥48px)، Enter يرسل وShift+Enter سطر جديد، ومراعاة الحافة السفلية للهاتف (safe-area).
 *   صف الأزرار السريعة (`quick`) يوضع فوق الصندوق مباشرة. الصندوق لا يُعطَّل أثناء الانتظار (لئلا تُغلق لوحة المفاتيح)، يُمنع الإرسال فقط.
 */

import { Send, Square } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, type KeyboardEvent, type ReactNode } from "react";

import { Spinner } from "@/components/ui";

const MIN_INPUT_PX = 60;
const MAX_INPUT_PX = 160;

export function ChatText({ text, className = "" }: { text: string; className?: string }) {
  const lines = useMemo(() => text.replace(/\r/g, "").split("\n"), [text]);
  return (
    <div className={`space-y-2.5 text-[15px] leading-relaxed text-ink-900 ${className}`}>
      {lines.map((line, index) => {
        const content = line.trim();
        if (!content) return null;
        const bullet = /^[-•*]\s+(.*)$/.exec(content);
        const numbered = /^(\d+)[.)]\s+(.*)$/.exec(content);
        const body = bullet?.[1] ?? numbered?.[2] ?? content;
        const parts = body.split(/(\*\*[^*]+\*\*)/g).map((part, at) =>
          part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={at}>{part.slice(2, -2)}</strong> : <span key={at}>{part}</span>,
        );
        if (bullet) {
          return (
            <p key={index} className="flex gap-2.5 ps-1">
              <span aria-hidden className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" />
              <span className="min-w-0 break-words">{parts}</span>
            </p>
          );
        }
        if (numbered) {
          return (
            <p key={index} className="flex gap-2.5 ps-1">
              <span className="ltr shrink-0 font-extrabold text-brand-700">{numbered[1]}.</span>
              <span className="min-w-0 break-words">{parts}</span>
            </p>
          );
        }
        return (
          <p key={index} className="break-words">
            {parts}
          </p>
        );
      })}
    </div>
  );
}

export interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  placeholder: string;
  ariaLabel: string;
  maxLength?: number;
  /** يمنع الإرسال (نص قصير، ضمن انتظار…) دون تعطيل الكتابة. */
  sendDisabled?: boolean;
  /** يعرض زر الإيقاف بدل الإرسال (بث جارٍ). */
  working?: boolean;
  onStop?: () => void;
  /** يعرض مؤشر انتظار على زر الإرسال. */
  busySend?: boolean;
  inputTestId: string;
  sendTestId: string;
  stopTestId?: string;
  sendLabel?: string;
  onFocus?: () => void;
  quick?: ReactNode;
  notice?: ReactNode;
  hint?: ReactNode;
}

export function ChatComposer({
  value,
  onChange,
  onSend,
  placeholder,
  ariaLabel,
  maxLength,
  sendDisabled = false,
  working = false,
  onStop,
  busySend = false,
  inputTestId,
  sendTestId,
  stopTestId = "chat-stop",
  sendLabel = "إرسال",
  onFocus,
  quick,
  notice,
  hint,
}: ChatComposerProps) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const canSend = !working && !sendDisabled && value.trim().length > 0;

  /* تمدّد تلقائي بحسب طول الكتابة حتى السقف، ثم يظهر التمرير داخل الصندوق. */
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "auto";
    const full = element.scrollHeight;
    element.style.height = `${Math.min(Math.max(full + 2, MIN_INPUT_PX), MAX_INPUT_PX)}px`;
    element.style.overflowY = full + 2 > MAX_INPUT_PX ? "auto" : "hidden";
  }, [value]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSend) onSend();
  };

  return (
    <div className="shrink-0 border-t border-ink-200 bg-white px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2" data-testid="chat-composer">
      <div className="mx-auto w-full max-w-3xl space-y-2">
        {notice}
        {quick}
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSend) onSend();
          }}
        >
          <textarea
            ref={ref}
            value={value}
            onChange={(event) => onChange(maxLength ? event.target.value.slice(0, maxLength) : event.target.value)}
            onKeyDown={onKeyDown}
            {...(onFocus ? { onFocus } : {})}
            placeholder={placeholder}
            aria-label={ariaLabel}
            {...(maxLength ? { maxLength } : {})}
            rows={1}
            enterKeyHint="send"
            className="min-h-[60px] max-h-[160px] min-w-0 flex-1 resize-none rounded-2xl border border-ink-300 bg-white px-3.5 py-[1.05rem] text-base leading-6 text-ink-900 placeholder:text-ink-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
            data-testid={inputTestId}
          />
          {working && onStop ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="إيقاف الإجابة"
              title="إيقاف"
              className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-full bg-ink-800 text-white transition hover:bg-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
              data-testid={stopTestId}
            >
              <Square className="h-5 w-5" aria-hidden />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSend}
              aria-label={sendLabel}
              title={sendLabel}
              className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-full bg-brand-700 text-white shadow-sm transition hover:bg-brand-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-ink-300"
              data-testid={sendTestId}
            >
              {busySend ? <Spinner className="h-5 w-5" /> : <Send className="h-5 w-5 rtl:-scale-x-100" aria-hidden />}
            </button>
          )}
        </form>
        {hint ? <p className="text-center text-[11px] leading-5 text-ink-500">{hint}</p> : null}
      </div>
    </div>
  );
}
