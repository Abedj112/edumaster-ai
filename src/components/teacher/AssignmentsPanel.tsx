"use client";

/**
 * الواجبات (المدرس): ينشئ واجباً لمجموعته (عنوان، تعليمات، موعد اختياري، درجة عظمى، ملف مرجعي حتى 50MB)، يتابع عدد من سلّم،
 * يغلق الاستقبال أو يعيد فتحه أو يحذف الواجب نهائياً بعد تأكيد، ويفتح تسليمات الطلبة ليحمّل ملفاتهم ويضع الدرجة والملاحظة.
 * رئيس القسم يرى واجبات مدرسي قسمه للقراءة فقط. التحديث تلقائي هادئ (استطلاع احتياطي) ليصل التسليم الجديد دون إعادة تحميل.
 */

import { ArrowRight, CalendarClock, CheckCircle2, ClipboardList, Lock, LockOpen, Paperclip, Plus, Save, Trash2, Users } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import FileLinks from "@/components/assignments/FileLinks";
import { EmptyState } from "@/components/cards";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { GroupPicker, GroupsGate, pickInitialGroup, useGroupParam, useTeacherGroups } from "@/components/teacher/useTeacherGroups";
import { Button, Field, INPUT_CLASS, Modal, Spinner, useToast } from "@/components/ui";
import UploadProgress from "@/components/UploadProgress";
import { useVisiblePolling } from "@/components/useVisiblePolling";
import { formatDateTime, localInputToIso, nowForDateTimeInput, remainingLabel } from "@/lib/assignmentFormat";
import { refreshAssignmentBadge } from "@/lib/assignmentBadgeStore";
import { ASSIGNMENT_DEFAULT_MAX_GRADE, ASSIGNMENT_DESCRIPTION_MAX, ASSIGNMENT_FEEDBACK_MAX, ASSIGNMENT_MAX_GRADE_LIMIT, ASSIGNMENT_TITLE_MAX } from "@/lib/assignmentLimits";
import type { TeacherAssignmentDetail, TeacherAssignmentItem, TeacherSubmissionRow } from "@/lib/assignments";
import { uploadFileChunked, validateUploadFile } from "@/lib/uploadClient";
import { UPLOAD_LIMIT_MB } from "@/lib/uploadLimits";

const POLL_MS = 15_000;

