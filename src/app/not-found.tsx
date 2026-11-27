import { Compass } from "lucide-react";
import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md px-4 py-16 text-center">
      <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-700 text-white">
        <Compass className="h-7 w-7" aria-hidden />
      </span>
      <h1 className="text-xl font-extrabold text-ink-900">الصفحة غير موجودة</h1>
      <p className="mt-2 text-sm text-ink-600">قد يكون الرابط قديماً أو غير صحيح.</p>
      <Link href="/" className="mt-5 inline-flex rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
        العودة إلى الرئيسية
      </Link>
    </main>
  );
}
