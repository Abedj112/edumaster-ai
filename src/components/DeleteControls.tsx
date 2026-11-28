"use client";

/**
 * أزرار الحذف النهائي بتأكيد سريع داخل السطر (بلا نوافذ منبثقة تعطّل المحاضرة):
 *  - DeleteItemButton: حذف عنصر واحد (نقرة ثم «نعم، احذف» / «إلغاء»).
 *  - DeleteAllButton: «حذف الكل» لمسح كل العناصر المتراكمة بضغطتين (طلب + تأكيد).
 * المكوّن لا يعرف شيئاً عن الـ API: يستدعي `onConfirm` ويعرض حالة الانشغال فقط.
 */

import { Trash2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui";

interface DeleteItemProps {
  onConfirm: () => Promise<void>;
  label?: string;
  testId?: string;
}

export function DeleteItemButton({ onConfirm, label = "حذف نهائي", testId = "delete-item" }: DeleteItemProps) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async (): Promise<void> => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };

  if (asking) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5" role="alertdialog" aria-label="تأكيد الحذف النهائي" data-testid={`${testId}-confirm`}>
        <span className="text-xs font-bold text-rose-800">حذف نهائي؟</span>
        <Button small tone="danger" busy={busy} onClick={() => void run()} data-testid={`${testId}-yes`}>
          نعم، احذف
        </Button>
        <Button small onClick={() => setAsking(false)} disabled={busy} data-testid={`${testId}-no`}>
          إلغاء
        </Button>
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setAsking(true)}
      className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-bold text-rose-800 transition hover:bg-rose-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
      aria-label={label}
      title={label}
      data-testid={testId}
    >
      <Trash2 className="h-3.5 w-3.5" aria-hidden />
      {label}
    </button>
  );
}

interface DeleteAllProps {
  onConfirm: () => Promise<void>;
  count: number;
  /** نص التأكيد، مثل «حذف كل الأسئلة نهائياً؟». */
  question: string;
  label?: string;
  testId?: string;
}

export function DeleteAllButton({ onConfirm, count, question, label = "حذف الكل", testId = "delete-all" }: DeleteAllProps) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async (): Promise<void> => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };

  if (count === 0) return null;
  if (asking) {
    return (
      <span className="flex flex-wrap items-center gap-2" role="alertdialog" aria-label={question} data-testid={`${testId}-confirm`}>
        <span className="text-xs font-bold text-rose-800">{question}</span>
        <Button small tone="danger" busy={busy} onClick={() => void run()} data-testid={`${testId}-yes`}>
          نعم، احذف الكل
        </Button>
        <Button small onClick={() => setAsking(false)} disabled={busy} data-testid={`${testId}-no`}>
          إلغاء
        </Button>
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setAsking(true)}
      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs font-bold text-rose-800 transition hover:bg-rose-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
      data-testid={testId}
    >
      <Trash2 className="h-3.5 w-3.5" aria-hidden />
      {label} <span className="ltr">({count})</span>
    </button>
  );
}
