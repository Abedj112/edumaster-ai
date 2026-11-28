"use client";

/**
 * زرّ «العودة إلى دكتور عادي»: يظهر لرئيس القسم (حساب حقيقي ببريد الجامعة) ويعيد حسابه إلى مدرس عادي بلا كود.
 * الخادم يعيد توقيع الجلسة بالدور الجديد في الاستجابة نفسها، فتتحول الواجهة فوراً (تختفي «الرسائل السرية») بلا خروج ودخول،
 * ويبقى بالإمكان الترقية مجدداً لاحقاً بزر «تفعيل صلاحية رئيس القسم» والرمز.
 */

import { UserRoundCog } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { readResult, useSession } from "@/components/session/SessionProvider";
import { Button, useToast } from "@/components/ui";

export default function DeptHeadRevert({ onDone }: { onDone?: () => void }) {
  const { apiFetch, user, refresh } = useSession();
  const router = useRouter();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!user || user.role !== "dept_head" || !user.canRevertDeptHead) return null;

  const revert = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const response = await apiFetch("/api/auth/dept-head", { method: "DELETE" });
      const result = await readResult<{ redirect: string }>(response);
      if (!result.ok) {
        toast.error(result.error ?? "تعذّرت العودة");
        return;
      }
      toast.success("عدت إلى حساب دكتور عادي");
      setAsking(false);
      await refresh();
      onDone?.();
      router.replace(result.data?.redirect ?? "/teacher");
      router.refresh();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setBusy(false);
    }
  };

  if (asking) {
    return (
      <div className="mt-2 space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-2" role="alertdialog" aria-label="تأكيد العودة إلى دكتور عادي" data-testid="revert-dept-head-confirm">
        <p className="text-xs font-bold leading-6 text-amber-950">ستفقد صلاحية رئيس القسم (ومنها الرسائل السرية) ويمكنك تفعيلها لاحقاً بالرمز. متابعة؟</p>
        <div className="flex gap-2">
          <Button small tone="primary" busy={busy} onClick={() => void revert()} data-testid="revert-dept-head-yes">
            نعم، عودة
          </Button>
          <Button small onClick={() => setAsking(false)} disabled={busy} data-testid="revert-dept-head-no">
            إلغاء
          </Button>
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setAsking(true)}
      className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-900 bg-white px-2 py-2 text-xs font-bold text-amber-950 hover:bg-amber-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
      data-testid="revert-dept-head"
    >
      <UserRoundCog className="h-4 w-4" aria-hidden />
      العودة إلى دكتور عادي
    </button>
  );
}
