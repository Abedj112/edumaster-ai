"use client";

/**
 * اسأل بسرية: رسالة خاصة إلى رئيس القسم وحده (لا يراها زملاؤك ولا مدرسو المساقات ولا ضمان الجودة).
 * الرسالة معرَّفة بالاسم دائماً: يرى رئيس القسم اسمك ورقمك الجامعي، وتجد الرد هنا في حسابك. لا يوجد إرسال مجهول.
 * يستطيع رئيس القسم حذف الرسالة نهائياً بعد الاطلاع عليها (فتختفي أيضاً من «رسائلي»).
 */

import { Lock, Send, UserRound } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { readResult, useSession } from "@/components/session/SessionProvider";
import { postJson } from "@/components/student/parts";
import { Button, Spinner, useToast } from "@/components/ui";
import type { ConfidentialStudentView } from "@/lib/confidential";

const SUBJECT_MAX = 120;
const TEXT_MAX = 4000;

const STATUS_LABEL: Record<ConfidentialStudentView["status"], string> = { new: "أُرسلت", read: "قُرئت", answered: "تم الرد" };
const STATUS_STYLE: Record<ConfidentialStudentView["status"], string> = { new: "bg-ink-700 text-white", read: "bg-sky-700 text-white", answered: "bg-emerald-700 text-white" };

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

function MessageThread({ message }: { message: ConfidentialStudentView }) {
  return (
    <article className="rounded-2xl border border-ink-200 bg-white p-4" data-testid="confidential-thread">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-extrabold text-ink-900">{message.subject}</h3>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS_STYLE[message.status]}`}>{STATUS_LABEL[message.status]}</span>
      </header>
      <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-ink-800">{message.text}</p>
      <p className="mt-1 text-xs text-ink-500">أُرسلت باسمك · {formatDate(message.createdAt)}</p>
      {message.replies.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {message.replies.map((reply) => (
            <li key={reply.id} className="rounded-xl border border-emerald-900 bg-emerald-700 p-3 text-white" data-testid="confidential-reply">
              <p className="text-xs font-bold text-emerald-50">رد رئيس القسم · {formatDate(reply.createdAt)}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-7">{reply.text}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-xs text-ink-500">لم يصل رد بعد.</p>
      )}
    </article>
  );
}

export default function ConfidentialAsk() {
  const { apiFetch } = useSession();
  const toast = useToast();
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [mine, setMine] = useState<ConfidentialStudentView[] | null>(null);

  const loadMine = useCallback(async () => {
    try {
      const result = await readResult<{ messages: ConfidentialStudentView[] }>(await apiFetch("/api/messages/confidential?mine=1"));
      setMine(result.ok && result.data ? result.data.messages : []);
    } catch {
      setMine([]);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadMine();
  }, [loadMine]);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (subject.trim().length < 3 || text.trim().length < 10) {
      toast.error("اكتب عنواناً ونصاً واضحين (10 أحرف على الأقل للنص)");
      return;
    }
    setSending(true);
    try {
      const result = await readResult<{ message: ConfidentialStudentView }>(
        await postJson(apiFetch, "/api/messages/confidential", { subject: subject.trim(), text: text.trim() }),
      );
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر إرسال الرسالة");
        return;
      }
      setSubject("");
      setText("");
      toast.success("وصلت رسالتك لرئيس القسم باسمك");
      void loadMine();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setSending(false);
    }
  };

  return (
    <section aria-label="اسأل بسرية" className="space-y-5" data-testid="confidential-ask">
      <div className="overflow-hidden rounded-2xl border border-brand-900 bg-white shadow-sm">
        <div className="bg-gradient-to-l from-brand-500 via-brand-700 to-brand-900 px-4 py-3 text-white sm:px-5">
          <h2 className="flex items-center gap-2 text-lg font-extrabold">
            <Lock className="h-5 w-5" aria-hidden />
            اسأل بسرية — رسالة خاصة إلى رئيس القسم
          </h2>
          <p className="mt-1 text-sm leading-7 text-white/95">رسالة خاصة بينك وبين رئيس القسم وحده؛ لا يراها زملاؤك ولا مدرسو المساقات.</p>
        </div>
        <form onSubmit={(event) => void submit(event)} className="space-y-3 p-4 sm:p-5">
          <p className="flex items-start gap-2 rounded-xl border border-brand-900 bg-brand-800 p-3 text-sm leading-7 text-white" data-testid="confidential-identity-note">
            <UserRound className="mt-1 h-4 w-4 shrink-0" aria-hidden />
            <span>رسالتك خاصة برئيس القسم، ويظهر له اسمك ورقمك الجامعي مع كل رسالة. لا يمكن إرسالها دون اسم، وتجد الرد هنا في حسابك.</span>
          </p>
          <label className="block text-sm">
            <span className="mb-1 block font-semibold text-ink-700">العنوان</span>
            <input
              value={subject}
              onChange={(event) => setSubject(event.target.value.slice(0, SUBJECT_MAX))}
              className="w-full rounded-xl border border-ink-300 bg-white px-3.5 py-2.5 text-sm text-ink-900 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100"
              data-testid="confidential-subject"
              autoComplete="off"
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-semibold text-ink-700">رسالتك</span>
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value.slice(0, TEXT_MAX))}
              rows={6}
              className="w-full rounded-xl border border-ink-300 bg-white px-3.5 py-2.5 text-base leading-7 text-ink-900 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100"
              data-testid="confidential-text"
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="ltr text-xs text-ink-500">
              {text.length}/{TEXT_MAX}
            </span>
            <Button type="submit" tone="primary" busy={sending} disabled={subject.trim().length < 3 || text.trim().length < 10} data-testid="confidential-send">
              <Send className="h-4 w-4" aria-hidden />
              إرسال باسمي
            </Button>
          </div>
          <p className="text-xs leading-6 text-ink-500">لا يمكن تعديل الرسالة بعد إرسالها، وقد يحذفها رئيس القسم بعد الاطلاع عليها فتختفي من هنا.</p>
        </form>
      </div>

      <div className="space-y-3">
        <h3 className="text-base font-extrabold text-ink-900">رسائلي إلى رئيس القسم</h3>
        {mine === null ? (
          <p className="flex items-center gap-2 text-sm text-ink-500" role="status">
            <Spinner /> جارٍ التحميل…
          </p>
        ) : mine.length === 0 ? (
          <p className="rounded-xl border border-dashed border-ink-300 bg-white p-4 text-sm text-ink-600">لا رسائل مرسلة بعد. رسائلك وردودها ستظهر هنا.</p>
        ) : (
          mine.map((message) => <MessageThread key={message.id} message={message} />)
        )}
      </div>
    </section>
  );
}
