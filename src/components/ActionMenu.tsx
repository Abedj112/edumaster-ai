"use client";

/**
 * قائمة إجراءات منسدلة (زر النقاط الثلاث) تُرسَم في `document.body` عبر Portal بموضع `fixed`،
 * فلا تُقصّ أبداً بـ `overflow-hidden` على البطاقة أو الحاوية الأب ولا تتأثر بسياقات التراص (z-index) للحاويات.
 *
 * - حالة الفتح مضبوطة بـ state، وزر التبديل يتعامل مع النقر بنفسه؛ مستمع الإغلاق الخارجي (pointerdown) يتجاهل الزر والقائمة
 *   فلا تُغلق فور الفتح بسبب فقاعة الحدث (Event Bubbling).
 * - التموضع: يُحاذى طرف القائمة بطرف الزر حسب اتجاه الصفحة (RTL/LTR)، ويُحصَر ضمن حدود الشاشة (سطح المكتب والموبايل)،
 *   ويُقلَب للأعلى إن لم تتسع المساحة أسفل الزر، وإلا تُحدَّد له ارتفاع أقصى مع تمرير داخلي.
 * - يُغلق بـ Escape وبالنقر خارجه وبالتمرير/تغيير الحجم (يُعاد التموضع عند التمرير)، وفيه تنقّل بالأسهم وHome/End.
 */

import { MoreHorizontal } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";

export interface ActionMenuItem {
  key: string;
  label: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  onSelect: () => void;
  danger?: boolean;
  /** يُبقي القائمة مفتوحة بعد النقر (مثل زر «تأكيد» ذي خطوتين). */
  keepOpen?: boolean;
  testId?: string;
  /** يرسم فاصلاً قبل هذا العنصر. */
  separatorBefore?: boolean;
}

interface Position {
  top: number;
  left: number;
  maxHeight: number;
}

const GAP = 6;
const MARGIN = 8;

export default function ActionMenu({ label, items, triggerTestId }: { label: string; items: ActionMenuItem[]; triggerTestId?: string }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<Position | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const place = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const rect = trigger.getBoundingClientRect();
    const width = menu.offsetWidth;
    const natural = menu.scrollHeight;
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight;
    const rtl = getComputedStyle(trigger).direction === "rtl";

    const preferredLeft = rtl ? rect.left : rect.right - width;
    const left = Math.min(Math.max(MARGIN, preferredLeft), Math.max(MARGIN, viewportWidth - width - MARGIN));

    const spaceBelow = viewportHeight - rect.bottom - GAP - MARGIN;
    const spaceAbove = rect.top - GAP - MARGIN;
    const placeAbove = natural > spaceBelow && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, placeAbove ? spaceAbove : spaceBelow);
    const height = Math.min(natural, maxHeight);
    const top = placeAbove ? rect.top - GAP - height : rect.bottom + GAP;
    setPosition({ top, left, maxHeight });
  }, []);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setPosition(null);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place, items.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close(true);
      }
    };
    const onReflow = () => place();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open, close, place]);

  const focusItem = (index: number) => {
    const nodes = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    if (!nodes || nodes.length === 0) return;
    nodes[(index + nodes.length) % nodes.length]?.focus();
  };

  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const nodes = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const current = nodes.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusItem(current + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusItem(current - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusItem(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusItem(nodes.length - 1);
    } else if (event.key === "Tab") {
      close(false);
    }
  };

  const ready = position !== null;
  useEffect(() => {
    /* التركيز على أول عنصر عند ظهور القائمة فقط (لا عند إعادة التموضع). */
    if (open && ready && !menuRef.current?.contains(document.activeElement)) focusItem(0);
  }, [open, ready]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid={triggerTestId}
        onClick={() => (open ? close(false) : setOpen(true))}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-white text-ink-600 hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${open ? "border-brand-400 bg-ink-50" : "border-ink-200"}`}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden />
      </button>
      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              aria-label={label}
              dir="rtl"
              onKeyDown={onMenuKeyDown}
              style={{ position: "fixed", top: position?.top ?? 0, left: position?.left ?? 0, maxHeight: position?.maxHeight, visibility: position ? "visible" : "hidden" }}
              className="z-[70] w-[min(15rem,calc(100vw-1rem))] overflow-y-auto rounded-xl border border-ink-200 bg-white py-1 text-sm shadow-xl"
              data-testid="action-menu"
            >
              {items.map((item) => (
                <div key={item.key}>
                  {item.separatorBefore ? <div role="separator" className="my-1 border-t border-ink-100" /> : null}
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={item.testId}
                    onClick={() => {
                      item.onSelect();
                      if (!item.keepOpen) close(false);
                    }}
                    className={`flex w-full items-center gap-2.5 px-3 py-2.5 text-start hover:bg-ink-50 focus:outline-none focus-visible:bg-ink-50 ${item.danger ? "font-bold text-rose-700" : "text-ink-700"}`}
                  >
                    <item.icon className="h-4 w-4 shrink-0 text-ink-400" aria-hidden />
                    {item.label}
                  </button>
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
