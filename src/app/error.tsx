"use client";

import { RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect } from "react";

import { Button } from "@/components/ui";

/** حدّ الأخطاء العام: رسالة مفهومة وزر إعادة المحاولة بدل صفحة بيضاء. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto max-w-md px-4 py-16 text-center" role="alert">
      <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-700 text-white">
        <TriangleAlert className="h-7 w-7" aria-hidden />
      </span>
      <h1 className="text-xl font-extrabold text-ink-900">حدث خطأ غير متوقع</h1>
      <p className="mt-2 text-sm text-ink-600">لم يتم حفظ أي شيء بشكل خاطئ. جرّب مرة أخرى، وإن تكرر الخطأ فأعد تحميل الصفحة.</p>
      <div className="mt-5 flex justify-center gap-2">
        <Button tone="primary" onClick={reset}>
          <RefreshCw className="h-4 w-4" aria-hidden />
          إعادة المحاولة
        </Button>
        <Button onClick={() => window.location.assign("/")}>الصفحة الرئيسية</Button>
      </div>
    </main>
  );
}
