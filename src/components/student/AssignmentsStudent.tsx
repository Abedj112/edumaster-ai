"use client";

/**
 * الواجبات (الطالب): واجبات مجموعته المفتوحة والمغلقة مع التعليمات والموعد وملف الدكتور وحالة تسليمه
 * («لم يُسلَّم بعد» / «تم التسليم ✓» / «متأخر» / «تم التقييم»). نموذج التسليم يرفع ملفاً حتى 25MB بشريط نسبة مئوية،
 * ويستبدل الطالب ملفه قبل الموعد النهائي ما دام الواجب مفتوحاً وغير مقيَّم. الدرجة وملاحظة المدرس تظهر بعد التقييم.
 * التصميم متجاوب بالكامل (عمود واحد على الهاتف).
 */

import { CalendarClock, CheckCircle2, ClipboardList, FileUp, Lock, MessageSquareText, NotebookPen, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import FileLinks from "@/components/assignments/FileLinks";
import { EmptyState, SectionTitle } from "@/components/cards";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { Button, Field, INPUT_CLASS, Spinner, useToast } from "@/components/ui";
import UploadProgress from "@/components/UploadProgress";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import { useVisiblePolling } from "@/components/useVisiblePolling";
import { refreshAssignmentBadge } from "@/lib/assignmentBadgeStore";
import { formatDateTime, remainingLabel } from "@/lib/assignmentFormat";
import { ASSIGNMENT_NOTE_MAX, STUDENT_STATE_LABELS, type StudentAssignmentState } from "@/lib/assignmentLimits";
import type { StudentAssignmentItem } from "@/lib/assignments";
import { uploadFileChunked, validateUploadFile } from "@/lib/uploadClient";
import { ASSIGNMENT_UPLOAD_MAX_MB } from "@/lib/uploadLimits";

const POLL_MS = 15_000;

const STATE_TONE: Record<StudentAssignmentState, string> = {
  not_submitted: "bg-amber-700 text-white",
  submitted: "bg-emerald-700 text-white",
  late: "bg-rose-700 text-white",
  graded: "bg-sky-700 text-white",
};

export default function AssignmentsStudent({ groupId }: { groupId: string | null }) {
  const { apiFetch, user } = useSession();
  const [items, setItems] = useState<StudentAssignmentItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const enabled = user?.role === "student";

  const load = useCallback(async () => {
    if (!enabled) return;
    const mine = ++seq.current;
    try {
      const query = groupId ? `?sectionId=${encodeURIComponent(groupId)}` : "";
      const result = await readResult<{ assignments: StudentAssignmentItem[] }>(await apiFetch(`/api/assignments${query}`));
      if (mine !== seq.current) return;
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الواجبات");
      setItems(result.data.assignments);
      setError(null);
    } catch (reason) {
      if (mine === seq.current) setError(reason instanceof Error ? reason.message : "تعذّر تحميل الواجبات");
    }
  }, [apiFetch, enabled, groupId]);

  useEffect(() => {
    setItems(null);
    void load();
  }, [load]);

  useRealtimeRefresh(() => void load(), ["notification"]);
  useVisiblePolling(() => void load(), POLL_MS, enabled);

  const replace = useCallback((next: StudentAssignmentItem) => {
    setItems((current) => (current ? current.map((item) => (item.id === next.id ? next : item)) : current));
  }, []);

  if (error && !items) {
    return (
      <div className="card p-5 text-sm text-red-700" role="alert">
        {error}
      </div>
    );
  }
  if (!items) {
    return (
      <div className="card flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
        <Spinner className="h-5 w-5" /> جارٍ تحميل الواجبات…
      </div>
    );
  }
  if (items.length === 0) {
    return <EmptyState icon={ClipboardList} tone="sky" title="لا توجد واجبات بعد" text="عندما ينشر مدرسك واجباً لمجموعتك سيصلك إشعار ويظهر هنا لتسلّمه." />;
  }

  const open = items.filter((item) => item.status === "open");
  const closed = items.filter((item) => item.status === "closed");

  return (
    <div className="space-y-6" data-testid="assignments-student">
      <SectionTitle icon={NotebookPen} title="الواجبات" hint="سلّم ملفك قبل الموعد النهائي، وتابع درجتك وملاحظات مدرسك هنا." />
      {error ? (
        <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
          {error}
        </p>
      ) : null}
      {open.length > 0 ? (
        <section aria-label="واجبات مفتوحة" className="space-y-3">
          <h2 className="text-base font-extrabold text-ink-900">مفتوحة للتسليم ({open.length})</h2>
          <ul className="grid gap-4 lg:grid-cols-2">
            {open.map((item) => (
              <li key={item.id}>
                <AssignmentCard item={item} onUpdated={replace} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {closed.length > 0 ? (
        <section aria-label="واجبات مغلقة" className="space-y-3">
          <h2 className="text-base font-extrabold text-ink-900">مغلقة ({closed.length})</h2>
          <ul className="grid gap-4 lg:grid-cols-2">
            {closed.map((item) => (
              <li key={item.id}>
                <AssignmentCard item={item} onUpdated={replace} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function AssignmentCard({ item, onUpdated }: { item: StudentAssignmentItem; onUpdated: (item: StudentAssignmentItem) => void }) {
  const [formOpen, setFormOpen] = useState(false);
  const submission = item.submission;
  const remaining = item.status === "open" && !submission ? remainingLabel(item.dueAt) : null;
  const stateLabel = item.state === "graded" && submission?.grade !== null && submission ? `${STUDENT_STATE_LABELS.graded} (${submission.grade}/${item.maxGrade})` : STUDENT_STATE_LABELS[item.state];

  return (
    <article className="card flex h-full flex-col gap-3 p-4 sm:p-5" data-testid={`student-assignment-${item.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words text-lg font-extrabold text-ink-900" dir="auto">
            {item.title}
          </h3>
          <p className="text-xs text-ink-500">
            {item.sectionName} {item.courseName ? `· ${item.courseName}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`chip ${STATE_TONE[item.state]}`} data-testid={`student-assignment-state-${item.id}`}>
            {stateLabel}
          </span>
          {item.overdue && item.status === "open" ? <span className="chip bg-rose-700 text-white">انتهى الموعد</span> : null}
          {item.status === "closed" ? (
            <span className="chip bg-ink-700 text-white">
              <Lock className="h-3 w-3" aria-hidden /> مغلق
            </span>
          ) : null}
        </div>
      </div>

      {item.description ? (
        <p className="whitespace-pre-line text-sm text-ink-700" dir="auto">
          {item.description}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-600">
        <span className="inline-flex items-center gap-1">
          <CalendarClock className="h-3.5 w-3.5" aria-hidden />
          {item.dueAt ? (
            <>
              الموعد النهائي: <span className="ltr">{formatDateTime(item.dueAt)}</span> {remaining ? <span className="font-semibold text-amber-800">({remaining})</span> : null}
            </>
          ) : (
            "بلا موعد نهائي"
          )}
        </span>
        <span>
          الدرجة العظمى: <span className="ltr font-bold">{item.maxGrade}</span>
        </span>
      </div>

      {item.attachment ? (
        <div className="text-xs">
          <p className="mb-1 font-semibold text-ink-600">ملف المدرس:</p>
          <FileLinks file={item.attachment} testId={`student-ref-${item.id}`} />
        </div>
      ) : null}

      {submission ? (
        <div className="rounded-xl border border-ink-200 bg-ink-50 p-3 text-sm" data-testid={`student-submission-${item.id}`}>
          <p className="flex flex-wrap items-center gap-2 font-bold text-ink-800">
            <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden />
            تسليمك <span className="ltr text-xs font-normal text-ink-500">{formatDateTime(submission.updatedAt)}</span>
            {submission.late ? <span className="chip bg-rose-700 text-white">متأخر</span> : null}
          </p>
          {submission.file ? (
            <div className="mt-2">
              <FileLinks file={submission.file} testId={`student-file-${item.id}`} />
            </div>
          ) : null}
          {submission.note ? (
            <p className="mt-2 whitespace-pre-line text-xs text-ink-600" dir="auto">
              ملاحظتك: {submission.note}
            </p>
          ) : null}
          {submission.grade !== null ? (
            <div className="mt-3 rounded-lg bg-sky-700 p-3 text-white" data-testid={`student-grade-${item.id}`}>
              <p className="text-base font-extrabold">
                الدرجة: <span className="ltr">{submission.grade}</span> / <span className="ltr">{item.maxGrade}</span>
              </p>
              {submission.feedback ? (
                <p className="mt-1 flex items-start gap-1.5 whitespace-pre-line text-sm" dir="auto">
                  <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <span>{submission.feedback}</span>
                </p>
              ) : null}
            </div>
          ) : submission.feedback ? (
            <p className="mt-2 flex items-start gap-1.5 whitespace-pre-line rounded-lg bg-amber-100 p-2 text-xs text-amber-950" dir="auto">
              <MessageSquareText className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>ملاحظة المدرس: {submission.feedback}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      {item.lockedReason ? (
        <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-600" data-testid={`student-locked-${item.id}`}>
          <Lock className="h-3.5 w-3.5" aria-hidden /> {item.lockedReason}
        </p>
      ) : null}

      {item.canSubmit ? (
        formOpen ? (
          <SubmitForm item={item} onClose={() => setFormOpen(false)} onUpdated={onUpdated} />
        ) : (
          <div className="mt-auto pt-1">
            <Button tone={submission ? "secondary" : "primary"} onClick={() => setFormOpen(true)} data-testid={`student-open-form-${item.id}`}>
              {submission ? <RefreshCw className="h-4 w-4" aria-hidden /> : <FileUp className="h-4 w-4" aria-hidden />}
              {submission ? "استبدال الملف أو تعديل الملاحظة" : "تسليم الواجب"}
            </Button>
          </div>
        )
      ) : null}
    </article>
  );
}

function SubmitForm({ item, onClose, onUpdated }: { item: StudentAssignmentItem; onClose: () => void; onUpdated: (item: StudentAssignmentItem) => void }) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState(item.submission?.note ?? "");
  const [percent, setPercent] = useState(0);
  const [phase, setPhase] = useState<"idle" | "uploading" | "saving">("idle");
  const busy = phase !== "idle";
  const replacing = item.submission !== null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!file && !replacing) return toast.error("اختر ملف التسليم أولاً");
    if (file) {
      const invalid = validateUploadFile(file, "assignment_submission");
      if (invalid) return toast.error(invalid);
    }
    try {
      let uploadId: string | null = null;
      if (file) {
        setPhase("uploading");
        setPercent(0);
        try {
          uploadId = (await uploadFileChunked({ file, purpose: "assignment_submission", onProgress: setPercent })).uploadId;
        } catch (reason) {
          toast.error(reason instanceof Error ? reason.message : "تعذّر رفع الملف");
          return;
        }
      }
      setPhase("saving");
      const result = await readResult<{ assignment: StudentAssignmentItem | null }>(
        await apiFetch(`/api/assignments/${encodeURIComponent(item.id)}/submit`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ uploadId, note: note.trim() || null }),
        }),
      );
      if (!result.ok || !result.data) return toast.error(result.error ?? "تعذّر تسليم الواجب");
      if (result.data.assignment) onUpdated(result.data.assignment);
      toast.success(replacing ? "حُدّث تسليمك" : "تم تسليم الواجب ✓");
      refreshAssignmentBadge();
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      onClose();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setPhase("idle");
    }
  };

  return (
    <form className="mt-auto space-y-3 rounded-xl border border-brand-200 bg-brand-50/40 p-3" onSubmit={(event) => void submit(event)} noValidate data-testid={`student-form-${item.id}`}>
      <Field label={replacing ? `استبدال الملف (اختياري، حتى ${ASSIGNMENT_UPLOAD_MAX_MB}MB)` : `ملف التسليم (حتى ${ASSIGNMENT_UPLOAD_MAX_MB}MB)`} hint="PDF أو Word أو PowerPoint أو ZIP أو صورة.">
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.docx,.pptx,.zip,.png,.jpg,.jpeg,.webp"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          disabled={busy}
          className={`${INPUT_CLASS} file:me-3 file:rounded-md file:border-0 file:bg-brand-700 file:px-3 file:py-1 file:text-sm file:font-semibold file:text-white`}
          data-testid={`student-file-input-${item.id}`}
        />
      </Field>
      <Field label="ملاحظة للمدرس (اختياري)">
        <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={ASSIGNMENT_NOTE_MAX} disabled={busy} className={`${INPUT_CLASS} min-h-16`} data-testid={`student-note-${item.id}`} />
      </Field>
      {phase === "uploading" ? <UploadProgress percent={percent} label={`جارٍ رفع «${file?.name ?? "الملف"}»…`} testId={`student-progress-${item.id}`} /> : null}
      {phase === "saving" ? (
        <p className="flex items-center gap-2 text-sm text-ink-600" role="status">
          <Spinner /> اكتمل الرفع (100%). جارٍ حفظ التسليم…
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button onClick={onClose} disabled={busy}>
          إلغاء
        </Button>
        <Button type="submit" tone="primary" busy={busy} data-testid={`student-submit-${item.id}`}>
          <FileUp className="h-4 w-4" aria-hidden />
          {replacing ? "حفظ التعديل" : "تسليم"}
        </Button>
      </div>
    </form>
  );
}
