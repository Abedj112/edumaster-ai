"use client";

import { Check, Copy } from "lucide-react";
import { useState, type FormEvent } from "react";

import { readResult, useSession } from "@/components/session/SessionProvider";
import { Button, Field, INPUT_CLASS, Modal, useToast } from "@/components/ui";
import { invalidateGroups } from "@/components/useGroups";
import type { GroupView } from "@/lib/groupViews";

/** نافذة إنشاء مجموعة: المدرس يكتب اسم المساق فقط؛ رقم المساق (CRS-NNNN) وكود الانضمام يُولَّدان تلقائياً ويظهران بعد الإنشاء. */
export default function CreateGroupDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (group: GroupView) => void }) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const [courseName, setCourseName] = useState("");
  const [name, setName] = useState("");
  const [capacity, setCapacity] = useState("100");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<GroupView | null>(null);
  const [copied, setCopied] = useState(false);

  const reset = () => {
    setCourseName("");
    setName("");
    setCapacity("100");
    setError(null);
    setCreated(null);
    setCopied(false);
  };
  const close = () => {
    reset();
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await readResult<{ group: GroupView }>(
        await apiFetch("/api/groups", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseName: courseName.trim(), name: name.trim() || undefined, capacity: Number(capacity) || undefined }) }),
      );
      if (!result.ok || !result.data) {
        setError(result.error ?? "تعذّر إنشاء المجموعة");
        return;
      }
      invalidateGroups();
      setCreated(result.data.group);
      onCreated(result.data.group);
    } catch {
      setError("تعذّر الاتصال بالخادم");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!created?.inviteCode) return;
    try {
      await navigator.clipboard.writeText(created.inviteCode);
      setCopied(true);
      toast.success(`تم نسخ الكود ${created.inviteCode}`);
    } catch {
      toast.error("تعذّر النسخ، انسخ الكود يدوياً");
    }
  };

  return (
    <Modal open={open} onClose={close} title={created ? "تم إنشاء المجموعة" : "مجموعة جديدة"}>
      {created ? (
        <div className="space-y-4 text-center" data-testid="group-created">
          <p className="text-sm text-ink-600" data-testid="created-course">
            <span className="font-extrabold text-ink-900">{created.courseName}</span>
            <span aria-hidden> · </span>
            <span className="ltr inline-block rounded-md bg-ink-100 px-1.5 py-0.5 font-mono text-xs font-bold text-ink-700" data-testid="created-course-code" title="رقم المساق (يُولَّد تلقائياً)">
              {created.courseCode}
            </span>
          </p>
          <p className="text-sm text-ink-600">
            شارك هذا الكود مع طلابك لينضموا إلى «{created.name}»:
          </p>
          <p className="ltr select-all rounded-xl border border-dashed border-ink-300 bg-ink-50 p-4 font-mono text-3xl font-extrabold tracking-widest text-brand-700" data-testid="created-code">
            {created.inviteCode}
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button tone="primary" onClick={() => void copy()}>
              {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
              {copied ? "تم النسخ ✓" : "نسخ الكود"}
            </Button>
            <Button onClick={close}>تم</Button>
          </div>
        </div>
      ) : (
        <form className="space-y-3" onSubmit={(event) => void submit(event)} noValidate>
          <Field label="اسم المساق">
            <input value={courseName} onChange={(event) => setCourseName(event.target.value)} className={INPUT_CLASS} placeholder="مثال: هياكل البيانات والخوارزميات" maxLength={80} required autoFocus data-testid="course-name-input" />
          </Field>
          <p className="flex items-center gap-2 rounded-xl border border-dashed border-ink-300 bg-ink-50 px-3 py-2 text-xs text-ink-600" data-testid="course-code-auto">
            <span className="font-semibold text-ink-700">رقم المساق</span>
            <span className="ltr rounded-md bg-white px-1.5 py-0.5 font-mono font-bold text-ink-500 ring-1 ring-ink-200">CRS-####</span>
            يُولَّد تلقائياً عند الإنشاء ويظهر لك بعده.
          </p>
          <Field label="اسم المجموعة (اختياري)">
            <input value={name} onChange={(event) => setName(event.target.value)} className={INPUT_CLASS} placeholder="مثال: شعبة الأحد صباحاً" maxLength={60} />
          </Field>
          <details>
            <summary className="cursor-pointer text-xs font-semibold text-ink-500">خيارات إضافية</summary>
            <div className="mt-2 max-w-[12rem]">
              <Field label="أقصى عدد للطلاب">
                <input type="number" min={1} max={500} value={capacity} onChange={(event) => setCapacity(event.target.value)} className={`${INPUT_CLASS} ltr`} />
              </Field>
            </div>
          </details>
          {error ? (
            <p role="alert" className="rounded-lg bg-red-700 p-2.5 text-sm text-white">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 pt-1">
            <Button onClick={close}>إلغاء</Button>
            <Button type="submit" tone="primary" busy={busy} disabled={!courseName.trim()} data-testid="create-group-submit">
              إنشاء وتوليد الكود
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
