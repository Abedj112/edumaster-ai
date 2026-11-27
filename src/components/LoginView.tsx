"use client";

/**
 * صفحة الدخول: زر واحد «المتابعة بحساب Google» للدخول وإنشاء الحساب معاً.
 * لا يوجد هنا أي حقل لكود المجموعة: الطالب يدخل الكود من صفحته بعد تسجيل الدخول (تدفق انضمام الطالب).
 */

import { Bell, BrainCircuit, ShieldCheck, TriangleAlert, Video, Zap } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import HebronLogo from "@/components/HebronLogo";
import { Spinner } from "@/components/ui";
import { clearSavedNavigation } from "@/lib/navState";

const ERROR_MESSAGES: Record<string, string> = {
  denied: "ألغيت الدخول من نافذة Google. اضغط الزر للمحاولة مرة أخرى.",
  bad_state: "انتهت صلاحية محاولة الدخول. اضغط الزر وابدأ من جديد.",
  not_configured: "الدخول عبر Google غير مفعّل على هذا الخادم بعد. اطلب من مسؤول النظام إكمال الإعداد.",
  unverified: "بريد Google هذا غير موثَّق. وثّقه من حسابك في Google ثم حاول مجدداً.",
  domain_not_allowed: "هذا البريد غير مسموح له بالدخول. استخدم بريد جامعتك.",
  disabled: "هذا الحساب معطَّل. تواصل مع مسؤول النظام.",
  conflict: "هذا البريد مرتبط بحساب Google آخر. استخدم الحساب الذي سجّلت به أول مرة.",
  exchange_failed: "تعذّر إكمال الدخول مع Google. حاول مرة أخرى بعد قليل.",
  profile_failed: "تعذّر قراءة بيانات حسابك من Google. حاول مرة أخرى.",
  rate_limited: "محاولات كثيرة خلال وقت قصير. انتظر دقيقة ثم حاول.",
  server_error: "حدث خطأ غير متوقع على الخادم. حاول مرة أخرى.",
};

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z" />
      <path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.9 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

