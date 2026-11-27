import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import LoginView from "@/components/auth/LoginView";
import { SESSION_COOKIE, userFromToken } from "@/lib/auth";
import { googleLoginConfigured, safeNextPath } from "@/lib/googleAuth";
import { landingPathFor, purposeLink } from "@/lib/loginLanding";
import { NEW_TAB_REASON } from "@/lib/tabGuard";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "تسجيل الدخول" };

function first(value: string | string[] | undefined): string | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[]; code?: string | string[]; error?: string | string[]; reason?: string | string[] }> }) {
  const params = await searchParams;
  const code = first(params.code)?.trim().slice(0, 40) || null;
  /* الدخول يفتح «كل المجموعات» دائماً: next لا يُحفظ إلا لروابط الغرض (QR الحضور، دعوة الانضمام). */
  /* روابط الدعوة القديمة (/login?code=…) تُحوَّل إلى تدفق انضمام الطالب بعد الدخول: لا حقل كود هنا. */
  const next = purposeLink(safeNextPath(first(params.next))) ?? (code ? purposeLink(safeNextPath(`/student?code=${encodeURIComponent(code)}`)) : null);
  const error = first(params.error);
  const store = await cookies();
  const user = await userFromToken(store.get(SESSION_COOKIE)?.value);
  /* تبويب جديد/رابط منسوخ: لا نعيد المستخدم تلقائياً إلى الصفحة الداخلية؛ يجب أن يمرّ بالدخول من جديد. */
  const newTab = first(params.reason) === NEW_TAB_REASON;
  if (user && !newTab) {
    /* طالب مسجَّل يفتح رابط دعوة: يُنقل إلى صفحته والكود جاهز في خانة الانضمام. */
    if (user.role === "student" && code) redirect(`/student?code=${encodeURIComponent(code)}`);
    redirect(landingPathFor(user.role, next));
  }
  return <LoginView next={next} error={error} newTab={newTab} googleEnabled={googleLoginConfigured()} />;
}