export default function AssignmentsPanel() {
  const { apiFetch, user, writeBlocker } = useSession();
  const toast = useToast();
  const { groups, error: groupsError } = useTeacherGroups();
  const preferredGroup = useGroupParam();
  const [sectionId, setSectionId] = useState("");
  const [scope, setScope] = useState<"mine" | "department">("mine");
  const [items, setItems] = useState<TeacherAssignmentItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TeacherAssignmentItem | null>(null);
  const seq = useRef(0);
  const isDeptHead = user?.role === "dept_head";

  useEffect(() => {
    if (groups && groups.length > 0 && !groups.some((group) => group.id === sectionId)) setSectionId(pickInitialGroup(groups, preferredGroup));
  }, [groups, sectionId, preferredGroup]);

  const load = useCallback(async () => {
    if (scope === "mine" && !sectionId) return;
    const mine = ++seq.current;
    try {
      const query = scope === "mine" ? `?sectionId=${encodeURIComponent(sectionId)}` : "";
      const result = await readResult<{ assignments: TeacherAssignmentItem[] }>(await apiFetch(`/api/assignments${query}`));
      if (mine !== seq.current) return;
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الواجبات");
      setItems(result.data.assignments);
      setError(null);
    } catch (reason) {
      if (mine === seq.current) setError(reason instanceof Error ? reason.message : "تعذّر تحميل الواجبات");
    }
  }, [apiFetch, sectionId, scope]);

  useEffect(() => {
    setItems(null);
    setOpenId(null);
    void load();
  }, [load]);

  useVisiblePolling(() => void load(), POLL_MS);

  const toggle = async (item: TeacherAssignmentItem) => {
    setBusy(`toggle:${item.id}`);
    try {
      const action = item.status === "open" ? "close" : "reopen";
      const result = await readResult<unknown>(await apiFetch(`/api/assignments/${encodeURIComponent(item.id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) }));
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر تحديث الواجب");
        return;
      }
      toast.success(action === "close" ? "أُغلق استقبال التسليمات" : "أُعيد فتح الواجب للتسليم");
      await load();
      refreshAssignmentBadge();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    const item = pendingDelete;
    if (!item) return;
    setBusy(`delete:${item.id}`);
    try {
      const result = await readResult<unknown>(await apiFetch(`/api/assignments/${encodeURIComponent(item.id)}`, { method: "DELETE" }));
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر حذف الواجب");
        return;
      }
      toast.success("حُذف الواجب وتسليماته نهائياً");
      setPendingDelete(null);
      setOpenId((current) => (current === item.id ? null : current));
      await load();
      refreshAssignmentBadge();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setBusy(null);
    }
  };

  if (!groups || groups.length === 0) return <GroupsGate groups={groups} error={groupsError} />;

  const opened = openId ? (items?.find((item) => item.id === openId) ?? null) : null;
  if (openId && opened) {
    return <AssignmentDetail assignmentId={openId} summary={opened} onBack={() => setOpenId(null)} onChanged={() => void load()} />;
  }

  return (
    <div className="space-y-6" data-testid="assignments-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <GroupPicker groups={groups} value={sectionId} onChange={setSectionId} />
        {isDeptHead ? (
          <div className="inline-flex rounded-xl border border-ink-200 bg-white p-0.5 text-xs font-bold" role="group" aria-label="نطاق العرض">
            <button type="button" onClick={() => setScope("mine")} aria-pressed={scope === "mine"} className={`rounded-lg px-3 py-1.5 ${scope === "mine" ? "bg-brand-700 text-white" : "text-ink-600 hover:bg-ink-50"}`} data-testid="assignments-scope-mine">
              واجبات مجموعتي
            </button>
            <button type="button" onClick={() => setScope("department")} aria-pressed={scope === "department"} className={`rounded-lg px-3 py-1.5 ${scope === "department" ? "bg-brand-700 text-white" : "text-ink-600 hover:bg-ink-50"}`} data-testid="assignments-scope-department">
              واجبات القسم (عرض فقط)
            </button>
          </div>
        ) : null}
      </div>

      {error ? (
        <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
          {error}
        </p>
      ) : null}

      {scope === "mine" ? (
        <CreateForm
          sectionId={sectionId}
          disabledReason={writeBlocker}
          onCreated={async () => {
            await load();
            refreshAssignmentBadge();
          }}
        />
      ) : null}

      {!items ? (
        <p className="card flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
          <Spinner /> جارٍ تحميل الواجبات…
        </p>
      ) : items.length === 0 ? (
        <EmptyState icon={ClipboardList} tone="sky" title="لا توجد واجبات بعد" text={scope === "mine" ? "أنشئ أول واجب لمجموعتك من النموذج أعلاه، وسيصل لطلبتك إشعار فوري." : "لا توجد واجبات لمدرسي قسمك بعد."} />
      ) : (
        <ul className="grid gap-4" data-testid="assignments-list">
          {items.map((item) => (
            <li key={item.id}>
              <AssignmentCard item={item} busy={busy} onOpen={() => setOpenId(item.id)} onToggle={() => void toggle(item)} onDelete={() => setPendingDelete(item)} />
            </li>
          ))}
        </ul>
      )}

      <Modal open={pendingDelete !== null} onClose={() => (busy ? undefined : setPendingDelete(null))} title="حذف الواجب نهائياً">
        {pendingDelete ? (
          <div className="space-y-3 text-sm" data-testid="assignment-delete-dialog">
            <p className="text-ink-700">
              سيُحذف الواجب «<strong>{pendingDelete.title}</strong>» مع <strong className="ltr">{pendingDelete.submittedCount}</strong> تسليماً وكل الملفات المرتبطة به. لا يمكن التراجع، وتُحفظ نسخة وصفية (بلا ملفات) في الأرشيف.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button onClick={() => setPendingDelete(null)} disabled={busy !== null}>
                إلغاء
              </Button>
              <Button tone="danger" busy={busy === `delete:${pendingDelete.id}`} onClick={() => void remove()} data-testid="assignment-delete-confirm">
                <Trash2 className="h-4 w-4" aria-hidden />
                حذف نهائي
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

/* ───────── نموذج الإنشاء ───────── */

function CreateForm({ sectionId, disabledReason, onCreated }: { sectionId: string; disabledReason: string | null; onCreated: () => Promise<void> }) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [maxGrade, setMaxGrade] = useState(String(ASSIGNMENT_DEFAULT_MAX_GRADE));
  const [file, setFile] = useState<File | null>(null);
  const [percent, setPercent] = useState(0);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);

  const reset = () => {
    setTitle("");
    setDescription("");
    setDueAt("");
    setMaxGrade(String(ASSIGNMENT_DEFAULT_MAX_GRADE));
    setFile(null);
    setPercent(0);
    if (fileRef.current) fileRef.current.value = "";
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return toast.error("عنوان الواجب مطلوب");
    const grade = Number(maxGrade);
    if (!Number.isFinite(grade) || grade <= 0 || grade > ASSIGNMENT_MAX_GRADE_LIMIT) return toast.error(`الدرجة العظمى بين 1 و${ASSIGNMENT_MAX_GRADE_LIMIT}`);
    const dueIso = localInputToIso(dueAt);
    if (dueAt && !dueIso) return toast.error("الموعد النهائي غير صالح");
    if (dueIso && Date.parse(dueIso) <= Date.now()) return toast.error("الموعد النهائي يجب أن يكون في المستقبل");
    if (file) {
      const invalid = validateUploadFile(file, "assignment_reference");
      if (invalid) return toast.error(invalid);
    }
    setBusy(true);
    try {
      let uploadId: string | null = null;
      if (file) {
        setUploading(true);
        setPercent(0);
        try {
          uploadId = (await uploadFileChunked({ file, purpose: "assignment_reference", onProgress: setPercent })).uploadId;
        } catch (reason) {
          toast.error(reason instanceof Error ? reason.message : "تعذّر رفع الملف المرجعي");
          return;
        } finally {
          setUploading(false);
        }
      }
      const result = await readResult<unknown>(
        await apiFetch("/api/assignments", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sectionId, title: title.trim(), description: description.trim() || null, dueAt: dueIso, maxGrade: grade, uploadId }),
        }),
      );
      if (!result.ok) return toast.error(result.error ?? "تعذّر إنشاء الواجب");
      toast.success("نُشر الواجب وأُرسل إشعار لطلبة المجموعة");
      reset();
      setOpen(false);
      await onCreated();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <div>
        <Button tone="primary" onClick={() => setOpen(true)} disabled={disabledReason !== null || !sectionId} title={disabledReason ?? undefined} data-testid="assignment-new">
          <Plus className="h-4 w-4" aria-hidden />
          واجب جديد
        </Button>
      </div>
    );
  }

  return (
    <section className="rounded-2xl border border-sky-300 border-t-4 border-t-sky-700 bg-white p-4 sm:p-5" aria-labelledby="new-assignment" data-testid="assignment-form">
      <h2 id="new-assignment" className="flex items-center gap-2 text-base font-extrabold text-sky-950">
        <Plus className="h-4 w-4 text-sky-700" aria-hidden /> واجب جديد
      </h2>
      <form className="mt-4 space-y-3" onSubmit={(event) => void submit(event)} noValidate>
        <Field label="عنوان الواجب">
          <input value={title} onChange={(event) => setTitle(event.target.value)} className={INPUT_CLASS} maxLength={ASSIGNMENT_TITLE_MAX} placeholder="مثال: تمرين الأشجار الثنائية" data-testid="assignment-title" />
        </Field>
        <Field label="التعليمات (اختياري)">
          <textarea value={description} onChange={(event) => setDescription(event.target.value)} className={`${INPUT_CLASS} min-h-24`} maxLength={ASSIGNMENT_DESCRIPTION_MAX} placeholder="اشرح المطلوب وصيغة التسليم…" data-testid="assignment-description" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="الموعد النهائي (اختياري)" hint="بتوقيت جهازك؛ التسليم بعده يُوسَم «متأخر».">
            <input type="datetime-local" value={dueAt} min={nowForDateTimeInput()} onChange={(event) => setDueAt(event.target.value)} className={`${INPUT_CLASS} ltr`} data-testid="assignment-due" />
          </Field>
          <Field label="الدرجة العظمى">
            <input type="number" inputMode="decimal" min={1} max={ASSIGNMENT_MAX_GRADE_LIMIT} step="0.5" value={maxGrade} onChange={(event) => setMaxGrade(event.target.value)} className={`${INPUT_CLASS} ltr`} data-testid="assignment-max-grade" />
          </Field>
        </div>
        <Field label={`ملف مرجعي من الدكتور (اختياري، حتى ${UPLOAD_LIMIT_MB.assignment_reference}MB)`} hint="PDF أو Word أو PowerPoint أو ZIP أو صورة؛ يُرفع على أجزاء صغيرة فلا يتأثر بحدّ الاستضافة.">
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.docx,.pptx,.zip,.png,.jpg,.jpeg,.webp,.doc,.ppt,.xls,.xlsx,.txt,.md"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            className={`${INPUT_CLASS} file:me-3 file:rounded-md file:border-0 file:bg-brand-700 file:px-3 file:py-1 file:text-sm file:font-semibold file:text-white`}
            data-testid="assignment-ref-file"
          />
        </Field>
        {uploading ? <UploadProgress percent={percent} label={`جارٍ رفع «${file?.name ?? "الملف"}»…`} testId="assignment-upload-progress" /> : null}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <Button
            onClick={() => {
              reset();
              setOpen(false);
            }}
            disabled={busy}
          >
            إلغاء
          </Button>
          <Button type="submit" tone="primary" busy={busy} disabled={disabledReason !== null || !sectionId} data-testid="assignment-create">
            <Paperclip className="h-4 w-4" aria-hidden />
            نشر الواجب
          </Button>
        </div>
      </form>
    </section>
  );
}

/* ───────── بطاقة الواجب ───────── */

function AssignmentCard({ item, busy, onOpen, onToggle, onDelete }: { item: TeacherAssignmentItem; busy: string | null; onOpen: () => void; onToggle: () => void; onDelete: () => void }) {
  const remaining = item.status === "open" ? remainingLabel(item.dueAt) : null;
  return (
    <article className="card p-4 sm:p-5" data-testid={`assignment-card-${item.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-words text-lg font-extrabold text-ink-900" dir="auto">
              {item.title}
            </h3>
            <span className={`chip ${item.status === "open" ? "bg-emerald-700 text-white" : "bg-ink-700 text-white"}`} data-testid={`assignment-status-${item.id}`}>
              {item.status === "open" ? "مفتوح للتسليم" : "مغلق"}
            </span>
            {!item.editable ? <span className="chip bg-violet-700 text-white">عرض فقط</span> : null}
          </div>
          <p className="mt-1 text-xs text-ink-500">
            {item.sectionName} {item.courseCode ? `· ${item.courseCode}` : ""} {item.teacherName && !item.editable ? `· ${item.teacherName}` : ""}
          </p>
          {item.description ? (
            <p className="mt-2 line-clamp-3 whitespace-pre-line text-sm text-ink-700" dir="auto">
              {item.description}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-600">
            <span className="inline-flex items-center gap-1">
              <CalendarClock className="h-3.5 w-3.5" aria-hidden />
              {item.dueAt ? (
                <>
                  الموعد: <span className="ltr">{formatDateTime(item.dueAt)}</span> {remaining ? <span className="font-semibold text-amber-800">({remaining})</span> : null}
                </>
              ) : (
                "بلا موعد نهائي"
              )}
            </span>
            <span>
              الدرجة العظمى: <span className="ltr font-bold">{item.maxGrade}</span>
            </span>
            {item.attachment ? <FileLinks file={item.attachment} testId={`assignment-ref-${item.id}`} /> : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <span className="chip bg-sky-700 text-white" data-testid={`assignment-count-${item.id}`}>
            <Users className="h-3.5 w-3.5" aria-hidden />
            سلّم <span className="ltr mx-1">{item.submittedCount}</span> من <span className="ltr mx-1">{item.studentCount}</span>
          </span>
          <span className="text-[11px] text-ink-500">
            متأخر: <span className="ltr">{item.lateCount}</span> · مُقيَّم: <span className="ltr">{item.gradedCount}</span>
          </span>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button small tone="primary" onClick={onOpen} data-testid={`assignment-open-${item.id}`}>
          عرض التسليمات
        </Button>
        {item.editable ? (
          <>
            <Button small tone="secondary" busy={busy === `toggle:${item.id}`} onClick={onToggle} data-testid={`assignment-toggle-${item.id}`}>
              {item.status === "open" ? <Lock className="h-3.5 w-3.5" aria-hidden /> : <LockOpen className="h-3.5 w-3.5" aria-hidden />}
              {item.status === "open" ? "إغلاق التسليم" : "إعادة فتح التسليم"}
            </Button>
            <Button small tone="danger" onClick={onDelete} data-testid={`assignment-delete-${item.id}`}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              حذف نهائي
            </Button>
          </>
        ) : null}
      </div>
    </article>
  );
}

/* ───────── تفاصيل الواجب وتسليمات الطلبة ───────── */

function AssignmentDetail({ assignmentId, summary, onBack, onChanged }: { assignmentId: string; summary: TeacherAssignmentItem; onBack: () => void; onChanged: () => void }) {
  const { apiFetch } = useSession();
  const [detail, setDetail] = useState<TeacherAssignmentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const result = await readResult<{ assignment: TeacherAssignmentDetail }>(await apiFetch(`/api/assignments/${encodeURIComponent(assignmentId)}`));
      if (mine !== seq.current) return;
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل التسليمات");
      setDetail(result.data.assignment);
      setError(null);
    } catch (reason) {
      if (mine === seq.current) setError(reason instanceof Error ? reason.message : "تعذّر تحميل التسليمات");
    }
  }, [apiFetch, assignmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  useVisiblePolling(() => void load(), POLL_MS);

  const info = detail ?? { ...summary, rows: [] as TeacherSubmissionRow[] };
  const editable = detail?.editable ?? summary.editable;

  return (
    <div className="space-y-5" data-testid="assignment-detail">
      <Button small onClick={onBack} data-testid="assignment-back">
        <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        كل الواجبات
      </Button>
      <header className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="break-words text-xl font-extrabold text-ink-900" dir="auto">
            {info.title}
          </h2>
          <span className={`chip ${info.status === "open" ? "bg-emerald-700 text-white" : "bg-ink-700 text-white"}`}>{info.status === "open" ? "مفتوح للتسليم" : "مغلق"}</span>
        </div>
        {info.description ? (
          <p className="mt-2 whitespace-pre-line text-sm text-ink-700" dir="auto">
            {info.description}
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-600">
          <span>
            الموعد: <span className="ltr">{formatDateTime(info.dueAt)}</span>
          </span>
          <span>
            الدرجة العظمى: <span className="ltr font-bold">{info.maxGrade}</span>
          </span>
          <span>
            سلّم <span className="ltr font-bold">{info.submittedCount}</span> من <span className="ltr font-bold">{info.studentCount}</span>
          </span>
          {info.attachment ? <FileLinks file={info.attachment} testId="detail-ref" /> : null}
        </div>
      </header>

      {error ? (
        <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
          {error}
        </p>
      ) : null}

      {!detail ? (
        <p className="card flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
          <Spinner /> جارٍ تحميل التسليمات…
        </p>
      ) : detail.rows.length === 0 ? (
        <EmptyState icon={Users} tone="violet" title="لا يوجد طلبة في هذه المجموعة بعد" text="سيظهر هنا كل طالب مع حالة تسليمه عندما ينضم الطلبة." />
      ) : (
        <ul className="grid gap-3" data-testid="submission-list">
          {detail.rows.map((row) => (
            <li key={row.studentId}>
              <SubmissionRow
                assignment={detail}
                row={row}
                editable={editable}
                onSaved={(next) => {
                  setDetail(next);
                  onChanged();
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SubmissionRow({ assignment, row, editable, onSaved }: { assignment: TeacherAssignmentDetail; row: TeacherSubmissionRow; editable: boolean; onSaved: (detail: TeacherAssignmentDetail) => void }) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const submission = row.submission;
  const serverGrade = submission?.grade === null || submission?.grade === undefined ? "" : String(submission.grade);
  const serverFeedback = submission?.feedback ?? "";
  const [grade, setGrade] = useState(serverGrade);
  const [feedback, setFeedback] = useState(serverFeedback);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const dirty = grade !== serverGrade || feedback !== serverFeedback;
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  /* التحديث الدوري لا يطمس ما يكتبه المدرس: نزامن الحقول من الخادم فقط حين لا توجد تعديلات غير محفوظة. */
  useEffect(() => {
    if (!dirtyRef.current) {
      setGrade(serverGrade);
      setFeedback(serverFeedback);
    }
  }, [serverGrade, serverFeedback]);

  const save = async () => {
    if (!submission || !editable || !dirtyRef.current || saving) return;
    const trimmed = grade.trim();
    const numeric = trimmed === "" ? null : Number(trimmed);
    if (numeric !== null && (!Number.isFinite(numeric) || numeric < 0 || numeric > assignment.maxGrade)) {
      toast.error(`الدرجة بين 0 و${assignment.maxGrade}`);
      return;
    }
    setSaving(true);
    try {
      const result = await readResult<{ assignment: TeacherAssignmentDetail }>(
        await apiFetch(`/api/assignments/${encodeURIComponent(assignment.id)}/submissions/${encodeURIComponent(submission.id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ grade: numeric, feedback: feedback.trim() }),
        }),
      );
      if (!result.ok || !result.data) return toast.error(result.error ?? "تعذّر حفظ التقييم");
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2500);
      onSaved(result.data.assignment);
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setSaving(false);
    }
  };

  const state = !submission ? { label: "لم يسلّم", tone: "bg-ink-200 text-ink-800" } : submission.late ? { label: "متأخر", tone: "bg-rose-700 text-white" } : { label: "في الوقت", tone: "bg-emerald-700 text-white" };

  return (
    <article className="card p-4" data-testid={`submission-row-${row.studentId}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-extrabold text-ink-900" dir="auto" data-testid={`submission-name-${row.studentId}`}>
            {row.studentName}
          </p>
          <p className="ltr text-xs text-ink-500">{row.studentNumber}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`chip ${state.tone}`} data-testid={`submission-state-${row.studentId}`}>
            {state.label}
          </span>
          {submission && submission.grade !== null ? (
            <span className="chip bg-sky-700 text-white">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
              مُقيَّم <span className="ltr mx-1">{submission.grade}</span>/<span className="ltr">{assignment.maxGrade}</span>
            </span>
          ) : null}
        </div>
      </div>

      {submission ? (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-600">
            <span>
              وقت التسليم: <span className="ltr">{formatDateTime(submission.updatedAt)}</span>
            </span>
            {submission.file ? <FileLinks file={submission.file} testId={`submission-file-${row.studentId}`} /> : null}
          </div>
          {submission.note ? (
            <p className="whitespace-pre-line rounded-lg bg-ink-50 p-2.5 text-sm text-ink-700" dir="auto">
              <span className="font-bold">ملاحظة الطالب: </span>
              {submission.note}
            </p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-[8rem_1fr_auto] sm:items-end">
            <Field label={`الدرجة من ${assignment.maxGrade}`}>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                max={assignment.maxGrade}
                step="0.25"
                value={grade}
                onChange={(event) => setGrade(event.target.value)}
                onBlur={() => void save()}
                disabled={!editable}
                className={`${INPUT_CLASS} ltr`}
                data-testid={`grade-input-${row.studentId}`}
              />
            </Field>
            <Field label="ملاحظة المدرس">
              <textarea
                value={feedback}
                onChange={(event) => setFeedback(event.target.value)}
                onBlur={() => void save()}
                disabled={!editable}
                maxLength={ASSIGNMENT_FEEDBACK_MAX}
                className={`${INPUT_CLASS} min-h-11`}
                rows={1}
                data-testid={`feedback-input-${row.studentId}`}
              />
            </Field>
            {editable ? (
              <Button small tone={dirty ? "primary" : "secondary"} busy={saving} disabled={!dirty} onClick={() => void save()} data-testid={`grade-save-${row.studentId}`}>
                <Save className="h-3.5 w-3.5" aria-hidden />
                {saved && !dirty ? "تم الحفظ ✓" : "حفظ"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="mt-2 text-xs text-ink-500">لم يرسل هذا الطالب تسليماً بعد.</p>
      )}
    </article>
  );
}
