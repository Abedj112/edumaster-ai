"use client";

/**
 * حارس المسارات في المتصفح:
 *  - بلا جلسة ⇒ /login (ومعه next لروابط الغرض فقط: QR الحضور ودعوة الانضمام)، ودور غير مسموح ⇒ الصفحة الرئيسة لدوره.
 *  - حارس التبويب: صفحة داخلية لا تُعرض إلا في تبويب وُلد من تسجيل دخول فعلي (انظر src/lib/tabGuard.ts)؛
 *    تبويب جديد أو رابط منسوخ ⇒ /login?reason=new-tab قبل عرض أي محتوى.
 * هذا تحسين للتجربة وطبقة إضافية؛ الحماية الفعلية تُفرض في الخادم (مسارات API وحراس الصفحات).
 */

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { useSession } from "@/components/session/SessionProvider";
import { Spinner } from "@/components/ui";
import { ROLE_HOME } from "@/lib/demoAccounts";
import { loginUrl } from "@/lib/loginLanding";
import { rolesForPath } from "@/lib/permissions";
import { BOOT_COOKIE, TAB_MARKER_KEY, isTabGuardExempt, loginUrlForNewTab } from "@/lib/tabGuard";

function randomMarker(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hasBootCookie(): boolean {
  return document.cookie.split(";").some((part) => part.trim().startsWith(`${BOOT_COOKIE}=`));
}

function clearBootCookie(): void {
  document.cookie = `${BOOT_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;
}

/** true = تبويب مصرَّح؛ false = تبويب جديد بلا علامة. يستهلك كوكي الولادة مرة واحدة. */
function claimTab(): boolean {
  try {
    if (window.sessionStorage.getItem(TAB_MARKER_KEY)) {
      if (hasBootCookie()) clearBootCookie();
      return true;
    }
    if (hasBootCookie()) {
      window.sessionStorage.setItem(TAB_MARKER_KEY, randomMarker());
      clearBootCookie();
      return true;
    }
  } catch {
    /* sessionStorage ممنوع (وضع خاص صارم): نفضّل الإغلاق الآمن */
  }
  return false;
}

export default function RouteGuard({ children, tabGuard = true }: { children: ReactNode; tabGuard?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const { info, user, loading } = useSession();
  const [tabOk, setTabOk] = useState<boolean | null>(null);

  const exempt = isTabGuardExempt(pathname);
  const isPublic = pathname === "/login";
  const allowedRoles = rolesForPath(pathname);
  const wrongRole = user !== null && allowedRoles !== null && !allowedRoles.includes(user.role);

  useEffect(() => {
    if (!tabGuard || exempt) {
      setTabOk(true);
      return;
    }
    const ok = claimTab();
    setTabOk(ok);
    if (!ok) router.replace(loginUrlForNewTab(pathname, window.location.search));
  }, [tabGuard, exempt, pathname, router]);

  useEffect(() => {
    if (isPublic || loading || tabOk !== true) return;
    if (info === null) {
      router.replace(loginUrl(`${pathname}${window.location.search}`));
    } else if (user && wrongRole) {
      router.replace(ROLE_HOME[user.role]);
    }
  }, [isPublic, loading, tabOk, info, user, wrongRole, pathname, router]);

  if (isPublic) return <>{children}</>;
  if (tabOk !== true || loading || info === null || wrongRole) {
    return (
      <div className="mx-auto flex max-w-7xl items-center justify-center gap-2 px-4 py-20 text-sm text-ink-500" role="status">
        <Spinner className="h-5 w-5" /> {tabOk === false ? "نُقلك إلى تسجيل الدخول…" : "جارٍ التحقق من الجلسة…"}
      </div>
    );
  }
  return <>{children}</>;
}
