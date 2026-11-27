"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import BotAvatar from "@/components/BotAvatar";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import type { StudentNotification } from "@/types/edumaster";

interface NotificationsPayload {
  notifications: StudentNotification[];
  unread: number;
}

const POLL_MS = 20_000;
const MAX_SHOWN = 3;

export default function StudentAlerts({
  studentId,
  onOpen,
}: {
  studentId: string;
  onOpen: (target: { conceptId: string | null; planId: string | null }) => boolean;
}) {
  const { apiFetch } = useSession();
  const [items, setItems] = useState<StudentNotification[]>([]);

  const load = useCallback(async (): Promise<void> => {
    if (!studentId) return;
    try {
      const response = await apiFetch("/api/notifications");
      const result = await readResult<NotificationsPayload>(response);
      if (result.ok && result.data) setItems(result.data.notifications.filter((note) => note.readAt === null));
    } catch {
      /* التنبيهات اختيارية: الفشل لا يعطّل بقية الصفحة */
    }
  }, [apiFetch, studentId]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  useRealtimeRefresh(() => void load(), ["notification"]);

  async function markRead(id: string): Promise<void> {
    setItems((current) => current.filter((note) => note.id !== id));
    try {
      await apiFetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
    } catch {
      void load();
    }
  }

  if (items.length === 0) return null;
  const shown = items.slice(0, MAX_SHOWN);
  const hidden = items.length - shown.length;

  return (
    <section aria-label="تنبيهات علاجية" className="space-y-2" data-testid="student-alerts">
      {shown.map((note) => (
        <article
          key={note.id}
          className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-900/50 bg-gradient-to-br from-amber-600 to-orange-900 p-3 text-white shadow-card"
          data-testid="student-alert"
        >
          <div className="flex min-w-0 items-start gap-2">
            <BotAvatar className="h-10 w-10" mood="alert" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-white">{note.title}</p>
              <p className="mt-0.5 text-sm text-amber-900">{note.message}</p>
              <p className="mt-1 text-xs text-amber-700">من: {note.senderName}</p>
            </div>
          </div>
          <div className="flex gap-2">
            {note.conceptId || note.planId ? (
              <Button
                tone="primary"
                small
                data-testid="student-alert-open"
                onClick={() => {
                  onOpen({ conceptId: note.conceptId, planId: note.planId });
                  void markRead(note.id);
                }}
              >
                ابدأ الآن
              </Button>
            ) : null}
            <Button small data-testid="student-alert-dismiss" onClick={() => void markRead(note.id)}>
              <Check className="h-3.5 w-3.5" /> تم
            </Button>
          </div>
        </article>
      ))}
      <Link href="/student?tab=messages" className="block text-sm font-bold text-sky-700 underline" data-testid="student-alerts-all">
        {hidden > 0 ? `عرض كل الإشعارات (+${hidden} أخرى)` : "عرض كل الإشعارات"}
      </Link>
    </section>
  );
}
