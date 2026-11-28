"use client";

/**
 * الحضور بـ QR: المدرس يفتح جلسة فيظهر رمز يتغير كل 15 ثانية (صلاحية فعلية 15–17 ثانية)، والطلبة يمسحونه من هواتفهم.
 * القائمة تتحدث مباشرة (حدث لحظي + استطلاع قصير احتياطي)، وكل تسجيل يُكتب في كشف اليوم نفسه فيتحدث ملف Excel التراكمي.
 * المتأخر عن المهلة يُسجَّل «متأخراً» ويُحتسب غياباً في Excel. إنهاء الجلسة يسجّل من لم يمسح غائباً.
 */

import { Download, Maximize2, Play, QrCode, Square, X } from "lucide-react";
import QRCode from "qrcode";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";

import IconTile from "@/components/IconTile";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { Button, Field, INPUT_CLASS, useToast } from "@/components/ui";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import type { SessionView } from "@/lib/attendanceQr";
import { QR_PERIOD_MS, QR_PERIOD_SECONDS } from "@/lib/qrTiming";

interface SessionResponse {
  session: SessionView | null;
  qr: { url: string; expiresInMs: number; periodMs: number; slot: number } | null;
  serverNow?: number;
}

const POLL_MS = 2500;
/* مدة الدورة 15 ثانية: العدّاد التنازلي وشريط التقدم يعدّان منها في كل دورة (والخادم يعيد periodMs نفسها). */

function timeOf(value: string | null): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("ar", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(value));
}

/** واجهة تحكم يستخدمها مفتاح التبديل: إغلاق الجلسة دون تسجيل أحد غائباً (الانتقال إلى التعبئة اليدوية). */
export interface QrAttendanceHandle {
  endForManual: () => Promise<boolean>;
}

interface QrAttendanceProps {
  sectionId: string;
  writable: boolean;
  onChanged: () => void;
  /** يُستدعى كلما تغيّرت حالة الجلسة (مفتوحة/مغلقة) ليقفل المكوّن الأب التعبئة اليدوية. */
  onOpenChange?: (open: boolean) => void;
}

