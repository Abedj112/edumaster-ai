"use client";

/**
 * الرسائل والإشعارات: المدرس يرسل رسالة شخصية لكل المجموعة أو لطلاب محددين، ويرى سجلاً بكل ما أُرسل
 * (يدوياً أو تلقائياً: مادة/فصل جديد، كويز، تحديث المجموعة، غياب) مع عدد المستلمين والمطّلعين وردود الطلبة.
 */

import { Mail, MailOpen, Send } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import Avatar from "@/components/Avatar";
import { EmptyState, SectionTitle, TONE_STYLES } from "@/components/cards";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { GroupPicker, GroupsGate, useTeacherGroups, pickInitialGroup, useGroupParam } from "@/components/teacher/useTeacherGroups";
import { Button, Field, INPUT_CLASS, Spinner, useToast } from "@/components/ui";
import type { GroupMember } from "@/lib/groupViews";
import { KIND_LABELS, KIND_TONES } from "@/lib/notificationKinds";
import { MESSAGE_BODY_MAX, MESSAGE_TITLE_MAX } from "@/lib/messageLimits";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import type { InboxItem, MessageLogItem } from "@/lib/messages";

const POLL_MS = 8000;

function formatWhen(iso: string): string {
  return new Intl.DateTimeFormat("ar", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export default function MessagesPanel() {
  const { apiFetch } = useSession();
  const toast = useToast();
  const { groups, error: groupsError } = useTeacherGroups();
  const preferredGroup = useGroupParam();
  const [sectionId, setSectionId] = useState("");
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [log, setLog] = useState<{ items: MessageLogItem[]; inbox: InboxItem[]; unreadReplies: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [recipients, setRecipients] = useState<"all" | "some">("all");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (groups && groups.length > 0 && !groups.some((group) => group.id === sectionId)) setSectionId(pickInitialGroup(groups, preferredGroup));
  }, [groups, sectionId, preferredGroup]);

  const load = useCallback(async () => {
    if (!sectionId) return;
    const mine = ++seq.current;
    try {
      const result = await readResult<{ items: MessageLogItem[]; inbox: InboxItem[]; unreadReplies: number }>(await apiFetch(`/api/messages?sectionId=${encodeURIComponent(sectionId)}`));
      if (mine !== seq.current) return;
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل السجل");
      setLog({ items: result.data.items, inbox: result.data.inbox, unreadReplies: result.data.unreadReplies });
      setError(null);
    } catch (reason) {
      if (mine === seq.current) setError(reason instanceof Error ? reason.message : "تعذّر تحميل السجل");
    }
  }, [apiFetch, sectionId]);

  useEffect(() => {
    setLog(null);
    setPicked(new Set());
    setRecipients("all");
    setMembers([]);
    void load();
    if (!sectionId) return;
    void (async () => {
      try {
        const result = await readResult<{ members: GroupMember[] }>(await apiFetch(`/api/groups/${encodeURIComponent(sectionId)}`));
        if (result.ok && result.data) setMembers(result.data.members);
      } catch {
        /* قائمة الطلبة اختيارية: الإرسال لكل المجموعة يبقى متاحاً */
      }
    })();
  }, [apiFetch, load, sectionId]);

  useRealtimeRefresh(() => void load(), ["student_message"]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const send = async () => {
    if (busy) return;
    if (!title.trim() || !body.trim()) {
      toast.error("اكتب عنوان الرسالة ونصها");
      return;
    }
    if (recipients === "some" && picked.size === 0) {
      toast.error("اختر طالباً واحداً على الأقل");
      return;
    }
    setBusy(true);
    try {
      const result = await readResult<{ recipients: number; items: MessageLogItem[]; inbox: InboxItem[]; unreadReplies: number }>(
        await apiFetch("/api/messages", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sectionId, studentIds: recipients === "some" ? [...picked] : undefined, title, body }),
        }),
      );
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر إرسال الرسالة");
        return;
      }
      toast.success(`أُرسلت الرسالة إلى ${result.data.recipients} ${result.data.recipients === 1 ? "طالب" : "طلاب"}`);
      setTitle("");
      setBody("");
      setLog({ items: result.data.items, inbox: result.data.inbox, unreadReplies: result.data.unreadReplies });
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setBusy(false);
    }
  };

  const markRead = async (ids: string[]) => {
    if (ids.length === 0) return;
    try {
      await apiFetch("/api/messages", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) });
    } catch {
      /* يُعاد التحميل أدناه */
    }
    void load();
  };

  const replyTo = (item: InboxItem) => {
    if (item.sectionId !== sectionId) setSectionId(item.sectionId);
    setRecipients("some");
    setPicked(new Set([item.studentId]));
    setTitle(item.isReply ? `رد: ${item.title.replace(/^رد على:\s*/, "")}`.slice(0, MESSAGE_TITLE_MAX) : `رد على رسالتك`);
    document.querySelector('[data-testid="message-title"]')?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  if (!groups || groups.length === 0) return <GroupsGate groups={groups} error={groupsError} />;

  return (
    <div className="space-y-5" data-testid="messages-panel">
      <GroupPicker groups={groups} value={sectionId} onChange={setSectionId} />

      <section aria-label="الواردة من الطلبة" data-testid="teacher-inbox">
        <SectionTitle
          icon={MailOpen}
          title={`الواردة من الطلبة${log ? ` (${log.inbox.length})` : ""}`}
          hint="رسائلهم وردودهم تصلك أنت فقط ولا يراها أي طالب آخر. السجل دائم ولا يمكن حذفه."
          action={
            log && log.unreadReplies > 0 ? (
              <Button small tone="ghost" onClick={() => void markRead(log.inbox.filter((item) => !item.read).map((item) => item.id))}>
                تعليم الكل كمقروء ({log.unreadReplies})
              </Button>
            ) : undefined
          }
        />
        {log && log.inbox.length === 0 ? (
          <p className="rounded-xl border border-dashed border-ink-200 p-4 text-center text-sm text-ink-500">لا رسائل واردة بعد. عندما يراسلك طالب ستظهر هنا فوراً.</p>
        ) : (
          <ul className="space-y-2">
            {(log?.inbox ?? []).slice(0, 30).map((item) => (
              <li key={item.id} className={`rounded-2xl border bg-white p-3 ${item.read ? "border-ink-200" : "border-sky-300 ring-2 ring-sky-200"}`} data-testid="inbox-item">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <Avatar name={item.studentName} url={item.studentAvatarUrl} className="h-8 w-8" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-bold text-ink-900">{item.studentName}</span>
                      <span className="block text-xs text-ink-500">
                        {item.isReply ? "رد على رسالتك" : "رسالة جديدة"} · {item.sectionName}
                      </span>
                    </span>
                  </span>
                  <time className="text-xs text-ink-500" dateTime={item.createdAt}>
                    {formatWhen(item.createdAt)}
                  </time>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-ink-800">{item.text}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button small tone="primary" onClick={() => replyTo(item)} data-testid="inbox-reply">
                    <Send className="h-3.5 w-3.5" aria-hidden /> رد
                  </Button>
                  {!item.read ? (
                    <Button small onClick={() => void markRead([item.id])}>
                      تعليم كمقروء
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card space-y-3 p-4" aria-label="رسالة جديدة">
        <SectionTitle icon={Send} title="رسالة شخصية لطلبتك" hint="تصل الرسالة كإشعار خاص بكل طالب ويمكنه الرد عليها." />
        <Field label="العنوان">
          <input className={INPUT_CLASS} value={title} maxLength={MESSAGE_TITLE_MAX} onChange={(event) => setTitle(event.target.value)} placeholder="مثال: تذكير بموعد التسليم" data-testid="message-title" />
        </Field>
        <Field label="نص الرسالة" hint={`${body.length}/${MESSAGE_BODY_MAX}`}>
          <textarea className={`${INPUT_CLASS} min-h-24`} value={body} maxLength={MESSAGE_BODY_MAX} onChange={(event) => setBody(event.target.value)} data-testid="message-body" />
        </Field>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="المستلمون">
          {(["all", "some"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={recipients === mode}
              onClick={() => setRecipients(mode)}
              className={`rounded-xl border px-3 py-1.5 text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${recipients === mode ? "border-sky-500 bg-sky-700 text-white" : "border-ink-200 bg-white text-ink-700 hover:bg-ink-50"}`}
              data-testid={`message-recipients-${mode}`}
            >
              {mode === "all" ? `كل المجموعة (${members.length || groups.find((group) => group.id === sectionId)?.studentCount || 0})` : "طلاب محددون"}
            </button>
          ))}
        </div>
        {recipients === "some" ? (
          members.length === 0 ? (
            <p className="text-sm text-ink-500">لا يوجد طلبة في هذه المجموعة بعد.</p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2" data-testid="message-recipient-list">
              {members.map((member) => (
                <li key={member.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-ink-200 bg-white p-2 text-sm">
                    <input
                      type="checkbox"
                      checked={picked.has(member.id)}
                      onChange={(event) =>
                        setPicked((current) => {
                          const next = new Set(current);
                          if (event.target.checked) next.add(member.id);
                          else next.delete(member.id);
                          return next;
                        })
                      }
                    />
                    <Avatar name={member.name} url={member.avatarUrl} className="h-7 w-7" />
                    <span className="min-w-0 truncate font-semibold text-ink-800">{member.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          )
        ) : null}
        <div className="flex justify-end">
          <Button tone="primary" busy={busy} onClick={() => void send()} data-testid="message-send">
            <Send className="h-4 w-4" aria-hidden /> إرسال
          </Button>
        </div>
      </section>

      <section aria-label="سجل الرسائل">
        <SectionTitle
          icon={Mail}
          title={`سجل الرسائل والإشعارات${log ? ` (${log.items.length})` : ""}`}
          hint="يشمل ما أرسلته يدوياً وما أُرسل تلقائياً عند أي تحديث أو إضافة أو تسجيل غياب. سجل دائم لا يُحذف."
          action={
            undefined
          }
        />
        {error && !log ? (
          <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
            {error}
          </p>
        ) : log === null ? (
          <p className="flex items-center justify-center gap-2 p-6 text-ink-500" role="status">
            <Spinner /> جارٍ التحميل…
          </p>
        ) : log.items.length === 0 ? (
          <EmptyState icon={Mail} tone="emerald" title="لا رسائل بعد" text="عند إرسال رسالة أو رفع مادة أو إطلاق كويز أو تسجيل غياب ستظهر هنا." />
        ) : (
          <ul className="space-y-3" data-testid="message-log">
            {log.items.map((item) => {
              const style = TONE_STYLES[KIND_TONES[item.kind]];
              return (
                <li key={item.id} className={`rounded-2xl border p-3 ${style.card.split(" ").filter((c) => !c.startsWith("hover:")).join(" ")}`} data-testid="message-log-item">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-white">{item.title}</p>
                    <span className="flex items-center gap-2 text-xs text-white/85">
                      <span className={`chip bg-white ${style.accent}`}>{KIND_LABELS[item.kind]}</span>
                      <time dateTime={item.createdAt}>{formatWhen(item.createdAt)}</time>
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-white">{item.body}</p>
                  <p className="mt-2 text-xs text-white/85">
                    المستلمون: {item.recipientCount}
                    {item.recipientNames.length > 0 ? ` (${item.recipientNames.join("، ")}${item.recipientCount > item.recipientNames.length ? "…" : ""})` : ""} · اطّلع: {item.readCount}
                  </p>
                  {item.replies.length > 0 ? (
                    <ul className="mt-2 space-y-1.5 border-t border-white/30 pt-2" aria-label="ردود الطلبة">
                      {item.replies.map((reply) => (
                        <li key={reply.id} className={`rounded-lg bg-white p-2 text-sm ${reply.read ? "" : "ring-2 ring-amber-300"}`}>
                          <span className="font-bold text-ink-800">{reply.studentName}: </span>
                          <span className="text-ink-800">{reply.text}</span>
                          {!reply.read ? (
                            <button type="button" className="ms-2 text-xs font-bold text-sky-700 underline" onClick={() => void markRead([reply.id])}>
                              تعليم كمقروء
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
