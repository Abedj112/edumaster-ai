"use client";

/**
 * «المحاضرة الإلكترونية» للمدرس: يحفظ رابط Google Meet لمجموعته (يُتحقق أنه من meet.google.com)، ثم يبدأ البث بزر واحد
 * فيُخطَر الطلبة لحظياً وبنغمة ويدخلون من صفحتهم. جوجل لا تسمح بتضمين Meet داخل موقع، لذا يُفتح في تبويب جديد.
 */

import { CalendarClock, Check, Copy, ExternalLink, Link2, Play, Plus, Square, Trash2, Video } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import OnlineLectureCard from "@/components/OnlineLectureCard";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { GroupPicker, GroupsGate, pickInitialGroup, useGroupParam, useTeacherGroups } from "@/components/teacher/useTeacherGroups";
import { Button, Field, INPUT_CLASS, useToast } from "@/components/ui";
import type { OnlineLectureView } from "@/lib/onlineLecture";

interface Reply {
  lecture: OnlineLectureView | null;
  canManage: boolean;
  writable: boolean;
}

/** قيمة input من نوع datetime-local (توقيت الجهاز) ⇄ ISO. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function OnlineLecturePanel() {
  const { apiFetch } = useSession();
  const toast = useToast();
  const { groups, error: groupsError } = useTeacherGroups();
  const preferred = useGroupParam();
  const [sectionId, setSectionId] = useState("");
  const [data, setData] = useState<Reply | null>(null);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (groups && groups.length > 0 && !groups.some((group) => group.id === sectionId)) setSectionId(pickInitialGroup(groups, preferred));
  }, [groups, sectionId, preferred]);

  const load = useCallback(async () => {
    if (!sectionId) return;
    try {
      const result = await readResult<Reply>(await apiFetch(`/api/online-lecture?sectionId=${encodeURIComponent(sectionId)}`));
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر التحميل");
      setData(result.data);
      setUrl(result.data.lecture?.meetUrl ?? "");
      setTitle(result.data.lecture?.title ?? "");
      setWhen(toLocalInput(result.data.lecture?.scheduledAt ?? null));
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "تعذّر تحميل المحاضرة الإلكترونية");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiFetch, sectionId]);

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  const post = async (action: "save" | "start" | "end" | "clear", extra: Record<string, unknown> = {}): Promise<OnlineLectureView | null | undefined> => {
    setBusy(action);
    try {
      const result = await readResult<{ lecture: OnlineLectureView | null }>(await apiFetch("/api/online-lecture", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, sectionId, ...extra }) }));
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر تنفيذ العملية");
        return undefined;
      }
      setData((current) => (current ? { ...current, lecture: result.data!.lecture } : current));
      return result.data.lecture;
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
      return undefined;
    } finally {
      setBusy(null);
    }
  };

  const formValues = (): Record<string, unknown> => ({ meetUrl: url, title: title.trim() || undefined, scheduledAt: when ? new Date(when).toISOString() : undefined });

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    const lecture = await post("save", formValues());
    if (lecture) {
      setUrl(lecture.meetUrl ?? url);
      toast.success("تم حفظ رابط المحاضرة الإلكترونية");
    }
  };

  const start = async () => {
    const saved = await post("save", formValues());
    if (!saved) return;
    const started = await post("start");
    if (!started) return;
    toast.success("بدأت المحاضرة وأُخطر الطلبة");
    const opened = started.meetUrl ? window.open(started.meetUrl, "_blank", "noopener,noreferrer") : null;
    if (!opened) toast.info("اضغط «فتح Meet» للدخول إلى الاجتماع (المتصفح منع النافذة التلقائية)");
  };

  const end = async () => {
    const lecture = await post("end");
    if (lecture) toast.success("انتهت المحاضرة الإلكترونية");
  };

  const clear = async () => {
    const result = await post("clear");
    if (result === null) {
      setUrl("");
      setTitle("");
      setWhen("");
      toast.success("حُذف رابط المحاضرة");
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(data?.lecture?.meetUrl ?? "");
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      toast.success("تم نسخ رابط Meet");
    } catch {
      toast.error("تعذّر النسخ تلقائياً");
    }
  };

  if (!groups || groups.length === 0) return <GroupsGate groups={groups} error={groupsError} />;
  const lecture = data?.lecture ?? null;
  const writable = data?.writable ?? false;
  const live = lecture?.status === "live";

  return (
    <div className="space-y-5" data-testid="online-teacher">
      <GroupPicker groups={groups} value={sectionId} onChange={setSectionId} />

      <OnlineLectureCard lecture={lecture} hint="احفظ رابط Google Meet أدناه ثم ابدأ المحاضرة عندما تكون جاهزاً.">
        {lecture?.meetUrl ? (
          <>
            <a href={lecture.meetUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-xl border border-ink-200 bg-white px-4 py-2.5 text-sm font-extrabold text-ink-800 shadow-sm transition hover:-translate-y-0.5 hover:shadow focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400" data-testid="open-meet">
              <ExternalLink className="h-4 w-4" aria-hidden /> فتح Meet
            </a>
            <Button onClick={() => void copyLink()} aria-label="نسخ رابط Meet">
              {copied ? <Check className="h-4 w-4 text-emerald-600" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />} نسخ الرابط
            </Button>
          </>
        ) : null}
      </OnlineLectureCard>

      {!writable && data ? <p className="rounded-xl bg-amber-700 p-3 text-sm text-white ring-1 ring-amber-200">هذه المجموعة مؤرشفة (للقراءة فقط). استعدها من «إدارة المجموعات» لتعديل المحاضرة الإلكترونية.</p> : null}

      <form onSubmit={(event) => void save(event)} className="card space-y-4 p-5">
        <h3 className="flex items-center gap-2 text-base font-extrabold text-ink-900">
          <Link2 className="h-5 w-5 text-brand-600" aria-hidden /> رابط الاجتماع
        </h3>
        <Field label="رابط Google Meet">
          <input value={url} onChange={(event) => setUrl(event.target.value)} className={`${INPUT_CLASS} ltr`} placeholder="https://meet.google.com/abc-defg-hij" inputMode="url" autoComplete="off" disabled={!writable} data-testid="meet-url" />
        </Field>
        <a href="https://meet.google.com/new" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-bold text-brand-700 hover:underline">
          <Plus className="h-4 w-4" aria-hidden /> ليس لديك رابط؟ أنشئ اجتماعاً جديداً في Meet ثم الصق رابطه هنا
        </a>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="عنوان المحاضرة (اختياري)">
            <input value={title} onChange={(event) => setTitle(event.target.value)} className={INPUT_CLASS} maxLength={80} placeholder="مثال: مراجعة الوحدة الثانية" disabled={!writable} />
          </Field>
          <Field label="الموعد (اختياري)">
            <input type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} className={`${INPUT_CLASS} ltr`} disabled={!writable} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-4">
          <Button type="submit" busy={busy === "save"} disabled={!writable || !url.trim()}>
            <CalendarClock className="h-4 w-4" aria-hidden /> حفظ الرابط والموعد
          </Button>
          {live ? (
            <Button tone="danger" busy={busy === "end"} onClick={() => void end()} disabled={!writable} data-testid="end-online">
              <Square className="h-4 w-4" aria-hidden /> إنهاء المحاضرة
            </Button>
          ) : (
            <Button tone="primary" busy={busy === "start"} onClick={() => void start()} disabled={!writable || !url.trim()} data-testid="start-online">
              <Play className="h-4 w-4" aria-hidden /> ابدأ المحاضرة وأخطر الطلبة
            </Button>
          )}
          {lecture ? (
            <Button tone="ghost" className="ms-auto text-rose-700 hover:bg-rose-50" busy={busy === "clear"} onClick={() => void clear()} disabled={!writable}>
              <Trash2 className="h-4 w-4" aria-hidden /> حذف الرابط
            </Button>
          ) : null}
        </div>
        <p className="flex items-start gap-2 text-xs leading-6 text-ink-500">
          <Video className="mt-1 h-3.5 w-3.5 shrink-0" aria-hidden />
          لا يرى الطلبة الرابط إلا بعد أن تبدأ المحاضرة. يفتح Meet في تبويب جديد لأن جوجل تمنع تضمينه داخل مواقع أخرى. المسموح فقط روابط meet.google.com.
        </p>
      </form>
    </div>
  );
}