const QrAttendance = forwardRef<QrAttendanceHandle, QrAttendanceProps>(function QrAttendance({ sectionId, writable, onChanged, onOpenChange }, handleRef) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const [data, setData] = useState<SessionResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [late, setLate] = useState(10);
  const [busy, setBusy] = useState<"start" | "end" | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [full, setFull] = useState(false);
  const [image, setImage] = useState<string | null>(null);
  const [remainingMs, setRemainingMs] = useState(0);
  const expiresAt = useRef(0);
  const lastScanned = useRef(-1);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const load = useCallback(async () => {
    if (!sectionId) return;
    try {
      const result = await readResult<SessionResponse>(await apiFetch(`/api/attendance/session?sectionId=${encodeURIComponent(sectionId)}`));
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل جلسة الحضور");
      const next = result.data;
      /* نحسب انتهاء الرمز بساعة هذا الجهاز مع تصحيح فرق الساعة بين الخادم والمتصفح. */
      if (next.qr) expiresAt.current = Date.now() + next.qr.expiresInMs;
      setData(next);
      setError(null);
      const scanned = next.session?.scannedCount ?? 0;
      if (lastScanned.current !== -1 && scanned !== lastScanned.current) onChangedRef.current();
      lastScanned.current = scanned;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحميل جلسة الحضور");
    }
  }, [apiFetch, sectionId]);

  useEffect(() => {
    setData(null);
    lastScanned.current = -1;
    void load();
  }, [load]);

  const open = data?.session?.open === true;
  useEffect(() => {
    if (data) onOpenChangeRef.current?.(open);
  }, [open, data]);

  useImperativeHandle(
    handleRef,
    () => ({
      endForManual: async () => {
        const sessionId = data?.session?.open ? data.session.id : null;
        if (!sessionId) return true;
        const result = await readResult<{ session: SessionView }>(await apiFetch("/api/attendance/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "end", sessionId, markAbsent: false }) }));
        if (!result.ok) {
          toast.error(result.error ?? "تعذّر إغلاق جلسة الرمز");
          return false;
        }
        setFull(false);
        await load();
        return true;
      },
    }),
    [apiFetch, data, load, toast],
  );

  /* استطلاع قصير أثناء فتح الجلسة (احتياط للحدث اللحظي، ويجلب الرمز الجديد عند كل تجديد). */
  useEffect(() => {
    if (!open) return undefined;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [open, load]);
  useRealtimeRefresh(() => void load(), ["attendance_scan"]);

  /* عدّاد تنازلي وإعادة جلب فور انتهاء الرمز. */
  useEffect(() => {
    if (!open) return undefined;
    const timer = window.setInterval(() => {
      const left = Math.max(0, expiresAt.current - Date.now());
      setRemainingMs(left);
      if (left === 0) void load();
    }, 200);
    return () => window.clearInterval(timer);
  }, [open, load]);

  const url = data?.qr?.url ?? null;
  useEffect(() => {
    if (!url) {
      setImage(null);
      return undefined;
    }
    let cancelled = false;
    void QRCode.toDataURL(url, { errorCorrectionLevel: "M", margin: 1, width: 640, color: { dark: "#0f172a", light: "#ffffff" } }).then((value) => {
      if (!cancelled) setImage(value);
    });
    return () => {
      cancelled = true;
    };
  }, [url]);

  const start = async () => {
    setBusy("start");
    try {
      const result = await readResult<{ session: SessionView }>(await apiFetch("/api/attendance/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "start", sectionId, title: title.trim(), lateAfterMinutes: late }) }));
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر فتح الجلسة");
        return;
      }
      toast.success("بدأت الجلسة: اعرض الرمز على الطلبة");
      await load();
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  const end = async () => {
    if (!data?.session) return;
    setBusy("end");
    try {
      const result = await readResult<{ session: SessionView }>(await apiFetch("/api/attendance/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "end", sessionId: data.session.id }) }));
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر إنهاء الجلسة");
        return;
      }
      toast.success("انتهت الجلسة وسُجّل من لم يمسح غائباً");
      setConfirmEnd(false);
      setFull(false);
      await load();
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  const session = data?.session ?? null;
  const period = data?.qr?.periodMs ?? QR_PERIOD_MS;
  const progress = Math.min(1, Math.max(0, remainingMs / period));
  const waiting = session ? Math.max(0, session.memberCount - session.scannedCount) : 0;

  return (
    <section className="card p-4 sm:p-5" aria-label="الحضور بـ QR" data-testid="qr-attendance">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <IconTile icon={QrCode} tone="teal" size="md" />
          <div>
            <h2 className="text-base font-extrabold text-ink-900">الحضور بمسح QR</h2>
            <p className="text-sm text-ink-600">رمز يتجدد كل {QR_PERIOD_SECONDS} ثانية، فلا ينفع تصويره وإرساله لغائب.</p>
          </div>
        </div>
        {session ? (
          <a href={`/api/attendance?sectionId=${encodeURIComponent(sectionId)}&format=xlsx`} className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm font-semibold text-ink-700 hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400" data-testid="qr-xlsx">
            <Download className="h-4 w-4" aria-hidden /> Excel التراكمي
          </a>
        ) : null}
      </div>

      {error && !data ? (
        <p className="mt-3 rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
          {error}
        </p>
      ) : null}

      {!open && writable ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
          <Field label="عنوان المحاضرة (اختياري)">
            <input className={INPUT_CLASS} value={title} maxLength={80} onChange={(event) => setTitle(event.target.value)} placeholder="مثال: المحاضرة 6 — الأشجار" />
          </Field>
          <Field label="يُعدّ متأخراً بعد">
            <select className={INPUT_CLASS} value={late} onChange={(event) => setLate(Number(event.target.value))}>
              {[5, 10, 15, 20, 30].map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes} دقائق
                </option>
              ))}
            </select>
          </Field>
          <Button tone="primary" onClick={() => void start()} busy={busy === "start"} disabled={!sectionId} data-testid="qr-start">
            <Play className="h-4 w-4" aria-hidden /> ابدأ الحضور
          </Button>
        </div>
      ) : null}
      {!open && !writable ? <p className="mt-3 rounded-lg bg-amber-700 px-3 py-2 text-sm text-white">المجموعة مؤرشفة: لا يمكن بدء حضور جديد.</p> : null}

      {open && session ? (
        <div className="mt-4 grid gap-5 md:grid-cols-[18rem_1fr]">
          <div className="flex flex-col items-center gap-3">
            <div className="relative rounded-2xl border border-ink-200 bg-white p-3">
              {image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={image} alt="رمز QR للحضور (يتغير كل 15 ثانية)" className="h-56 w-56" data-testid="qr-image" />
              ) : (
                <div className="flex h-56 w-56 items-center justify-center text-sm text-ink-400">جارٍ توليد الرمز…</div>
              )}
            </div>
            <div className="w-full" aria-label="الوقت المتبقي لتجديد الرمز">
              <div className="h-1.5 overflow-hidden rounded-full bg-ink-100">
                <div className="h-full rounded-full bg-teal-500 transition-[width] duration-200" style={{ width: `${progress * 100}%` }} />
              </div>
              <p className="mt-1 text-center text-xs text-ink-500">
                يتجدد خلال <span className="ltr font-bold">{Math.ceil(remainingMs / 1000)}</span> ث
              </p>
            </div>
            <Button onClick={() => setFull(true)}>
              <Maximize2 className="h-4 w-4" aria-hidden /> عرض بملء الشاشة
            </Button>
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex flex-wrap items-center gap-2 text-sm" aria-live="polite" data-testid="qr-counts">
                <span className="chip bg-emerald-600 text-white">حاضر {session.scannedCount - session.lateCount}</span>
                <span className="chip bg-amber-500 text-slate-950">متأخر {session.lateCount}</span>
                <span className="chip bg-ink-100 text-ink-700">بانتظار المسح {waiting}</span>
              </p>
              {confirmEnd ? (
                <span className="flex items-center gap-1.5">
                  <span className="text-xs text-ink-600">سيُسجَّل {waiting} غائباً.</span>
                  <Button small tone="danger" onClick={() => void end()} busy={busy === "end"} data-testid="qr-end-confirm">
                    تأكيد الإنهاء
                  </Button>
                  <Button small onClick={() => setConfirmEnd(false)}>
                    تراجع
                  </Button>
                </span>
              ) : (
                <Button onClick={() => setConfirmEnd(true)} data-testid="qr-end">
                  <Square className="h-4 w-4" aria-hidden /> إنهاء الجلسة
                </Button>
              )}
            </div>
            <p className="mt-1 text-xs text-ink-500">
              {session.title || "محاضرة اليوم"} · يُعدّ متأخراً بعد {session.lateAfterMinutes} دقائق من بدء الجلسة
            </p>

            <ul className="mt-3 max-h-64 divide-y divide-ink-100 overflow-y-auto rounded-xl border border-ink-200 bg-white" aria-label="الطلبة الذين سجّلوا حضورهم">
              {session.rows.length === 0 ? <li className="px-3 py-6 text-center text-sm text-ink-500">لم يمسح أحد بعد. اعرض الرمز على الطلبة.</li> : null}
              {[...session.rows]
                .sort((a, b) => (b.scannedAt ?? "").localeCompare(a.scannedAt ?? ""))
                .map((row) => (
                  <li key={row.studentId} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span className="min-w-0 truncate font-semibold text-ink-900">{row.name}</span>
                    <span className="flex shrink-0 items-center gap-2 text-xs text-ink-500">
                      {row.method === "qr" ? <span className="ltr">{timeOf(row.scannedAt)}</span> : <span>يدوي</span>}
                      <span className={`chip ${row.status === "late" ? "bg-amber-500 text-slate-950" : "bg-emerald-600 text-white"}`}>{row.status === "late" ? "متأخر" : "حاضر"}</span>
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        </div>
      ) : null}

      {!open && session && !session.open ? (
        <p className="mt-4 text-sm text-ink-600">
          آخر جلسة ({session.title || session.date}): حضر {session.scannedCount - session.lateCount}، تأخر {session.lateCount}، ومجموع المجموعة {session.memberCount}.
        </p>
      ) : null}

      {full && open ? (
        <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-5 bg-white p-6" role="dialog" aria-modal="true" aria-label="رمز الحضور بملء الشاشة">
          <button type="button" onClick={() => setFull(false)} className="absolute end-4 top-4 rounded-xl border border-ink-200 p-2 text-ink-600 hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400" aria-label="إغلاق العرض الكامل">
            <X className="h-6 w-6" aria-hidden />
          </button>
          <h2 className="text-2xl font-extrabold text-ink-900">{session?.title || "امسح الرمز لتسجيل حضورك"}</h2>
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={image} alt="رمز QR للحضور" className="aspect-square w-[min(70vh,80vw)]" />
          ) : null}
          <div className="w-[min(70vh,80vw)]">
            <div className="h-2 overflow-hidden rounded-full bg-ink-100">
              <div className="h-full rounded-full bg-teal-500 transition-[width] duration-200" style={{ width: `${progress * 100}%` }} />
            </div>
            <p className="mt-2 text-center text-lg text-ink-600">
              سجّل <span className="font-extrabold text-ink-900">{session?.scannedCount ?? 0}</span> من {session?.memberCount ?? 0}
            </p>
          </div>
        </div>
      ) : null}
    </section>
  );
});

export default QrAttendance;
