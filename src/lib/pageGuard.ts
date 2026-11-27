/**
 * حراس الصفحات على الخادم (Server Components): يقرؤون ملف تعريف الارتباط الموقَّع ويعيدون التوجيه
 * إلى /login بلا جلسة، أو إلى الصفحة الرئيسة لدور المستخدم إن لم يكن الدور مسموحاً.
 * الحماية الأساسية للبيانات تبقى في مسارات الـ API؛ هذه تمنع تسرّب بيانات الصفحات المُولَّدة على الخادم.
 */

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { SESSION_COOKIE, userFromToken } from "@/lib/auth";
import { ROLE_HOME } from "@/lib/demoAccounts";
import { roleAllowed } from "@/lib/roles";
import type { UserAccount, UserRole } from "@/types/edumaster";

export async function requirePageUser(roles: readonly UserRole[], nextPath: string): Promise<UserAccount> {
  const store = await cookies();
  const user = await userFromToken(store.get(SESSION_COOKIE)?.value);
  if (!user) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  if (!roleAllowed(user.role, roles)) redirect(ROLE_HOME[user.role]);
  return user;
}
