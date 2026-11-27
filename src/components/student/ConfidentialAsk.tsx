"use client";

/**
 * اسأل بسرية: رسالة إلى رئيس القسم وحده (لا يراها المدرس ولا الزملاء ولا ضمان الجودة).
 *  • «مجهول تماماً»: لا يُحفظ اسمك ولا رقمك الجامعي ولا أي معرّف لحسابك؛ تتابع الرد بإيصال يظهر لك مرة واحدة فقط.
 *  • «باسمي»: يصل رئيس القسم اسمك ورقمك الجامعي، وتجد الرد هنا في حسابك.
 * الرسائل سجل دائم لا يُحذف بعد الإرسال.
 */

import { CheckCircle2, Copy, EyeOff, Lock, Search, Send, UserRound } from "lucide-react";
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
      <p className="mt-1 text-xs text-ink-500">{message.isAnonymous ? "مجهولة" : "باسمك"} · {formatDate(message.createdAt)}</p>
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
  const [anonymous, setAnonymous] = useState(true);
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [ticket, setTicket] = useState<string | null>(null);
  const [mine, setMine] = useState<ConfidentialStudentView[] | null>(null);
  const [trackInput, setTrackInput] = useState("");
  const [tracking, setTracking] = useState(false);
  const [tracked, setTracked] = useState<ConfidentialStudentView | null>(null);
  const [trackError, setTrackError] = useState<string | null>(null);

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
      const result = await readResult<{ message: ConfidentialStudentView; ticket: string | null }>(
        await postJson(apiFetch, "/api/messages/confidential", { subject: subject.trim(), text: text.trim(), anonymous }),
      );
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر إرسال الرسالة");
        return;
      }
      setSubject("");
      setText("");
      setTicket(result.data.ticket);
      toast.success(anonymous ? "وصلت رسالتك لرئيس القسم دون أي أثر لهويتك" : "وصلت رسالتك لرئيس القسم");
      if (!anonymous) void loadMine();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setSending(false);
    }
  };

  const copyTicket = async (): Promise<void> => {
    if (!ticket) return;
    try {
      await navigator.clipboard.writeText(ticket);
      toast.success("نُسخ الإيصال");
    } catch {
      toast.error("تعذّر النسخ تلقائياً؛ انسخه يدوياً");
    }
  };

  const track = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const value = trackInput.trim();
    if (value.length < 8) return;
    setTracking(true);
    setTrackError(null);
    setTracked(null);
    try {
      const result = await readResult<{ message: ConfidentialStudentView }>(await postJson(apiFetch, "/api/messages/confidential/track", { ticket: value }));
      if (!result.ok || !result.data) setTrackError(result.error ?? "لا توجد رسالة بهذا الإيصال");
      else setTracked(result.data.message);
    } catch {
      setTrackError("تعذّر الاتصال بالخادم");
    } finally {
      setTracking(false);
    }
  };

  return (
    <section aria-label="اسأل بسرية" className="space-y-5" data-testid="confidential-ask">
      <div className="overflow-hidden rounded-2xl border border-brand-900 bg-white shadow-sm">
        <div className="bg-gradient-to-l from-brand-500 via-brand-700 to-brand-900 px-4 py-3 text-white sm:px-5">
          <h2 className="flex items-center gap-2 text-lg font-extrabold">
            <Lock className="h-5 w-5" aria-hidden />
            اسأل بسرية — إلى رئيس القسم
          </h2>
          <p className="mt-1 text-sm leading-7 text-white/95">رسالتك تصل رئيس القسم وحده. لا يراها مدرسو المساقات ولا زملاؤك.</p>
        </div>
        <form onSubmit={(event) => void submit(event)} className="space-y-3 p-4 sm:p-5">
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="طريقة الإرسال">
            <button
              type="button"
              role="radio"
              aria-checked={anonymous}
              onClick={() => setAnonymous(true)}
              className={`flex items-start gap-2 rounded-xl border p-3 text-start transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${anonymous ? "border-violet-950 bg-violet-800 text-white" : "border-ink-300 bg-white text-ink-800 hover:border-violet-700"}`}
              data-testid="confidential-mode-anonymous"
            >
              <EyeOff className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
              <span>
                <span className="block text-sm font-extrabold">مجهول تماماً</span>
                <span className={`block text-xs leading-6 ${anonymous ? "text-white/90" : "text-ink-600"}`}>لا يُحفظ اسمك ولا رقمك الجامعي ولا أي معرّف لحسابك. تتابع الرد بإيصال.</span>
              </span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={!anonymous}
              onClick={() => setAnonymous(false)}
              className={`flex items-start gap-2 rounded-xl border p-3 text-start transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${!anonymous ? "border-brand-950 bg-brand-800 text-white" : "border-ink-300 bg-white text-ink-800 hover:border-brand-700"}`}
              data-testid="confidential-mode-named"
            >
              <UserRound className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
              <span>
                <span className="block text-sm font-extrabold">باسمي</span>
                <span className={`block text-xs leading-6 ${!anonymous ? "text-white/90" : "text-ink-600"}`}>يرى رئيس القسم اسمك ورقمك الجامعي، وتجد الرد هنا في حسابك.</span>
              </span>
            </button>
          </div>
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
              {anonymous ? "إرسال دون كشف هويتي" : "إرسال باسمي"}
            </Button>
          </div>
          <p className="text-xs leading-6 text-ink-500">الرسائل سجل دائم: لا يمكن حذفها أو تعديلها بعد الإرسال.</p>
        </form>
      </div>

      {ticket ? (
        <div className="rounded-2xl border border-amber-950 bg-amber-700 p-4 text-white" role="alert" data-testid="confidential-ticket">
          <p className="flex items-center gap-2 text-sm font-extrabold">
            <CheckCircle2 className="h-5 w-5" aria-hidden />
            احفظ إيصال المتابعة الآن — لن يُعرض مرة أخرى
          </p>
          <p className="mt-1 text-xs leading-6 text-white/95">لا نخزّن ما يربطك بالرسالة، فهذا الإيصال هو الطريقة الوحيدة لقراءة الرد.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code className="ltr select-all rounded-lg bg-white px-3 py-2 text-base font-extrabold tracking-wider text-ink-900" data-testid="confidential-ticket-value">
              {ticket}
            </code>
            <Button onClick={() => void copyTicket()} small>
              <Copy className="h-3.5 w-3.5" aria-hidden />
              نسخ
            </Button>
            <Button onClick={() => setTicket(null)} small>
              حفظته
            </Button>
          </div>
        </div>
      ) : null}

      <div className="rounded-2xl border border-ink-200 bg-white p-4 sm:p-5">
        <h3 className="flex items-center gap-2 text-base font-extrabold text-ink-900">
          <Search className="h-4 w-4" aria-hidden />
          تتبّع رسالة مجهولة
        </h3>
        <form onSubmit={(event) => void track(event)} className="mt-3 flex flex-wrap gap-2">
          <input
            value={trackInput}
            onChange={(event) => setTrackInput(event.target.value)}
            placeholder="CF-XXXXXXXXXXXX"
            className="ltr min-w-0 flex-1 rounded-xl border border-ink-300 bg-white px-3.5 py-2.5 text-sm text-ink-900 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100"
            aria-label="إيصال المتابعة"
            autoComplete="off"
            spellCheck={false}
            data-testid="confidential-track-input"
          />
          <Button type="submit" busy={tracking} disabled={trackInput.trim().length < 8} data-testid="confidential-track-btn">
            بحث
          </Button>
        </form>
        {trackError ? <p className="mt-2 text-sm font-semibold text-rose-800" role="alert">{trackError}</p> : null}
        {tracked ? (
          <div className="mt-3">
            <MessageThread message={tracked} />
          </div>
        ) : null}
      </div>

      <div className="space-y-3">
        <h3 className="text-base font-extrabold text-ink-900">رسائلي المرسلة باسمي</h3>
        {mine === null ? (
          <p className="flex items-center gap-2 text-sm text-ink-500" role="status">
            <Spinner /> جارٍ التحميل…
          </p>
        ) : mine.length === 0 ? (
          <p className="rounded-xl border border-dashed border-ink-300 bg-white p-4 text-sm text-ink-600">لا رسائل مرسلة باسمك. الرسائل المجهولة لا تظهر هنا عمداً؛ تابعها بإيصالها.</p>
        ) : (
          mine.map((message) => <MessageThread key={message.id} message={message} />)
        )}
      </div>
    </section>
  );
}
