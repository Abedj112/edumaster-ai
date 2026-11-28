"use client";

/**
 * وضع التركيز بملء الشاشة (Full-Screen Focus Mode) للمحادثة والكتابة عند الطالب.
 * - `FocusShell`: واجهة تغطي الشاشة كلها (fixed، z-50، ارتفاع 100dvh) عبر Portal على document.body، فتختفي خلفها بطاقات المفاهيم
 *   والشريط العلوي العام والويدجات العائمة (الإشعارات/Gemini) مؤقتاً، ويُقفل تمرير الصفحة الخلفية. الإشعارات والتنبيهات المؤقتة
 *   تبقى أعلى منها (z-index أكبر) فلا يضيع تنبيه مهم.
 * - `FocusBar`: شريط واحد مضغوط (h-12) فيه زر «رجوع» واسم المفهوم مع شارة حالة. يُستعمل أيضاً داخل المساعد الدراسي.
 * - `useVisualViewportBox`: يربط الحاوية بـ window.visualViewport فيتقلص الارتفاع بدقة عند فتح لوحة مفاتيح الهاتف (Android وiOS)
 *   فلا يختفي مربع الكتابة؛ الأساس 100dvh عند غياب الواجهة.
 * - `useBodyScrollLock`: يمنع تمرير الصفحة الخلفية أثناء التركيز (ويضع data-focus-mode على <html> لمن يحتاجه).
 * - Escape يخرج من الوضع (يحفظ المحتوى لأن حالة المحادثة على الخادم والمسودة في الذاكرة).
 */

import { ArrowRight } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface ViewportBox {
  top: number;
  height: number;
}

/** الصندوق المرئي الفعلي للشاشة (يتقلص مع لوحة المفاتيح). null = غير مفعّل أو غير مدعوم (نستعمل 100dvh). */
export function useVisualViewportBox(active: boolean): ViewportBox | null {
  const [box, setBox] = useState<ViewportBox | null>(null);
  useEffect(() => {
    if (!active) {
      setBox(null);
      return undefined;
    }
    const visual = window.visualViewport;
    if (!visual) return undefined;
    const update = (): void => setBox({ top: Math.round(visual.offsetTop), height: Math.round(visual.height) });
    update();
    visual.addEventListener("resize", update);
    visual.addEventListener("scroll", update);
    return () => {
      visual.removeEventListener("resize", update);
      visual.removeEventListener("scroll", update);
    };
  }, [active]);
  return box;
}

/** يقفل تمرير الصفحة الخلفية ما دام `active`. */
export function useBodyScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    const body = document.body;
    const previous = body.style.overflow;
    body.style.overflow = "hidden";
    document.documentElement.dataset.focusMode = "1";
    return () => {
      body.style.overflow = previous;
      delete document.documentElement.dataset.focusMode;
    };
  }, [active]);
}

export function FocusBar({
  onBack,
  backLabel = "رجوع للمفاهيم",
  title,
  badge,
}: {
  onBack: () => void;
  backLabel?: string;
  title: string;
  badge?: ReactNode;
}) {
  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-ink-200 bg-white px-3" data-testid="focus-bar">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-extrabold text-brand-800 transition hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
        data-testid="focus-back"
      >
        <ArrowRight className="h-5 w-5" aria-hidden />
        {backLabel}
      </button>
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="min-w-0 truncate text-sm font-extrabold text-ink-900" data-testid="focus-title">
          {title}
        </h2>
        {badge}
      </div>
    </header>
  );
}

export default function FocusShell({
  title,
  badge,
  onBack,
  backLabel,
  children,
  testId = "focus-shell",
}: {
  title: string;
  badge?: ReactNode;
  onBack: () => void;
  backLabel?: string;
  children: ReactNode;
  testId?: string;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const box = useVisualViewportBox(mounted);
  useBodyScrollLock(mounted);

  useEffect(() => {
    if (!mounted) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !event.defaultPrevented) onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mounted, onBack]);

  if (!mounted) return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-x-0 top-0 z-50 flex h-[100dvh] w-full flex-col overflow-hidden bg-white"
      style={box ? { top: box.top, height: box.height } : undefined}
      data-testid={testId}
    >
      <FocusBar onBack={onBack} title={title} {...(badge ? { badge } : {})} {...(backLabel ? { backLabel } : {})} />
      {children}
    </div>,
    document.body,
  );
}
