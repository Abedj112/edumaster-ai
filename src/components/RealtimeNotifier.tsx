"use client";

/**
 * يفتح اتصال SSE واحداً (للمدرس والطالب) ويحوّل كل حدث لحظي إلى: تنبيه مرئي فوري (Toast) + نغمة (ناعمة للرسائل، أوضح لغيرها)
 * + زيادة عدّاد غير المقروء، ثم ينشر حدث DOM لتُحدّث اللوحات المفتوحة نفسها فوراً دون إعادة تحميل الصفحة.
 * الطالب: يقرأ عدد غير المقروء عند الدخول ليظهر الرقم على «رسائلي» فوراً.
 */

import { useEffect } from "react";

import { readResult, useSession } from "@/components/session/SessionProvider";
import { useToast } from "@/components/ui";
import { installAudioUnlock, playAlertSound, playMessageSound } from "@/lib/beep";
import { REALTIME_DOM_EVENT, setRealtimeConnected, type RealtimeEvent } from "@/lib/realtimeClient";
import { addUnread, setUnread } from "@/lib/unreadStore";

function describe(event: RealtimeEvent): string {
  switch (event.type) {
    case "anon_question":
      return event.count === 1 ? "وصلك سؤال مجهول جديد" : `وصلتك ${event.count} أسئلة مجهولة جديدة`;
    case "student_message":
      return event.count === 1 ? `رسالة جديدة من ${event.from}` : `وصلتك ${event.count} رسائل جديدة من الطلبة`;
    case "confidential_message":
      return event.count === 1 ? "وصلتك رسالة سرية جديدة" : `وصلتك ${event.count} رسائل سرية جديدة`;
    case "notification":
      return event.count === 1 ? event.title : `${event.title} (+${event.count - 1} إشعارات أخرى)`;
    case "poll_vote":
    case "poll_update":
    case "attendance_scan":
      return "";
  }
}

export default function RealtimeNotifier() {
  const toast = useToast();
  const { apiFetch, user } = useSession();
  const isStudent = user?.role === "student";

  useEffect(() => installAudioUnlock(), []);

  useEffect(() => {
    if (!isStudent) return undefined;
    let alive = true;
    void (async () => {
      try {
        const result = await readResult<{ unread: number }>(await apiFetch("/api/notifications"));
        if (alive && result.ok && result.data) setUnread(result.data.unread);
      } catch {
        /* العدّاد يبدأ من الصفر */
      }
    })();
    return () => {
      alive = false;
    };
  }, [apiFetch, isStudent]);

  useEffect(() => {
    if (typeof EventSource === "undefined") return undefined;
    const source = new EventSource("/api/events");
    source.onopen = () => setRealtimeConnected(true);
    source.onerror = () => setRealtimeConnected(false);
    source.addEventListener("realtime", (message) => {
      try {
        const event = JSON.parse((message as MessageEvent<string>).data) as RealtimeEvent;
        /* أحداث الاستطلاع والحضور تحديثات صامتة للوحات المفتوحة بلا تنبيه ولا صوت. */
        if (event.type !== "poll_vote" && event.type !== "poll_update" && event.type !== "attendance_scan") {
          toast.info(describe(event));
          const messageLike = event.type === "student_message" || (event.type === "notification" && (event.kind === "message" || event.kind === "online_lecture"));
          if (messageLike) playMessageSound();
          else playAlertSound();
          if (event.type === "student_message" || event.type === "notification") addUnread(event.count);
        }
        window.dispatchEvent(new CustomEvent(REALTIME_DOM_EVENT, { detail: event }));
      } catch {
        /* حدث تالف: يتجاهل */
      }
    });
    return () => {
      setRealtimeConnected(false);
      source.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
