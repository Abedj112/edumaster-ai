"use client";

import { Download, Eye, FileText } from "lucide-react";

import { formatBytes, previewable } from "@/lib/assignmentFormat";

export interface FileLike {
  fileId: string;
  name: string;
  sizeBytes: number;
}

/** رابط ملف واجب: اسمه وحجمه مع تنزيل ومعاينة (لـ PDF والصور). الرابط يمرّ على الخادم للتحقق من الصلاحية. */
export default function FileLinks({ file, testId = "assignment-file" }: { file: FileLike; testId?: string }) {
  const href = `/api/assignment-files/${encodeURIComponent(file.fileId)}`;
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-lg border border-ink-200 bg-ink-50 px-2.5 py-1.5 text-xs" data-testid={testId}>
      <FileText className="h-3.5 w-3.5 shrink-0 text-brand-700" aria-hidden />
      <span className="min-w-0 max-w-[16rem] truncate font-semibold text-ink-800" dir="auto" title={file.name}>
        {file.name}
      </span>
      <span className="ltr text-ink-500">{formatBytes(file.sizeBytes)}</span>
      {previewable(file.name) ? (
        <a href={`${href}?inline=1`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-bold text-brand-700 hover:underline" data-testid={`${testId}-preview`}>
          <Eye className="h-3.5 w-3.5" aria-hidden /> معاينة
        </a>
      ) : null}
      <a href={href} download className="inline-flex items-center gap-1 font-bold text-brand-700 hover:underline" data-testid={`${testId}-download`}>
        <Download className="h-3.5 w-3.5" aria-hidden /> تنزيل
      </a>
    </span>
  );
}
