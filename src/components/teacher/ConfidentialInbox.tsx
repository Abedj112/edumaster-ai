"use client";

/**
 * الرسائل الخاصة (رئيس القسم فقط): صندوق وارد برسائل الطلبة الموجَّهة إليه، واسم كل طالب ورقمه الجامعي ظاهران دائماً.
 * لا إرسال مجهول. تُعلَّم الرسالة «مقروءة» عند فتحها، ويجد الطالب الرد في حسابه. يحذف رئيس القسم رسالة أو كل الوارد نهائياً
 * بتأكيد سريع (تُؤرشَف نسخة كاملة قبل الحذف)، فلا يتراكم الوارد.
 */

import { Inbox, Lock, Send, UserRound } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { EmptyState } from "@/components/cards";
import { DeleteAllButton, DeleteItemButton } from "@/components/DeleteControls";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { Button, Spinner, useToast } from "@/components/ui";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import { useVisiblePolling } from "@/components/useVisiblePolling";
import type { ConfidentialDeskView } from "@/lib/confidential";

type Filter = "all" | "new" | "answered";
const POLL_MS = 15000;
const REPLY_MAX = 4000;

const STATUS_LABEL: Record<ConfidentialDeskView["status"], string> = { new: "جديدة", read: "مقروءة", answered: "تم الرد" };
const STATUS_STYLE: Record<ConfidentialDeskView["status"], string> = { new: "bg-rose-600 text-white", read: "bg-sky-700 text-white", answered: "bg-emerald-600 text-white" };

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

