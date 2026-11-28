"use client";

/**
 * مركز الإشعارات: واجهة كاملة (Portal على document.body، fixed inset-0 z-[9999]) تعرض كل إشعارات المستخدم من الأحدث إلى الأقدم.
 *  - الطالب: إشعاراته الشخصية؛ تُعلَّم مقروءة تلقائياً بعد فتح النافذة، ولكل إشعار زر حذف، وفي الأعلى «حذف الكل» بتأكيد.
 *  - المدرس/رئيس القسم: وارد الطلبة (رسائلهم وردودهم)، مع «تحديد الكل كمقروء» (يدوي بلا تعليم تلقائي) وزر حذف لكل إشعار
 *    و«حذف الكل» بتأكيد مثل الطالب تماماً. حذف المدرس يُخفي الإشعار من هنا بعد أرشفة نسخة منه؛ الرسالة تبقى في «سجل الرسائل».
 *  هذه النافذة هي المكان الوحيد للإشعارات؛ «سجل الرسائل» في لوحة المدرس للمراسلات فقط.
 * `useNotificationFeed` يملك الحالة ويزامن عدّاد unreadStore (الذي يغذّي شارة الجرس والشريط الجانبي) مع الخادم بعد كل تغيير.
 */

import { BellOff, BellRing, Check, CheckCheck, Loader2, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { readResult, useSession } from "@/components/session/SessionProvider";
import { Button, useToast } from "@/components/ui";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import { KIND_LABELS } from "@/lib/notificationKinds";
import { setUnread } from "@/lib/unreadStore";
import type { NotificationKind } from "@/types/edumaster";

export interface FeedItem {
  id: string;
  title: string;
  message: string;
  courseName: string;
  senderName: string;
  kind: NotificationKind;
  createdAt: string;
  readAt: string | null;
  conceptId: string | null;
  planId: string | null;
  deletable: boolean;
}

interface FeedPayload {
  notifications: FeedItem[];
  unread: number;
}

const AUTO_READ_DELAY_MS = 1400;

function newestFirst(items: readonly FeedItem[]): FeedItem[] {
  return [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function formatWhen(iso: string): string {
  return new Intl.DateTimeFormat("ar", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

/** حالة الإشعارات + العمليات (قراءة، تعليم، حذف) مع تحديث فوري للعدّاد دون إعادة تحميل. */
export function useNotificationFeed(enabled: boolean) {
  const { apiFetch } = useSession();
  const [items, setItems] = useState<FeedItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const itemsRef = useRef<FeedItem[]>([]);
  itemsRef.current = items;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reload = useCallback(async (): Promise<void> => {
    if (!enabled) return;
    setLoading(true);
    try {
      const result = await readResult<FeedPayload>(await apiFetch("/api/notifications"));
      if (!alive.current) return;
      if (result.ok && result.data) {
        setItems(newestFirst(result.data.notifications));
        setUnread(result.data.unread);
        setError(null);
      } else {
        setError(result.error ?? "تعذّر تحميل الإشعارات");
      }
    } catch {
      if (alive.current) setError("تعذّر الاتصال بالخادم");
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [apiFetch, enabled]);

  useRealtimeRefresh(() => void reload(), ["notification", "student_message"]);

  const markRead = useCallback(
    async (target: { id: string } | { all: true }): Promise<boolean> => {
      const stamp = new Date().toISOString();
      const next = itemsRef.current.map((item) => ("all" in target || item.id === target.id ? { ...item, readAt: item.readAt ?? stamp } : item));
      itemsRef.current = next;
      setItems(next);
      setUnread(next.filter((item) => item.readAt === null).length);
      try {
        const response = await apiFetch("/api/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(target) });
        const result = await readResult<{ ok: boolean }>(response);
        if (!result.ok) throw new Error(result.error ?? "");
        return true;
      } catch {
        void reload();
        return false;
      }
    },
    [apiFetch, reload],
  );

  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const response = await apiFetch(`/api/notifications/${encodeURIComponent(id)}`, { method: "DELETE" });
        const result = await readResult<{ deleted: number; unread: number }>(response);
        if (!result.ok || !result.data) return false;
        setItems((current) => current.filter((item) => item.id !== id));
        setUnread(result.data.unread);
        return true;
      } catch {
        return false;
      }
    },
    [apiFetch],
  );

  const removeAll = useCallback(async (): Promise<boolean> => {
    try {
      const response = await apiFetch("/api/notifications", { method: "DELETE" });
      const result = await readResult<{ deleted: number; unread: number }>(response);
      if (!result.ok || !result.data) return false;
      setItems([]);
      setUnread(0);
      return true;
    } catch {
      return false;
    }
  }, [apiFetch]);

  return { items, loading, error, reload, markRead, remove, removeAll };
}

type Feed = ReturnType<typeof useNotificationFeed>;

export default function NotificationsCenter({ open, onClose, feed, isStudent }: { open: boolean; onClose: () => void; feed: Feed; isStudent: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [mounted, setMounted] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAll, setBusyAll] = useState(false);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const { items, loading, error, reload, markRead, remove, removeAll } = feed;

  useEffect(() => setMounted(true), []);

  /* عند الفتح: تحديث القائمة وتصفير حالة التأكيد. */
  useEffect(() => {
    if (!open) return;
    setConfirmAll(false);
    void reload();
  }, [open, reload]);

  /* الطالب: علّم غير المقروء مقروءاً تلقائياً بعد لحظة من عرضه؛ تبقى بطاقاته مميَّزة «جديد» أثناء هذه الجلسة من النافذة. */
  const unreadIds = items.filter((item) => item.readAt === null).map((item) => item.id);
  const unreadKey = unreadIds.join(",");
  useEffect(() => {
    if (!open || !isStudent || unreadIds.length === 0) return undefined;
    setFresh((current) => new Set([...current, ...unreadIds]));
    const timer = window.setTimeout(() => void markRead({ all: true }), AUTO_READ_DELAY_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isStudent, unreadKey]);

  useEffect(() => {
    if (!open) setFresh(new Set());
  }, [open]);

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

  async function deleteOne(id: string): Promise<void> {
    setBusyId(id);
    const done = await remove(id);
    setBusyId(null);
    if (!done) toast.error("تعذّر حذف الإشعار، حاول مرة أخرى");
  }

  async function deleteEverything(): Promise<void> {
    setBusyAll(true);
    const done = await removeAll();
    setBusyAll(false);
    setConfirmAll(false);
    if (done) toast.success("حُذفت كل الإشعارات");
    else toast.error("تعذّر حذف الإشعارات، حاول مرة أخرى");
  }

  if (!open || !mounted) return null;
  const unread = items.filter((item) => item.readAt === null).length;

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-stretch justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="الإشعارات" data-testid="notifications-center">
      <button type="button" className="fixed inset-0 bg-brand-950/55 backdrop-blur-sm" aria-label="إغلاق" onClick={onClose} tabIndex={-1} />
      <div className="relative flex h-dvh w-full max-w-2xl animate-pop flex-col overflow-hidden bg-white shadow-2xl ring-1 ring-ink-200 sm:h-auto sm:max-h-[90vh] sm:rounded-3xl" data-testid="notifications-center-box">
        <div className="flex flex-wrap items-center gap-2 border-b border-brand-900/40 bg-gradient-to-l from-brand-500 via-brand-700 to-brand-900 px-4 py-3.5">
          <BellRing className="h-5 w-5 text-white" aria-hidden />
          <h2 className="text-base font-extrabold text-white">الإشعارات</h2>
          <span className="chip bg-white text-brand-900" data-testid="notifications-total">
            {items.length}
          </span>
          {unread > 0 ? (
            <span className="chip bg-coral-500 text-white" data-testid="notifications-unread-chip">
              {unread} غير مقروء
            </span>
          ) : null}
          <span className="flex-1" />
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-white/85 hover:bg-white/20 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70" aria-label="إغلاق الإشعارات" data-testid="notifications-close">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        {items.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-ink-200 bg-ink-50 px-4 py-2.5">
            <Button small onClick={() => void markRead({ all: true })} disabled={unread === 0} data-testid="notifications-mark-all">
              <CheckCheck className="h-3.5 w-3.5" aria-hidden />
              تحديد الكل كمقروء
            </Button>
            <span className="flex-1" />
            {confirmAll ? (
              <span className="flex flex-wrap items-center gap-2" role="alertdialog" aria-label="تأكيد حذف كل الإشعارات" data-testid="notifications-delete-all-confirm">
                <span className="text-xs font-bold text-rose-800">حذف كل الإشعارات نهائياً؟</span>
                <Button small tone="danger" busy={busyAll} onClick={() => void deleteEverything()} data-testid="notifications-delete-all-yes">
                  نعم، احذف الكل
                </Button>
                <Button small onClick={() => setConfirmAll(false)} disabled={busyAll} data-testid="notifications-delete-all-no">
                  إلغاء
                </Button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmAll(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs font-bold text-rose-800 transition hover:bg-rose-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
                data-testid="notifications-delete-all"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
                حذف الكل
              </button>
            )}
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4" data-testid="notifications-list-wrap">
          {error && items.length === 0 ? (
            <p className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-800" role="alert">
              {error}
            </p>
          ) : loading && items.length === 0 ? (
            <p className="flex items-center justify-center gap-2 p-8 text-sm text-ink-600" role="status">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> جارٍ التحميل…
            </p>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 p-10 text-center text-ink-600" data-testid="notifications-empty">
              <BellOff className="h-10 w-10 text-ink-400" aria-hidden />
              <p className="text-base font-extrabold text-ink-800">لا توجد إشعارات</p>
              <p className="text-sm">عندما يصلك إشعار جديد سيظهر هنا فوراً.</p>
            </div>
          ) : (
            <ul className="space-y-2.5" data-testid="notifications-list">
              {items.map((item) => {
                const isUnread = item.readAt === null;
                const highlighted = isUnread || fresh.has(item.id);
                const actionable = Boolean(item.conceptId || item.planId);
                return (
                  <li
                    key={item.id}
                    className={`rounded-2xl border p-3 ${highlighted ? "border-brand-300 bg-brand-50 ring-2 ring-brand-200" : "border-ink-200 bg-white"}`}
                    data-testid="notification-card"
                    data-unread={isUnread ? "1" : "0"}
                  >
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {highlighted ? <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-coral-500" aria-label="جديد" /> : null}
                          <p className="text-sm font-extrabold text-ink-900" data-testid="notification-title">
                            {item.title}
                          </p>
                          <span className="chip bg-brand-700 text-white">{KIND_LABELS[item.kind]}</span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-sm text-ink-800" data-testid="notification-message">
                          {item.message}
                        </p>
                        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-600">
                          {item.courseName ? <span data-testid="notification-course">المساق: {item.courseName}</span> : null}
                          <span>من: {item.senderName}</span>
                          <time dateTime={item.createdAt} data-testid="notification-time">
                            {formatWhen(item.createdAt)}
                          </time>
                        </p>
                      </div>
                      {item.deletable ? (
                        <button
                          type="button"
                          onClick={() => void deleteOne(item.id)}
                          disabled={busyId === item.id}
                          className="shrink-0 rounded-lg border border-rose-200 bg-white p-2 text-rose-700 transition hover:bg-rose-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 disabled:opacity-50"
                          aria-label={`حذف الإشعار: ${item.title}`}
                          title="حذف هذا الإشعار"
                          data-testid="notification-delete"
                        >
                          {busyId === item.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
                        </button>
                      ) : null}
                    </div>
                    {actionable || isUnread ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {actionable && isStudent ? (
                          <Button
                            small
                            tone="primary"
                            data-testid="notification-open"
                            onClick={() => {
                              void markRead({ id: item.id });
                              onClose();
                              const query = new URLSearchParams();
                              if (item.conceptId) query.set("concept", item.conceptId);
                              if (item.planId) query.set("plan", item.planId);
                              router.push(`/student?${query.toString()}`);
                            }}
                          >
                            ابدأ الآن
                          </Button>
                        ) : null}
                        {isUnread ? (
                          <Button small onClick={() => void markRead({ id: item.id })} data-testid="notification-mark">
                            <Check className="h-3.5 w-3.5" aria-hidden />
                            تم
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