export default function LoginView({
  next,
  error,
  newTab = false,
  googleEnabled,
}: {
  next: string | null;
  error: string | null;
  /** فُتحت هذه الصفحة لأن المستخدم جاء من تبويب جديد أو رابط منسوخ (حارس التبويب). */
  newTab?: boolean;
  googleEnabled: boolean;
}) {
  const [busy, setBusy] = useState(false);

  /* الدخول يفتح «كل المجموعات» دائماً: نمسح أي حالة تنقّل محفوظة من جلسة سابقة قبل أن يبدأ المستخدم. */
  useEffect(() => {
    clearSavedNavigation();
  }, []);

  const message = error ? (ERROR_MESSAGES[error] ?? "تعذّر تسجيل الدخول. حاول مرة أخرى.") : null;

  const startGoogle = useCallback(() => {
    setBusy(true);
    const query = new URLSearchParams();
    if (next) query.set("next", next);
    window.location.assign(`/api/auth/google${query.size > 0 ? `?${query.toString()}` : ""}`);
  }, [next]);

  return (
    <main className="mx-auto grid max-w-6xl gap-6 px-4 pb-12 pt-4 lg:grid-cols-[1.1fr_1fr] lg:items-stretch lg:gap-10 lg:pt-8">
      {/* اللوحة الترحيبية: تدرّج فيروزي عميق بأشكال هندسية ناعمة ومزايا المنصة */}
      <section className="page-rise relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-700 via-brand-800 to-brand-950 p-7 text-white shadow-xl shadow-brand-950/30 sm:p-10" aria-label="عن المنصة">
        <span className="pointer-events-none absolute -start-16 -top-16 h-56 w-56 rounded-full bg-sun-400/30 blur-2xl" aria-hidden />
        <span className="pointer-events-none absolute -bottom-20 -end-10 h-64 w-64 rounded-full bg-coral-500/30 blur-3xl" aria-hidden />
        <span className="pointer-events-none absolute end-10 top-10 h-24 w-24 animate-floaty rounded-3xl border-2 border-white/15 bg-white/5" aria-hidden />
        <span className="pointer-events-none absolute bottom-24 start-10 h-14 w-14 animate-floaty rounded-full border-2 border-sun-300/40" style={{ animationDelay: "1.5s" }} aria-hidden />
        <div className="relative">
          <div className="flex items-center gap-3">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-sun-400 to-coral-500 text-white shadow-lg">
              <BrainCircuit className="h-7 w-7" aria-hidden />
            </span>
            <span className="h-10 w-px bg-white/25" aria-hidden />
            <HebronLogo className="h-14 w-14" />
          </div>
          <h1 className="mt-6 text-3xl font-extrabold leading-tight sm:text-4xl">
            تعلّم أذكى مع <span className="text-sun-300">EduMaster AI</span>
          </h1>
          <p className="mt-3 max-w-md text-base leading-8 text-brand-100">منصة تعليمية تفاعلية تجمع المحاضرة والاختبار القصير والحضور والرسائل في مكان واحد، بتصميم مريح يناسب ساعات العمل الطويلة.</p>
          <ul className="mt-7 space-y-3">
            {[
              { icon: Video, title: "محاضرات إلكترونية بنقرة", text: "ادخل إلى Google Meet من داخل مجموعتك مباشرة." },
              { icon: Zap, title: "كويز واستطلاع لحظي", text: "إجابات الطلبة تصل المدرس فوراً أثناء الشرح." },
              { icon: Bell, title: "رسائل بتنبيه صوتي", text: "لا يفوتك سؤال ولا إشعار، ويمكنك كتم الصوت متى شئت." },
            ].map((item) => (
              <li key={item.title} className="flex items-start gap-3 rounded-2xl bg-white/10 p-3 ring-1 ring-white/15 backdrop-blur-sm">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-sun-300 ring-1 ring-white/20">
                  <item.icon className="h-5 w-5" aria-hidden />
                </span>
                <span>
                  <span className="block text-sm font-extrabold">{item.title}</span>
                  <span className="block text-sm text-brand-100">{item.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <div className="flex flex-col justify-center">
        <section className="card page-rise p-6 sm:p-8" aria-label="تسجيل الدخول" style={{ animationDelay: "0.08s" }}>
          <h2 className="text-2xl font-extrabold text-ink-900">أهلاً بك</h2>
          <p className="mb-5 mt-1 text-sm text-ink-600">سجّل الدخول أو أنشئ حسابك بنقرة واحدة، بلا كلمة مرور.</p>

          {newTab && !message ? (
            <p role="status" className="mb-4 flex items-start gap-2 rounded-xl border-2 border-amber-900 bg-amber-700 px-3 py-2.5 text-sm leading-7 text-white">
              <ShieldCheck className="mt-1 h-4 w-4 shrink-0" aria-hidden />
              <span>لحماية حسابك لا تُفتح الصفحات الداخلية من تبويب جديد أو رابط منسوخ. سجّل الدخول من جديد للمتابعة.</span>
            </p>
          ) : null}
          {message ? (
            <p role="alert" className="mb-4 flex items-start gap-2 rounded-xl border-2 border-rose-900 bg-rose-700 px-3 py-2.5 text-sm text-white">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{message}</span>
            </p>
          ) : null}

          <button
            type="button"
            onClick={startGoogle}
            disabled={busy || !googleEnabled}
            className="flex w-full items-center justify-center gap-3 rounded-2xl border-2 border-ink-300 bg-white px-4 py-3.5 text-base font-extrabold text-ink-800 shadow-md transition hover:-translate-y-0.5 hover:border-brand-400 hover:shadow-lift focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-200 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0"
          >
            {busy ? <Spinner className="h-5 w-5" /> : <GoogleMark />}
            {busy ? "جارٍ التحويل إلى Google…" : "المتابعة بحساب Google"}
          </button>

          {!googleEnabled ? (
            <p className="mt-3 rounded-xl bg-amber-700 p-3 text-xs leading-6 text-white ring-1 ring-amber-200" role="status">
              الدخول عبر Google غير مفعّل على هذا الخادم بعد. على المسؤول ضبط <span className="ltr font-mono">GOOGLE_CLIENT_ID</span> و<span className="ltr font-mono">GOOGLE_CLIENT_SECRET</span>
              .
            </p>
          ) : null}

          <p className="mt-5 flex items-center justify-center gap-1.5 text-xs text-ink-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
            لا نحصل على كلمة مرور حسابك؛ نستلم اسمك وبريدك فقط.
          </p>
        </section>

      </div>
    </main>
  );
}