function MessageCard({ message, onRead, onReply, onDelete }: { message: ConfidentialDeskView; onRead: (id: string) => Promise<void>; onReply: (id: string, text: string) => Promise<boolean>; onDelete: (id: string) => Promise<void> }) {
  const [open, setOpen] = useState(message.status === "new");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);

  const toggle = (): void => {
    const next = !open;
    setOpen(next);
    if (next && message.status === "new") void onRead(message.id);
  };

  const send = async (): Promise<void> => {
    if (reply.trim().length < 2) return;
    setBusy(true);
    const ok = await onReply(message.id, reply.trim());
    setBusy(false);
    if (ok) setReply("");
  };

  return (
    <article className="rounded-2xl border border-ink-200 bg-white shadow-sm" data-testid="confidential-item">
      <button type="button" onClick={toggle} className="flex w-full items-start justify-between gap-3 rounded-2xl p-4 text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400" aria-expanded={open}>
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-800 px-2.5 py-0.5 text-xs font-bold text-white" data-testid="confidential-sender">
              <UserRound className="h-3 w-3" aria-hidden />
              {message.studentName}
              {message.studentNumber ? <span className="ltr"> · {message.studentNumber}</span> : null}
            </span>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS_STYLE[message.status]}`}>{STATUS_LABEL[message.status]}</span>
          </span>
          <span className="mt-1.5 block text-base font-extrabold text-ink-900">{message.subject}</span>
        </span>
        <span className="shrink-0 text-xs text-ink-500">{formatDate(message.createdAt)}</span>
      </button>
      {open ? (
        <div className="space-y-3 border-t border-ink-100 p-4">
          <p className="whitespace-pre-wrap text-sm leading-7 text-ink-800">{message.text}</p>
          {message.replies.length > 0 ? (
            <ul className="space-y-2">
              {message.replies.map((item) => (
                <li key={item.id} className="rounded-xl border border-emerald-900 bg-emerald-700 p-3 text-white">
                  <p className="text-xs font-bold text-emerald-50">ردّك · {formatDate(item.createdAt)}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-7">{item.text}</p>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="space-y-2">
            <textarea
              value={reply}
              onChange={(event) => setReply(event.target.value.slice(0, REPLY_MAX))}
              rows={3}
              placeholder="اكتب ردك للطالب…"
              className="w-full rounded-xl border border-ink-300 bg-white px-3.5 py-2.5 text-sm leading-7 text-ink-900 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100"
              aria-label="الرد"
              data-testid="confidential-reply-text"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <DeleteItemButton testId="confidential-delete" onConfirm={() => onDelete(message.id)} />
              <Button tone="primary" small busy={busy} disabled={reply.trim().length < 2} onClick={() => void send()} data-testid="confidential-reply-send">
                <Send className="h-3.5 w-3.5" aria-hidden />
                إرسال الرد
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
}

export default function ConfidentialInbox() {
  const { apiFetch } = useSession();
  const toast = useToast();
  const [messages, setMessages] = useState<ConfidentialDeskView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");

  const load = useCallback(async () => {
    try {
      const result = await readResult<{ messages: ConfidentialDeskView[] }>(await apiFetch("/api/messages/confidential"));
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الرسائل");
      setMessages(result.data.messages);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحميل الرسائل");
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
  }, [load]);
  useVisiblePolling(() => void load(), POLL_MS);

  useRealtimeRefresh(() => void load(), ["confidential_message"]);

  const patch = useCallback(
    async (id: string, body: { action: "read" } | { action: "reply"; text: string }): Promise<ConfidentialDeskView | null> => {
      /* «قراءة» تظهر فوراً قبل رد الخادم، وتُسترجَع عند الفشل. */
      const revert = (): void => setMessages((current) => (current ? current.map((item) => (item.id === id && item.status === "read" && body.action === "read" ? { ...item, status: "new" as const } : item)) : current));
      if (body.action === "read") {
        setMessages((current) => (current ? current.map((item) => (item.id === id && item.status === "new" ? { ...item, status: "read" as const } : item)) : current));
      }
      try {
        const result = await readResult<{ message: ConfidentialDeskView }>(
          await apiFetch(`/api/messages/confidential/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
        );
        if (!result.ok || !result.data) {
          toast.error(result.error ?? "تعذّر تحديث الرسالة");
          revert();
          return null;
        }
        const updated = result.data.message;
        setMessages((current) => (current ? current.map((item) => (item.id === id ? updated : item)) : current));
        return updated;
      } catch {
        toast.error("تعذّر الاتصال بالخادم");
        revert();
        return null;
      }
    },
    [apiFetch, toast],
  );

  const onRead = useCallback(async (id: string) => void (await patch(id, { action: "read" })), [patch]);
  const onReply = useCallback(
    async (id: string, text: string) => {
      const updated = await patch(id, { action: "reply", text });
      if (updated) toast.success("أُرسل الرد");
      return updated !== null;
    },
    [patch, toast],
  );

  const onDelete = useCallback(
    async (id: string) => {
      try {
        const result = await readResult<{ deleted: number }>(await apiFetch(`/api/messages/confidential/${encodeURIComponent(id)}`, { method: "DELETE" }));
        if (!result.ok) {
          toast.error(result.error ?? "تعذّر حذف الرسالة");
          return;
        }
        setMessages((current) => (current ? current.filter((item) => item.id !== id) : current));
        toast.success("حُذفت الرسالة نهائياً");
      } catch {
        toast.error("تعذّر الاتصال بالخادم");
      }
    },
    [apiFetch, toast],
  );
  const onDeleteAll = useCallback(async () => {
    try {
      const result = await readResult<{ deleted: number }>(await apiFetch("/api/messages/confidential", { method: "DELETE" }));
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر حذف الرسائل");
        return;
      }
      setMessages([]);
      toast.success(`حُذفت ${result.data?.deleted ?? 0} رسالة نهائياً`);
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    }
  }, [apiFetch, toast]);

  const counts = useMemo(() => {
    const list = messages ?? [];
    return { all: list.length, new: list.filter((item) => item.status === "new").length, answered: list.filter((item) => item.status === "answered").length };
  }, [messages]);
  const visible = useMemo(() => (messages ?? []).filter((item) => (filter === "all" ? true : filter === "new" ? item.status === "new" : item.status === "answered")), [messages, filter]);

  if (error && !messages) {
    return (
      <div className="card flex items-center gap-2 p-6 text-rose-800" role="alert">
        <Lock className="h-5 w-5" aria-hidden />
        {error}
      </div>
    );
  }
  if (!messages) {
    return (
      <div className="card flex items-center justify-center gap-2 p-10 text-ink-500" role="status">
        <Spinner className="h-5 w-5" /> جارٍ التحميل…
      </div>
    );
  }

  return (
    <section aria-label="الرسائل السرية" className="space-y-4" data-testid="confidential-inbox">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="تصفية الرسائل">
        {([
          ["all", `الكل (${counts.all})`],
          ["new", `جديدة (${counts.new})`],
          ["answered", `تم الرد (${counts.answered})`],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={filter === value}
            onClick={() => setFilter(value)}
            className={`rounded-full px-3.5 py-1.5 text-sm font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${filter === value ? "bg-brand-800 text-white" : "border border-ink-300 bg-white text-ink-800 hover:border-brand-600"}`}
          >
            {label}
          </button>
        ))}
        <span className="ms-auto flex flex-wrap items-center gap-2">
          <DeleteAllButton count={counts.all} question="حذف كل الرسائل السرية نهائياً؟" label="حذف الكل" testId="confidential-delete-all" onConfirm={onDeleteAll} />
        </span>
      </div>
      {visible.length === 0 ? (
        <EmptyState icon={Inbox} tone="violet" title={messages.length === 0 ? "لا رسائل سرية بعد" : "لا رسائل في هذا التصنيف"} text="حين يرسل طالب رسالة عبر «اسأل بسرية» ستصلك هنا فوراً، مجهولةً أو باسمه حسب اختياره." />
      ) : (
        visible.map((message) => <MessageCard key={message.id} message={message} onRead={onRead} onReply={onReply} onDelete={onDelete} />)
      )}
    </section>
  );
}
