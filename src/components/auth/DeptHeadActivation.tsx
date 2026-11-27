"use client";

/**
 * زرّ «تفعيل صلاحية رئيس القسم»: يظهر للمدرس ببريد الجامعة فقط (والخادم يتحقق مجدداً).
 * الرمز السري يُكتب في حقل كلمة مرور ويُرسل إلى الخادم وحده؛ لا يُحفظ في المتصفح ولا يُسجَّل.
 * عند النجاح تُجدَّد الجلسة بالدور الجديد ثم يُعاد توجيه المستخدم.
 */

import { KeyRound, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { readResult, useSession } from "@/components/session/SessionProvider";
import { Button, Field, INPUT_CLASS, Modal, useToast } from "@/components/ui";

export default function DeptHeadActivation({ onDone }: { onDone?: () => void }) {
  const { apiFetch, user, refresh } = useSession();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user?.canActivateDeptHead) return null;

  const close = (): void => {
    setOpen(false);
    setCode("");
    setError(null);
  };

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy || code.trim().length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const response = await apiFetch("/api/auth/dept-head", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim() }),
      });
      const result = await readResult<{ redirect: string }>(response);
      if (!result.ok) {
        setError(result.error ?? "تعذّر التفعيل");
        return;
      }
      toast.success("تم تفعيل صلاحية رئيس القسم");
      close();
      await refresh();
      onDone?.();
      router.replace(result.data?.redirect ?? "/teacher");
      router.refresh();
    } catch {
      setError("تعذّر الاتصال بالخادم");
    } finally {
      setBusy(false);
      setCode("");
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-900 bg-amber-700 px-2 py-2 text-xs font-bold text-white hover:bg-amber-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
        data-testid="activate-dept-head"
      >
        <ShieldCheck className="h-4 w-4" aria-hidden />
        تفعيل صلاحية رئيس القسم
      </button>
      <Modal open={open} onClose={close} title="تفعيل صلاحية رئيس القسم">
        <form onSubmit={(event) => void submit(event)} className="space-y-3" autoComplete="off">
          <p className="text-sm text-ink-600">أدخل الرمز السري الخاص برئاسة القسم. يتحقق منه الخادم وحده، وعند نجاحه تُفتح لك «الرسائل السرية» من الطلبة.</p>
          <Field label="الرمز السري">
            <div className="relative">
              <KeyRound className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden />
              <input
                type="password"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className={`${INPUT_CLASS} pr-9 ltr`}
                autoComplete="off"
                spellCheck={false}
                maxLength={200}
                data-testid="dept-head-code"
                aria-invalid={error ? true : undefined}
              />
            </div>
          </Field>
          {error ? (
            <p className="rounded-lg border border-rose-900 bg-rose-700 px-3 py-2 text-sm font-semibold text-white" role="alert" data-testid="dept-head-error">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button onClick={close}>إلغاء</Button>
            <Button tone="primary" type="submit" busy={busy} disabled={code.trim().length === 0} data-testid="dept-head-submit">
              تفعيل
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
