"use client";

/**
 * صفحة المسح للطالب: تفتح من رابط QR، تسجّل الحضور تلقائياً مرة واحدة، وتعرض نتيجة واضحة.
 * الرمز صالح 15–30 ثانية فقط؛ إن انتهى يُطلب من الطالب تصوير الرمز الظاهر الآن.
 */

import { CircleCheck, Clock3, ScanLine, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useSession } from "@/components/session/SessionProvider";
import { Spinner } from "@/components/ui";

interface Info {
  groupName: string;
  courseName: string;
  title: string;
  date: string;
  open: boolean;
}

type Phase =
  | { kind: "loading" }
  | { kind: "done"; status: "present" | "late"; already: boolean }
  | { kind: "error"; message: string; code: string | null };

export default function AttendScan({ sessionId, token }: { sessionId: string; token: string }) {
  const { apiFetch } = useSession();
  const [info, setInfo] = useState<Info | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!sessionId || !token) {
      setPhase({ kind: "error", message: "الرابط ناقص. صوّر رمز QR الظاهر على شاشة المدرس.", code: "bad_link" });
      return;
    }
    void (async () => {
      try {
        const infoResponse = await apiFetch(`/api/attendance/scan?sessionId=${encodeURIComponent(sessionId)}`);
        const infoBody = (await infoResponse.json().catch(() => ({}))) as { info?: Info; error?: string };
        if (infoResponse.ok && infoBody.info) setInfo(infoBody.info);
        const response = await apiFetch("/api/attendance/scan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId, token }) });
        const body = (await response.json().catch(() => ({}))) as { result?: { status: "present" | "late"; alreadyRegistered: boolean }; error?: string; details?: { code?: string } };
        if (response.ok && body.result) setPhase({ kind: "done", status: body.result.status === "late" ? "late" : "present", already: body.result.alreadyRegistered });
        else setPhase({ kind: "error", message: body.error ?? "تعذّر تسجيل حضورك.", code: body.details?.code ?? null });
      } catch {
        setPhase({ kind: "error", message: "تعذّر الاتصال بالخادم. تحقق من الإنترنت ثم صوّر الرمز مرة أخرى.", code: "network" });
      }
    })();
  }, [apiFetch, sessionId, token]);

  return (
    <section className="card p-6 text-center" aria-live="polite">
      {phase.kind === "loading" ? (
        <div className="flex flex-col items-center gap-3 py-6 text-ink-600">
          <Spinner className="h-8 w-8" />
          <p className="text-sm">جارٍ تسجيل حضورك…</p>
        </div>
      ) : null}

      {phase.kind === "done" ? (
        <div className="flex flex-col items-center gap-3 py-4">
          <span className={`flex h-16 w-16 items-center justify-center rounded-full ${phase.status === "late" ? "bg-amber-500 text-slate-950" : "bg-emerald-600 text-white"}`}>
            {phase.status === "late" ? <Clock3 className="h-8 w-8" aria-hidden /> : <CircleCheck className="h-8 w-8" aria-hidden />}
          </span>
          <h1 className="text-xl font-extrabold text-ink-900">{phase.already ? "حضورك مسجَّل مسبقاً" : phase.status === "late" ? "سُجّلتَ متأخراً" : "تم تسجيل حضورك"}</h1>
          {phase.status === "late" ? <p className="text-sm leading-7 text-amber-800">وصلت بعد المهلة المحددة، ويُحتسب التأخر غياباً في كشف المساق.</p> : null}
        </div>
      ) : null}

      {phase.kind === "error" ? (
        <div className="flex flex-col items-center gap-3 py-4">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-red-700 text-white">
            {phase.code === "token_expired" ? <ScanLine className="h-8 w-8" aria-hidden /> : <TriangleAlert className="h-8 w-8" aria-hidden />}
          </span>
          <h1 className="text-xl font-extrabold text-ink-900">{phase.code === "token_expired" ? "انتهت صلاحية الرمز" : "لم يُسجَّل حضورك"}</h1>
          <p className="text-sm leading-7 text-ink-600">{phase.message}</p>
        </div>
      ) : null}

      {info ? (
        <dl className="mt-4 divide-y divide-ink-100 rounded-xl border border-ink-200 text-start text-sm">
          <div className="flex justify-between gap-3 px-4 py-2.5">
            <dt className="text-ink-500">المجموعة</dt>
            <dd className="font-bold text-ink-800">{info.groupName}</dd>
          </div>
          {info.courseName ? (
            <div className="flex justify-between gap-3 px-4 py-2.5">
              <dt className="text-ink-500">المساق</dt>
              <dd className="font-bold text-ink-800">{info.courseName}</dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-3 px-4 py-2.5">
            <dt className="text-ink-500">المحاضرة</dt>
            <dd className="font-bold text-ink-800">{info.title || info.date}</dd>
          </div>
        </dl>
      ) : null}

      <Link href="/student" className="mt-5 inline-block text-sm font-bold text-brand-700 hover:underline">
        العودة إلى صفحتي
      </Link>
    </section>
  );
}
