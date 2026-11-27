import type { Metadata } from "next";

import AttendScan from "@/components/student/AttendScan";
import { requirePageUser } from "@/lib/pageGuard";

export const metadata: Metadata = { title: "تسجيل الحضور" };
export const dynamic = "force-dynamic";

function clip(value: string | string[] | undefined, max: number): string {
  const text = Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
  return text.slice(0, max);
}

export default async function AttendPage({ searchParams }: { searchParams: Promise<{ s?: string | string[]; t?: string | string[] }> }) {
  const params = await searchParams;
  const sessionId = clip(params.s, 60);
  const token = clip(params.t, 40);
  /* بلا جلسة ⇒ الدخول ثم العودة لنفس الرابط (الرمز ما زال صالحاً 15–30 ثانية فقط). */
  await requirePageUser(["student"], `/student/attend?s=${encodeURIComponent(sessionId)}&t=${encodeURIComponent(token)}`);
  return (
    <main className="mx-auto max-w-md px-4 py-8">
      <AttendScan sessionId={sessionId} token={token} />
    </main>
  );
}
