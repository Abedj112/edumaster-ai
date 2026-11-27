"use client";

/**
 * «رسائلي»: كل إشعارات الطالب الشخصية (رسائل المدرس، مواد جديدة، كويز، تحديث المجموعة، الغياب، التنبيهات العلاجية)
 * بالأحدث أولاً، مع تعليم كمقروء والرد على رسائل المدرس.
 */

import { BellRing, CheckCheck, Mail, Send } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { EmptyState, SectionTitle, TONE_STYLES } from "@/components/cards";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { Button, INPUT_CLASS, Spinner, useToast } from "@/components/ui";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import type { GroupView } from "@/lib/groupViews";
import { KIND_LABELS, KIND_TONES } from "@/lib/notificationKinds";
import { MESSAGE_BODY_MAX, REPLY_MAX } from "@/lib/messageLimits";
import type { StudentNotification } from "@/types/edumaster";

interface Reply {
  id: string;
  parentId: string;
  text: string;
  createdAt: string;
}
interface Sent {
  id: string;
  sectionId: string;
  sectionName: string;
  title: string;
  text: string;
  createdAt: string;
}
interface Payload {
  notifications: StudentNotification[];
  unread: number;
  replies: Reply[];
  sent: Sent[];
}

const POLL_MS = 10_000;

