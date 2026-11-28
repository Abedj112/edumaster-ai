"use client";

/**
 * سؤال مجهول للمدرس في المحاضرة: خانة لإرسال سؤال أثناء المحاضرة دون أن يظهر اسمك للمدرس أو لزملائك.
 * السؤال يصل إلى المدرس وحده؛ لا يرى الزملاء أي سؤال، ولا يمكن حذف الأسئلة بعد إرسالها (سجل دائم).
 */

import { CheckCircle2, EyeOff, Send } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { EmptyState } from "@/components/cards";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { useGroups } from "@/components/useGroups";
import { GROUP_PARAM } from "@/lib/navigation";
import { useSearchParams } from "next/navigation";
import { postJson } from "@/components/student/parts";
import { Button, Spinner, useToast } from "@/components/ui";
import type { GroupView } from "@/lib/groupViews";

const MAX = 400;

export default function AnonAskBox({ compact = false }: { compact?: boolean }) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const { groups } = useGroups();
  const preferred = useSearchParams().get(GROUP_PARAM);
  const [sectionId, setSectionId] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sentCount, setSentCount] = useState(0);
  const area = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!groups) return;
    setSectionId((current) => (groups.some((group) => group.id === current) ? current : (groups.find((group) => group.id === preferred)?.id ?? groups[0]?.id ?? "")));
  }, [groups, preferred]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (value.length < 3) {
      toast.error("اكتب سؤالك أولاً");
      return;
    }
    setSending(true);
    try {
      const result = await readResult<unknown>(await postJson(apiFetch, "/api/anon-questions", { sectionId, text: value }));
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر إرسال السؤال");
        return;
      }
      setText("");
      setSentCount((count) => count + 1);
      toast.success("وصل سؤالك للمدرس دون اسمك");
      area.current?.focus();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setSending(false);
    }
  };

  if (groups === null) {
    return (
      <p className="flex items-center justify-center gap-2 p-6 text-ink-500" role="status">
        <Spinner /> جارٍ التحميل…
      </p>
    );
  }
  if (groups.length === 0) {
    return <EmptyState icon={EyeOff} tone="violet" title="انضم إلى مجموعة أولاً" text="تحتاج لمجموعة لإرسال أسئلتك لمدرسها. اكتب كود الانضمام من صفحة «دراستي»." actionLabel="الذهاب إلى دراستي" actionHref="/student?tab=home" />;
  }

  return (
    <section aria-label="سؤال مجهول للمدرس في المحاضرة" className="space-y-4" data-testid="anon-ask">
      <div className="rounded-2xl border border-violet-300 border-t-4 border-t-violet-700 bg-white p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-lg font-extrabold text-violet-950">
          <EyeOff className="h-5 w-5" aria-hidden />
          سؤال مجهول للمدرس في المحاضرة
        </h2>
        <p className="mt-1 text-sm leading-7 text-violet-900">لا يظهر اسمك للمدرس ولا لزملائك، ولا يُحفظ ما يدل عليك. يصل سؤالك إلى المدرس وحده ولا يراه أي طالب. تُحفظ الأسئلة ولا يمكن حذفها بعد الإرسال.</p>
        <form onSubmit={submit} className="mt-3 space-y-3">
          {groups.length > 1 && !groups.some((group) => group.id === preferred) ? (
            <select value={sectionId} onChange={(event) => setSectionId(event.target.value)} className="w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm" aria-label="المجموعة">
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name} — {group.courseCode}
                </option>
              ))}
            </select>
          ) : (
            <p className="text-xs font-semibold text-violet-800">
              إلى: {(groups.find((group) => group.id === sectionId) ?? groups[0])?.name} — <span className="ltr inline-block">{(groups.find((group) => group.id === sectionId) ?? groups[0])?.courseCode}</span>
            </p>
          )}
          <textarea
            ref={area}
            value={text}
            onChange={(event) => setText(event.target.value.slice(0, MAX))}
            rows={compact ? 3 : 4}
            className="w-full rounded-xl border border-violet-200 bg-white px-3 py-2.5 text-base leading-7 text-ink-900 placeholder:text-ink-400 focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-200"
            placeholder="اكتب سؤالك هنا…"
            aria-label="نص السؤال"
            data-testid="anon-text"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="ltr text-xs text-ink-500">
              {text.length}/{MAX}
            </span>
            <Button type="submit" tone="primary" busy={sending} disabled={text.trim().length < 3} data-testid="anon-send">
              <Send className="h-4 w-4" aria-hidden />
              إرسال بسرية
            </Button>
          </div>
        </form>
        {sentCount > 0 ? (
          <p className="mt-3 flex items-center gap-1.5 text-sm font-bold text-emerald-800" aria-live="polite">
            <CheckCircle2 className="h-4 w-4" aria-hidden />
            أُرسل {sentCount === 1 ? "سؤالك" : `${sentCount} أسئلة`} إلى المدرس.
          </p>
        ) : null}
      </div>

    </section>
  );
}
