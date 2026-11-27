"use client";

/**
 * مركز مجموعات المدرس (أول شاشة بعد الدخول): بطاقات مجموعاته وقنواتها. لا شريط جانبي هنا؛ يظهر الشريط
 * (أدوات المجموعة) فقط عند فتح مجموعة. الكود ينسخ بنقرة، والإدارة التفصيلية (الأعضاء، الغلاف، تجديد الكود) في «إدارة المجموعات».
 */

import { Archive, Check, Copy, Plus, Settings2, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { EmptyState } from "@/components/cards";
import GroupCard, { ARCHIVED_TEACHER_CHANNELS, TEACHER_CHANNELS } from "@/components/hub/GroupCard";
import CreateGroupDialog from "@/components/hub/CreateGroupDialog";
import { useSession } from "@/components/session/SessionProvider";
import { Button, Spinner, useToast } from "@/components/ui";
import { useGroups } from "@/components/useGroups";

export default function TeacherHub() {
  const { user } = useSession();
  const toast = useToast();
  const { groups, error, reload } = useGroups();
  const [creating, setCreating] = useState(false);
  const [justCreated, setJustCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const activeGroups = (groups ?? []).filter((group) => group.status !== "archived");
  const archivedGroups = (groups ?? []).filter((group) => group.status === "archived");

  const copy = async (id: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(id);
      toast.success(`تم نسخ الكود ${code}`);
      window.setTimeout(() => setCopied((current) => (current === id ? null : current)), 2000);
    } catch {
      toast.error("تعذّر النسخ، انسخ الكود يدوياً");
    }
  };

  return (
    <div className="space-y-6" data-testid="teacher-hub">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink-900 sm:text-3xl">أهلاً {user?.displayName}</h1>
          <p className="mt-1 text-sm text-ink-500">اختر مجموعة لتفتح أدواتها: المحاضرات، الاستطلاعات، الكويز، الأسئلة والحضور.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/teacher?tab=groups" className="inline-flex items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-4 py-2.5 text-sm font-bold text-ink-700 transition-colors hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
            <Settings2 className="h-4 w-4" aria-hidden />
            إدارة المجموعات
          </Link>
          <Button tone="primary" onClick={() => setCreating(true)} data-testid="hub-create-group">
            <Plus className="h-4 w-4" aria-hidden />
            مجموعة جديدة
          </Button>
        </div>
      </div>

      {error && !groups ? (
        <p className="card p-4 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}

      {!groups && !error ? (
        <p className="card flex items-center justify-center gap-2 p-10 text-ink-500" role="status">
          <Spinner className="h-5 w-5" /> جارٍ تحميل مجموعاتك…
        </p>
      ) : null}

      {groups && activeGroups.length === 0 && archivedGroups.length === 0 ? (
        <EmptyState icon={Users} tone="violet" title="ابدأ بإنشاء مجموعتك الأولى" text="اكتب اسم المساق فقط؛ يُولَّد رقم المساق تلقائياً، وتحصل فوراً على كود تشاركه مع طلابك لينضموا. لا توجد بيانات جاهزة هنا: كل شيء يبدأ منك." actionLabel="إنشاء أول مجموعة" onAction={() => setCreating(true)} />
      ) : null}

      {groups && groups.length > 0 && activeGroups.length === 0 ? <EmptyState icon={Users} tone="violet" title="لا توجد مجموعات نشطة" text="كل مجموعاتك مؤرشفة. أنشئ مجموعة جديدة للفصل القادم أو استعد مجموعة من الأرشيف." actionLabel="مجموعة جديدة" onAction={() => setCreating(true)} /> : null}

      {activeGroups.length > 0 ? (
        <ul className="divide-y divide-ink-100 overflow-hidden rounded-2xl border border-ink-200 bg-white" aria-label="مجموعاتي">
          {activeGroups.map((group) => (
            <GroupCard
              key={group.id}
              group={group}
              base="/teacher"
              channels={TEACHER_CHANNELS}
              highlight={justCreated === group.id}
              footer={
                group.inviteCode ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-ink-300 bg-ink-50 px-3 py-2">
                    <span className="text-[11px] font-semibold text-ink-500">كود الانضمام</span>
                    <span className={`ltr select-all font-mono text-sm font-extrabold tracking-wider ${group.inviteEnabled ? "text-brand-700" : "text-ink-400 line-through"}`}>{group.inviteCode}</span>
                    <button
                      type="button"
                      onClick={() => void copy(group.id, group.inviteCode ?? "")}
                      className="rounded-lg p-1.5 text-ink-500 hover:bg-white hover:text-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
                      aria-label={`نسخ كود ${group.name}`}
                      data-testid={`hub-copy-${group.id}`}
                    >
                      {copied === group.id ? <Check className="h-4 w-4 text-emerald-600" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
                    </button>
                  </div>
                ) : null
              }
            />
          ))}
        </ul>
      ) : null}

      {archivedGroups.length > 0 ? (
        <details className="group/arch rounded-2xl border border-ink-200 bg-white" data-testid="hub-archived">
          <summary className="flex cursor-pointer list-none items-center gap-2.5 px-4 py-3 text-sm font-bold text-ink-700 [&::-webkit-details-marker]:hidden">
            <Archive className="h-4 w-4 text-ink-400" aria-hidden /> المجموعات المؤرشفة ({archivedGroups.length})
            <Link href="/teacher?tab=groups" className="ms-auto text-xs font-bold text-brand-700 hover:underline">
              استعادة أو حذف
            </Link>
          </summary>
          <ul className="divide-y divide-ink-100 border-t border-ink-100" aria-label="المجموعات المؤرشفة">
            {archivedGroups.map((group) => (
              <GroupCard key={group.id} group={group} base="/teacher" channels={ARCHIVED_TEACHER_CHANNELS} />
            ))}
          </ul>
        </details>
      ) : null}

      <CreateGroupDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(group) => {
          setJustCreated(group.id);
          void reload();
        }}
      />
    </div>
  );
}

