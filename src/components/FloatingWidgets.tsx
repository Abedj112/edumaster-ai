"use client";

/**
 * شريط الويدجات في أعلى الزاوية اليمنى (بداية السطر في الواجهة العربية): زر Gemini السريع + زر الإشعارات الموحّد بشارة عدّاد،
 * وعلى الهاتف داخل مساحة العمل زر «القائمة» الذي يفتح الشريط الجانبي. يُرسَم داخل «الشريط العلوي الثابت» في AppShell
 * (sticky top-0، مساحته محجوزة فلا يغطي عنوان المحاضرة ولا أزرار التنقل)، وفي مركز المجموعات داخل ترويسته.
 *  - الترتيب أفقي (flex items-center gap-1.5) وz-40 تحت النوافذ المنبثقة (z-[9999]) وتحت الإشعارات اللحظية (Toast).
 *  - الجرس يفتح «مركز الإشعارات» (NotificationsCenter)، والشارة مربوطة بـunreadStore (يغذّيه RealtimeNotifier لحظياً)
 *    ويُزامنها الخادم عبر /api/notifications بعد كل تحميل أو تعليم أو حذف.
 *  - أثناء كويز جارٍ يُخفى زر Gemini (نزاهة الاختبار) ويبقى الجرس.
 *  - الأيقونة نجمة رباعية عامة بألوان المنصة (ليست شعار Google الرسمي).
 */

import { Bell, Menu } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import NotificationsCenter, { useNotificationFeed } from "@/components/NotificationsCenter";
import { useSession } from "@/components/session/SessionProvider";
import { isExamActive, subscribeExam } from "@/lib/examGuard";
import { isTeacherRole } from "@/lib/roles";
import { getUnread, subscribeUnread } from "@/lib/unreadStore";

export const GEMINI_URL = "https://gemini.google.com/app";

/** نجمة رباعية عامة (أربعة رؤوس بانحناء داخلي) بتدرّج ألوان المنصة. */
function SparkleIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden focusable="false">
      <defs>
        <linearGradient id="edumaster-sparkle" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#14b8a6" />
          <stop offset="1" stopColor="#0f766e" />
        </linearGradient>
      </defs>
      <path d="M12 1.5c.6 5.6 4.9 9.9 10.5 10.5-5.6.6-9.9 4.9-10.5 10.5C11.4 16.9 7.1 12.6 1.5 12 7.1 11.4 11.4 7.1 12 1.5Z" fill="url(#edumaster-sparkle)" />
    </svg>
  );
}

function useUnreadCount(): number {
  return useSyncExternalStore(subscribeUnread, getUnread, () => 0);
}

function useExamActive(): boolean {
  return useSyncExternalStore(subscribeExam, isExamActive, () => false);
}

export default function FloatingWidgets({ suppressed = false, onOpenMenu, className = "" }: { suppressed?: boolean; /** يُمرَّر على الهاتف داخل مساحة العمل فقط؛ يظهر معه زر القائمة. */ onOpenMenu?: () => void; /** تخصيص موضع الشريط من الحاوية (الافتراضي: ثابت أعلى اليمين). */ className?: string }) {
  const { user } = useSession();
  const role = user?.role ?? null;
  const hasFeed = role === "student" || isTeacherRole(role);
  const isStudent = role === "student";
  const unread = useUnreadCount();
  const exam = useExamActive();
  const [open, setOpen] = useState(false);
  const feed = useNotificationFeed(hasFeed);
  const { reload } = feed;
  const userId = user?.id ?? null;

  /* مزامنة العدّاد مع الخادم: عند الدخول، وعند تبديل المستخدم، وعند العودة إلى النافذة. */
  useEffect(() => {
    if (!hasFeed) return undefined;
    void reload();
    const onFocus = (): void => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", onFocus);
    return () => document.removeEventListener("visibilitychange", onFocus);
  }, [hasFeed, userId, reload]);

  const close = useCallback(() => setOpen(false), []);

  if (!role || suppressed) return null;
  const label = unread > 0 ? `الإشعارات: ${unread} غير مقروء` : "الإشعارات";

  return (
    <>
      <div className={`pointer-events-auto z-40 flex items-center gap-2 rounded-full border border-ink-200/80 bg-white/90 p-1.5 shadow-lift backdrop-blur-md print:hidden ${className}`} data-testid="floating-widgets" dir="ltr">
        {onOpenMenu ? (
          <button
            type="button"
            onClick={onOpenMenu}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-ink-200 bg-white text-ink-800 transition hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 md:hidden"
            aria-label="فتح القائمة"
            title="القائمة"
            data-testid="widget-menu"
          >
            <Menu className="h-5 w-5" aria-hidden />
          </button>
        ) : null}
        {exam ? null : (
          <a
            href={GEMINI_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-11 items-center gap-1.5 rounded-full border border-ink-200 bg-white px-3 text-sm font-extrabold text-ink-800 transition hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
            aria-label="فتح Gemini في تبويب جديد"
            title="Gemini"
            data-testid="widget-gemini"
          >
            <SparkleIcon />
            <span className="hidden sm:inline">Gemini</span>
          </a>
        )}
        {hasFeed ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="relative inline-flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-800 text-white shadow-md transition hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2"
            aria-label={label}
            aria-haspopup="dialog"
            title="الإشعارات"
            data-testid="widget-bell"
          >
            <Bell className="h-5 w-5" aria-hidden />
            {unread > 0 ? (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-coral-500 px-1 text-[11px] font-extrabold leading-none text-white ring-2 ring-white" data-testid="widget-bell-badge" aria-hidden>
                {unread > 99 ? "99+" : unread}
              </span>
            ) : null}
          </button>
        ) : null}
      </div>
      {hasFeed ? <NotificationsCenter open={open} onClose={close} feed={feed} isStudent={isStudent} /> : null}
    </>
  );
}
