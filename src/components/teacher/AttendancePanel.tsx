"use client";

/**
 * الحضور والغياب بوضعين حصريين (لا يعملان معاً أبداً):
 *  • وضع QR: رمز يتجدد كل 15 ثانية، والقائمة للقراءة فقط (التعديل اليدوي مقفل هنا وعلى الخادم).
 *  • وضع التعبئة اليدوية: لا رمز ولا مسح (يرفضه الخادم)، وأزرار حاضر/متأخر/غائب مفعّلة.
 * اختر المجموعة والتاريخ، ثم حدّد لكل طالب «حاضر / متأخر / غائب» بنقرة واحدة واحفظ الكشف.
 * السجل السابق قابل للفتح والتعديل والحذف، ويمكن تصدير جدول الحضور كاملاً إلى ملف CSV (يُفتح في Excel).
 */

import { CalendarCheck, ClipboardList, Download, Lock, QrCode, Save, Search, Trash2, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { EmptyState, SectionTitle, ToneSurface } from "@/components/cards";
import { readResult, useSession } from "@/components/session/SessionProvider";
import QrAttendance, { type QrAttendanceHandle } from "@/components/teacher/QrAttendance";
import { GroupPicker, GroupsGate, useTeacherGroups, pickInitialGroup, useGroupParam } from "@/components/teacher/useTeacherGroups";
import { Button, Field, INPUT_CLASS, Spinner, useToast } from "@/components/ui";
import type { AttendanceSummary, StudentAbsenceStat } from "@/lib/attendance";
import type { GroupMember } from "@/lib/groupViews";
import type { AttendanceStatus } from "@/types/edumaster";

interface SheetData extends AttendanceSummary {
  marks: Array<{ studentId: string; status: AttendanceStatus }>;
}

interface AttendanceResponse {
  members: GroupMember[];
  history: AttendanceSummary[];
  stats?: { lectureCount: number; students: StudentAbsenceStat[] };
  /** جلسة QR مفتوحة على الخادم (وضع QR مفعّل ⇒ التعبئة اليدوية مقفلة). */
  qrOpen?: boolean;
  sheet: SheetData | null;
}

type AttendanceMode = "qr" | "manual";

/* تباين عالٍ دائماً (حتى عند التحويم): حاضر أخضر داكن بنص أبيض، متأخر كهرماني بنص داكن، غائب وردي داكن بنص أبيض. */
const OPTIONS: Array<{ status: AttendanceStatus; label: string; active: string; idle: string }> = [
  { status: "present", label: "حاضر", active: "border-emerald-900 bg-emerald-600 text-white ring-2 ring-emerald-300", idle: "border-emerald-800 bg-white text-emerald-800 hover:bg-emerald-600 hover:text-white" },
  { status: "late", label: "متأخر", active: "border-amber-700 bg-amber-500 text-slate-950 ring-2 ring-amber-300", idle: "border-amber-700 bg-white text-amber-800 hover:bg-amber-500 hover:text-slate-950" },
  { status: "absent", label: "غائب", active: "border-rose-900 bg-rose-600 text-white ring-2 ring-rose-300", idle: "border-rose-800 bg-white text-rose-800 hover:bg-rose-600 hover:text-white" },
];

function todayLocal(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function prettyDate(value: string): string {
  return new Intl.DateTimeFormat("ar", { weekday: "long", day: "numeric", month: "long" }).format(new Date(`${value}T12:00:00`));
}

export default function AttendancePanel() {
  const { apiFetch } = useSession();
  const toast = useToast();
  const { groups, error: groupsError } = useTeacherGroups();
  const preferredGroup = useGroupParam();
  const [sectionId, setSectionId] = useState("");
  const [date, setDate] = useState(todayLocal);
  const [title, setTitle] = useState("");
  const [data, setData] = useState<AttendanceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [marks, setMarks] = useState<Record<string, AttendanceStatus>>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [mode, setMode] = useState<AttendanceMode>("manual");
  const [modeChosen, setModeChosen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const qrHandle = useRef<QrAttendanceHandle>(null);

  useEffect(() => {
    if (groups && groups.length > 0 && !groups.some((group) => group.id === sectionId)) setSectionId(pickInitialGroup(groups, preferredGroup));
  }, [groups, sectionId, preferredGroup]);

  const load = useCallback(async () => {
    if (!sectionId || !date) return;
    try {
      const result = await readResult<AttendanceResponse>(await apiFetch(`/api/attendance?sectionId=${encodeURIComponent(sectionId)}&date=${encodeURIComponent(date)}`));
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الحضور");
      setData(result.data);
      setError(null);
      setMarks(Object.fromEntries((result.data.sheet?.marks ?? []).map((mark) => [mark.studentId, mark.status])));
      setTitle(result.data.sheet?.title ?? "");
      setDirty(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحميل الحضور");
    }
  }, [apiFetch, sectionId, date]);

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  /* تغيير المجموعة يعيد اختيار الوضع من حالة الخادم؛ ووجود جلسة مفتوحة يفرض وضع QR. */
  useEffect(() => {
    setModeChosen(false);
  }, [sectionId]);
  useEffect(() => {
    if (!data) return;
    if (data.qrOpen) setMode("qr");
    else if (!modeChosen) setMode("manual");
  }, [data, modeChosen]);

  const locked = mode === "qr";

  const switchMode = async (next: AttendanceMode) => {
    if (next === mode || switching) return;
    if (next === "qr") {
      if (dirty) {
        toast.error("احفظ الكشف اليدوي أولاً قبل الانتقال إلى وضع QR");
        return;
      }
      setModeChosen(true);
      setMode("qr");
      return;
    }
    setSwitching(true);
    try {
      const closed = qrHandle.current ? await qrHandle.current.endForManual() : true;
      if (!closed) return;
      setModeChosen(true);
      setMode("manual");
      toast.success("وضع التعبئة اليدوية: أُغلق الرمز ولا تُقبل مسوحات جديدة");
      await load();
    } finally {
      setSwitching(false);
    }
  };

  const members = data?.members ?? [];
  const absenceByStudent = useMemo(() => new Map((data?.stats?.students ?? []).map((item) => [item.studentId, item])), [data?.stats]);
  const counts = useMemo(() => {
    const values = Object.values(marks);
    return { present: values.filter((v) => v === "present").length, late: values.filter((v) => v === "late").length, absent: values.filter((v) => v === "absent").length, marked: values.length };
  }, [marks]);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? members.filter((member) => `${member.name} ${member.studentNumber} ${member.email}`.toLowerCase().includes(needle)) : members;
  }, [members, query]);

  const setStatus = (studentId: string, status: AttendanceStatus) => {
    if (locked) return;
    setMarks((current) => {
      const next = { ...current };
      if (next[studentId] === status) delete next[studentId];
      else next[studentId] = status;
      return next;
    });
    setDirty(true);
  };

  const markAll = (status: AttendanceStatus | null) => {
    if (locked) return;
    setMarks(status === null ? {} : Object.fromEntries(members.map((member) => [member.id, status])));
    setDirty(true);
  };

  const save = async () => {
    if (locked) return;
    setSaving(true);
    try {
      const body = { sectionId, date, title: title.trim(), marks: Object.entries(marks).map(([studentId, status]) => ({ studentId, status })) };
      const result = await readResult<{ sheet: SheetData; history: AttendanceSummary[]; stats?: AttendanceResponse["stats"] }>(await apiFetch("/api/attendance", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر حفظ الحضور");
        return;
      }
      const sheet = result.data.sheet;
      setData((current) => (current ? { ...current, history: result.data!.history, stats: result.data!.stats ?? current.stats, sheet } : current));
      setDirty(false);
      toast.success(`تم حفظ الحضور: حاضر ${sheet.present} · متأخر ${sheet.late} · غائب ${sheet.absent}${sheet.absent > 0 ? " — أُشعر الغائبون تلقائياً" : ""}`);
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    try {
      const result = await readResult<unknown>(await apiFetch(`/api/attendance?id=${encodeURIComponent(id)}`, { method: "DELETE" }));
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر حذف الكشف");
        return;
      }
      toast.success("تم حذف الكشف");
      setConfirmDelete(null);
      await load();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    }
  };

  if (!groups || groups.length === 0) return <GroupsGate groups={groups} error={groupsError} />;

  return (
    <div className="space-y-6" data-testid="attendance-panel">
      <GroupPicker groups={groups} value={sectionId} onChange={setSectionId} />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink-200 bg-white p-3 shadow-card" data-testid="attendance-mode-bar">
        <div role="radiogroup" aria-label="وضع تسجيل الحضور" className="inline-flex overflow-hidden rounded-xl border border-ink-300">
          <button
            type="button"
            role="radio"
            aria-checked={mode === "qr"}
            disabled={switching}
            onClick={() => void switchMode("qr")}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${mode === "qr" ? "bg-gradient-to-br from-brand-500 to-brand-800 text-white" : "bg-white text-ink-700 hover:bg-ink-100"}`}
            data-testid="attendance-mode-qr"
          >
            <QrCode className="h-4 w-4" aria-hidden /> وضع الرمز السريع (QR)
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === "manual"}
            disabled={switching}
            onClick={() => void switchMode("manual")}
            className={`inline-flex items-center gap-2 border-s border-ink-300 px-4 py-2.5 text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${mode === "manual" ? "bg-gradient-to-br from-brand-500 to-brand-800 text-white" : "bg-white text-ink-700 hover:bg-ink-100"}`}
            data-testid="attendance-mode-manual"
          >
            <ClipboardList className="h-4 w-4" aria-hidden /> التعبئة اليدوية
          </button>
        </div>
        <p className="text-sm text-ink-600" data-testid="attendance-mode-hint">
          {mode === "qr" ? "الرمز يتجدد كل 15 ثانية والقائمة للقراءة فقط — لا تعديل يدوي في هذا الوضع." : "لا رمز ولا مسح في هذا الوضع — حدّد الحالة لكل طالب بنفسك ثم احفظ."}
        </p>
      </div>

      {mode === "qr" ? (
        <QrAttendance
          ref={qrHandle}
          sectionId={sectionId}
          writable={groups.find((group) => group.id === sectionId)?.status !== "archived"}
          onChanged={() => void (dirty ? Promise.resolve() : load())}
        />
      ) : null}

      <div className="grid gap-3 rounded-2xl border border-sky-300 border-t-4 border-t-sky-700 bg-white p-4 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
        <Field label="تاريخ المحاضرة">
          <input type="date" value={date} max={todayLocal()} onChange={(event) => event.target.value && setDate(event.target.value)} className={`${INPUT_CLASS} ltr`} data-testid="attendance-date" />
        </Field>
        <Field label="عنوان المحاضرة (اختياري)">
          <input
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setDirty(true);
            }}
            className={INPUT_CLASS}
            placeholder="مثال: المحاضرة 5 — الطوابير"
            maxLength={80}
            disabled={locked}
          />
        </Field>
        <a
          href={`/api/attendance?sectionId=${encodeURIComponent(sectionId)}&format=csv`}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3.5 py-2 text-sm font-semibold text-ink-700 hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
        >
          <Download className="h-4 w-4" aria-hidden />
          تصدير الجدول (CSV)
        </a>
        <a
          href={`/api/attendance?sectionId=${encodeURIComponent(sectionId)}&format=xlsx`}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-900 bg-emerald-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
          data-testid="attendance-xlsx"
          title="ملف Excel واحد للمجموعة: عمود لكل محاضرة، والمتأخر يُحسب غائباً"
        >
          <Download className="h-4 w-4" aria-hidden />
          Excel التراكمي
        </a>
      </div>

      {error && !data ? (
        <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
          {error}
        </p>
      ) : null}
      {!data && !error ? (
        <p className="flex items-center justify-center gap-2 p-6 text-ink-500" role="status">
          <Spinner /> جارٍ التحميل…
        </p>
      ) : null}

      {data && members.length === 0 ? <EmptyState icon={Users} tone="violet" title="لا يوجد طلاب في هذه المجموعة بعد" text="شارك كود المجموعة مع طلابك، وسيظهرون هنا فور انضمامهم." actionLabel="مشاركة كود المجموعة" actionHref="/teacher?tab=groups" /> : null}

      {data && members.length > 0 ? (
        <section aria-label={`كشف ${prettyDate(date)}`}>
          <SectionTitle icon={CalendarCheck} title={prettyDate(date)} hint={data.sheet ? "كشف محفوظ — يمكنك تعديله وإعادة الحفظ." : "كشف جديد: لم يُحفظ بعد."} />

          {locked ? (
            <p className="mb-3 flex items-center gap-2 rounded-xl bg-gradient-to-br from-sky-600 to-sky-900 px-4 py-3 text-sm font-semibold text-white" role="status" data-testid="attendance-locked">
              <Lock className="h-4 w-4 shrink-0" aria-hidden /> وضع QR مفعّل: القائمة للقراءة فقط وتتحدّث لحظياً مع كل مسح. للتعديل اليدوي بدّل إلى «التعبئة اليدوية».
            </p>
          ) : null}
          <div className="sticky top-14 z-10 -mx-1 mb-3 rounded-2xl border border-ink-200 bg-white/95 p-3 shadow-card backdrop-blur lg:top-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex flex-wrap items-center gap-2 text-sm" aria-live="polite" data-testid="attendance-counts">
                <span className="chip bg-emerald-600 text-white">حاضر {counts.present}</span>
                <span className="chip bg-amber-500 text-slate-950">متأخر {counts.late}</span>
                <span className="chip bg-rose-600 text-white">غائب {counts.absent}</span>
                <span className="chip bg-ink-100 text-ink-700">غير مسجَّل {members.length - counts.marked}</span>
              </p>
              <div className="flex flex-wrap gap-2">
                <Button small onClick={() => markAll("present")} disabled={locked}>
                  الكل حاضر
                </Button>
                <Button small tone="ghost" onClick={() => markAll(null)} disabled={locked || counts.marked === 0}>
                  مسح الكل
                </Button>
                <Button tone="primary" busy={saving} disabled={locked || !dirty || counts.marked === 0} onClick={() => void save()} data-testid="attendance-save">
                  <Save className="h-4 w-4" aria-hidden />
                  {dirty ? "حفظ الكشف" : "محفوظ"}
                </Button>
              </div>
            </div>
          </div>

          <div className="relative mb-3">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden />
            <input value={query} onChange={(event) => setQuery(event.target.value)} className={`${INPUT_CLASS} ps-9`} placeholder="ابحث عن طالب" aria-label="بحث في الطلاب" />
          </div>

          <ul className="grid gap-2 lg:grid-cols-2">
            {visible.map((member) => (
              <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-200 bg-white p-2.5">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="truncate font-bold text-ink-900">{member.name}</p>
                  <p className="ltr truncate text-xs text-ink-500">{member.studentNumber || member.email}</p>
                  {(() => {
                    const stat = absenceByStudent.get(member.id);
                    if (!stat || stat.lectures === 0) return null;
                    return (
                      <p className={`mt-0.5 text-xs font-semibold ${stat.absences > 0 ? "text-rose-700" : "text-emerald-700"}`} data-testid={`absences-${member.id}`}>
                        {stat.absences > 0 ? `غاب ${stat.absences} من ${data?.stats?.lectureCount ?? stat.lectures} محاضرة${stat.late > 0 ? ` (منها ${stat.late} تأخر)` : ""}` : "لا غياب مسجَّل"}
                      </p>
                    );
                  })()}
                </div>
                <div className="flex gap-1.5" role="radiogroup" aria-label={`حالة ${member.name}`}>
                  {OPTIONS.map((option) => {
                    const selected = marks[member.id] === option.status;
                    return (
                      <button
                        key={option.status}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-disabled={locked}
                        disabled={locked}
                        onClick={() => setStatus(member.id, option.status)}
                        className={`min-w-[4.25rem] rounded-lg border px-3 py-2 text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 disabled:cursor-not-allowed ${selected ? option.active : locked ? "border-ink-300 bg-ink-100 text-ink-500" : option.idle}`}
                        data-testid={`att-${member.id}-${option.status}`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </li>
            ))}
            {visible.length === 0 ? <li className="rounded-xl border border-dashed border-ink-200 p-4 text-center text-sm text-ink-500">لا نتائج مطابقة لبحثك.</li> : null}
          </ul>
        </section>
      ) : null}

      {data ? (
        <section aria-label="سجل الحضور السابق">
          <SectionTitle title={`سجل المحاضرات (${data.history.length})`} />
          {data.history.length === 0 ? (
            <ToneSurface tone="sky" className="p-4 text-sm text-white">
              لم تحفظ أي كشف بعد. حدّد حالة الطلبة أعلاه ثم اضغط «حفظ الكشف».
            </ToneSurface>
          ) : (
            <ul className="grid gap-2 md:grid-cols-2">
              {data.history.map((sheet) => (
                <li key={sheet.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 ${sheet.date === date ? "border-sky-700 bg-sky-100" : "border-ink-200 bg-white"}`}>
                  <button type="button" onClick={() => setDate(sheet.date)} className="min-w-0 flex-1 text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
                    <span className="block truncate font-bold text-ink-900">{prettyDate(sheet.date)}</span>
                    <span className="block truncate text-xs text-ink-500">{sheet.title || "بلا عنوان"}</span>
                    <span className="mt-1 flex flex-wrap gap-1 text-[11px]">
                      <span className="chip bg-emerald-600 text-white">حاضر {sheet.present}</span>
                      <span className="chip bg-amber-500 text-slate-950">متأخر {sheet.late}</span>
                      <span className="chip bg-rose-600 text-white">غائب {sheet.absent}</span>
                    </span>
                  </button>
                  {confirmDelete === sheet.id ? (
                    <span className="flex gap-1.5">
                      <Button small tone="danger" onClick={() => void remove(sheet.id)}>
                        تأكيد الحذف
                      </Button>
                      <Button small onClick={() => setConfirmDelete(null)}>
                        إلغاء
                      </Button>
                    </span>
                  ) : (
                    <Button small tone="ghost" onClick={() => setConfirmDelete(sheet.id)} aria-label={`حذف كشف ${sheet.date}`}>
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