function formatWhen(iso: string): string {
  return new Intl.DateTimeFormat("ar", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export default function StudentMessages() {
  const { apiFetch } = useSession();
  const toast = useToast();
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replyFor, setReplyFor] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [groups, setGroups] = useState<GroupView[]>([]);
  const [toSection, setToSection] = useState("");
  const [directText, setDirectText] = useState("");
  const [directBusy, setDirectBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const result = await readResult<{ groups: GroupView[] }>(await apiFetch("/api/groups"));
        if (!alive || !result.ok || !result.data) return;
        setGroups(result.data.groups);
        setToSection((current) => (result.data!.groups.some((group) => group.id === current) ? current : (result.data!.groups[0]?.id ?? "")));
      } catch {
        /* بدون مجموعات لا يظهر نموذج الإرسال */
      }
    })();
    return () => {
      alive = false;
    };
  }, [apiFetch]);

  const load = useCallback(async () => {
    try {
      const result = await readResult<Payload>(await apiFetch("/api/notifications"));
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الرسائل");
      setData(result.data);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحميل الرسائل");
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  useRealtimeRefresh(() => void load(), ["notification"]);

  const sendDirect = async () => {
    if (directBusy || !directText.trim() || !toSection) return;
    setDirectBusy(true);
    try {
      const result = await readResult<unknown>(
        await apiFetch("/api/messages/direct", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sectionId: toSection, text: directText }) }),
      );
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر إرسال الرسالة");
        return;
      }
      toast.success("وصلت رسالتك إلى المدرس");
      setDirectText("");
      void load();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setDirectBusy(false);
    }
  };

  const mark = async (body: { id?: string; all?: boolean }) => {
    try {
      await apiFetch("/api/notifications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    } catch {
      /* يُعاد التحميل */
    }
    void load();
  };

  const sendReply = async (messageId: string) => {
    if (busy || !text.trim()) return;
    setBusy(true);
    try {
      const result = await readResult<unknown>(
        await apiFetch("/api/messages/reply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messageId, text }) }),
      );
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر إرسال الرد");
        return;
      }
      toast.success("وصل ردّك إلى المدرس");
      setText("");
      setReplyFor(null);
      void load();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setBusy(false);
    }
  };

  if (error && !data) {
    return (
      <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
        {error}
      </p>
    );
  }
  if (!data) {
    return (
      <p className="flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
        <Spinner /> جارٍ التحميل…
      </p>
    );
  }

  return (
    <section className="space-y-4" aria-label="رسائلي" data-testid="student-messages">
      <SectionTitle
        icon={Mail}
        title={`رسائلي وإشعاراتي (${data.notifications.length})`}
        hint="كل ما يصلك من مدرسيك: رسائل، مواد جديدة، كويزات، تحديثات المجموعة، والغياب."
        action={
          data.unread > 0 ? (
            <Button small tone="ghost" onClick={() => void mark({ all: true })} data-testid="mark-all-read">
              <CheckCheck className="h-3.5 w-3.5" aria-hidden /> تعليم الكل كمقروء ({data.unread})
            </Button>
          ) : undefined
        }
      />
      {groups.length > 0 ? (
        <div className="rounded-2xl border border-emerald-900/50 bg-gradient-to-br from-emerald-600 via-emerald-700 to-emerald-900 p-4 text-white shadow-lift" data-testid="direct-compose">
          <h3 className="flex items-center gap-2 text-base font-extrabold text-white">
            <Send className="h-4 w-4" aria-hidden /> راسل مدرسك
          </h3>
          <p className="mt-1 text-xs leading-6 text-white/90">تصل رسالتك إلى مدرس المجموعة وحده ولا يراها زملاؤك. تُحفظ الرسائل ولا يمكن حذفها بعد الإرسال.</p>
          <div className="mt-2 space-y-2">
            {groups.length > 1 ? (
              <select value={toSection} onChange={(event) => setToSection(event.target.value)} className={INPUT_CLASS} aria-label="المجموعة">
                {groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name} — {group.courseCode}
                  </option>
                ))}
              </select>
            ) : (
              <p className="text-xs font-semibold text-white">
                إلى: {groups[0]?.teacherName} — {groups[0]?.name}
              </p>
            )}
            <textarea className={`${INPUT_CLASS} min-h-20`} value={directText} maxLength={MESSAGE_BODY_MAX} onChange={(event) => setDirectText(event.target.value)} placeholder="اكتب رسالتك للمدرس…" aria-label="نص الرسالة للمدرس" data-testid="direct-text" />
            <div className="flex justify-end">
              <Button tone="light" small busy={directBusy} disabled={!directText.trim()} onClick={() => void sendDirect()} data-testid="direct-send">
                <Send className="h-3.5 w-3.5" aria-hidden /> إرسال إلى المدرس
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {data.sent.length > 0 ? (
        <section aria-label="رسائلي المرسلة" data-testid="direct-sent">
          <h3 className="mb-2 text-sm font-extrabold text-ink-900">رسائلي المرسلة إلى المدرس ({data.sent.length})</h3>
          <ul className="space-y-1.5">
            {data.sent.slice(0, 10).map((item) => (
              <li key={item.id} className="rounded-xl border border-ink-200 bg-white p-2.5 text-sm">
                <p className="whitespace-pre-wrap leading-7 text-ink-800">{item.text}</p>
                <p className="mt-1 text-xs text-ink-500">
                  {item.sectionName} · {formatWhen(item.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {data.notifications.length === 0 ? (
        <EmptyState icon={BellRing} tone="sky" title="لا رسائل بعد" text="عندما يرسل مدرسك رسالة أو يضيف مادة أو يطلق كويزاً ستظهر هنا." />
      ) : (
        <ul className="space-y-3">
          {data.notifications.map((note) => {
            const style = TONE_STYLES[KIND_TONES[note.kind]];
            const unread = note.readAt === null;
            const replies = data.replies.filter((reply) => reply.parentId === note.messageId);
            const canReply = note.kind === "message" && Boolean(note.messageId);
            return (
              <li key={note.id} className={`rounded-2xl border p-3 ${style.card.split(" ").filter((c) => !c.startsWith("hover:")).join(" ")} ${unread ? "ring-4 ring-amber-300/70" : "opacity-95"}`} data-testid="student-message-item">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-white">
                    {unread ? <span className="me-1.5 inline-block h-2 w-2 rounded-full bg-amber-300" aria-label="غير مقروء" /> : null}
                    {note.title}
                  </p>
                  <span className="flex items-center gap-2 text-xs text-white/85">
                    <span className={note.kind === "absence" ? "chip bg-rose-600 text-white ring-2 ring-white" : `chip bg-white ${style.accent}`} data-testid={note.kind === "absence" ? "absence-badge" : undefined}>{KIND_LABELS[note.kind]}</span>
                    <time dateTime={note.createdAt}>{formatWhen(note.createdAt)}</time>
                  </span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-sm text-white">{note.message}</p>
                <p className="mt-1 text-xs text-white/85">من: {note.senderName}</p>
                {replies.length > 0 ? (
                  <ul className="mt-2 space-y-1 border-t border-white/30 pt-2" aria-label="ردودك">
                    {replies.map((reply) => (
                      <li key={reply.id} className="rounded-lg bg-white/80 p-2 text-sm text-ink-800">
                        <span className="font-bold">ردّك: </span>
                        {reply.text}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="mt-2 flex flex-wrap gap-2">
                  {unread ? (
                    <Button small onClick={() => void mark({ id: note.id })}>
                      تعليم كمقروء
                    </Button>
                  ) : null}
                  {canReply && replyFor !== note.id ? (
                    <Button small tone="primary" onClick={() => { setReplyFor(note.id); setText(""); }} data-testid="student-message-reply">
                      <Send className="h-3.5 w-3.5" aria-hidden /> رد
                    </Button>
                  ) : null}
                </div>
                {replyFor === note.id && note.messageId ? (
                  <div className="mt-2 space-y-2">
                    <textarea className={`${INPUT_CLASS} min-h-20`} value={text} maxLength={REPLY_MAX} onChange={(event) => setText(event.target.value)} placeholder="اكتب ردك للمدرس…" aria-label="نص الرد" data-testid="student-reply-text" />
                    <div className="flex gap-2">
                      <Button tone="primary" small busy={busy} onClick={() => void sendReply(note.messageId as string)} data-testid="student-reply-send">
                        إرسال الرد
                      </Button>
                      <Button small tone="ghost" onClick={() => setReplyFor(null)}>
                        إلغاء
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
