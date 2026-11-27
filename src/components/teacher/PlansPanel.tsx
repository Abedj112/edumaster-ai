"use client";

/**
 * الخطط العلاجية المقترحة (للمدرس فقط): يحلّل النظام أداء المجموعة (إتقان المفاهيم، الكويزات، الغياب) ويقترح خططاً بأدلة.
 * المدرس يراجع كل خطة: يعدّل العنوان والإجراءات والطلبة المستهدفين، ثم يعتمدها ويطبّقها فتصل الطلبة كإشعار شخصي.
 * لا يصل شيء للطلبة قبل «التطبيق». المجموعة المؤرشفة للقراءة فقط.
 */

import { Bot, CheckCheck, ChevronDown, ChevronUp, ClipboardList, Plus, RotateCcw, Send, Sparkles, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { EmptyState } from "@/components/cards";
import IconTile from "@/components/IconTile";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { GroupPicker, GroupsGate, pickInitialGroup, useGroupParam, useTeacherGroups } from "@/components/teacher/useTeacherGroups";
import { Button, Field, INPUT_CLASS, useToast } from "@/components/ui";
import type { GroupMember } from "@/lib/groupViews";
import { ACTION_KIND_LABELS } from "@/lib/teacherPlanLabels";
import type { TeacherPlanView } from "@/lib/teacherPlans";
import { TEACHER_PLAN_ACTION_KINDS, type TeacherPlanActionKind } from "@/types/edumaster";

interface PlansResponse {
  plans: TeacherPlanView[];
  insights: { hasData: boolean; lines: string[] };
  aiAvailable: boolean;
  writable: boolean;
}

const STATUS_LABEL: Record<TeacherPlanView["status"], { text: string; chip: string }> = {
  suggested: { text: "مقترحة", chip: "bg-sky-700 text-white ring-sky-200" },
  approved: { text: "معتمدة", chip: "bg-emerald-700 text-white ring-emerald-200" },
  applied: { text: "مطبَّقة", chip: "bg-ink-100 text-ink-700 ring-ink-200" },
  dismissed: { text: "مُهمَلة", chip: "bg-ink-50 text-ink-500 ring-ink-200" },
};

interface Draft {
  title: string;
  summary: string;
  teacherNote: string;
  actions: Array<{ id: string | null; kind: TeacherPlanActionKind; title: string; detail: string }>;
  targets: string[];
}

function draftOf(plan: TeacherPlanView): Draft {
  return { title: plan.title, summary: plan.summary, teacherNote: plan.teacherNote, actions: plan.actions.map((action) => ({ id: action.id, kind: action.kind, title: action.title, detail: action.detail })), targets: plan.targets.map((target) => target.id) };
}

export default function PlansPanel() {
  const { apiFetch } = useSession();
  const toast = useToast();
  const { groups, error: groupsError } = useTeacherGroups();
  const preferred = useGroupParam();
  const [sectionId, setSectionId] = useState("");
  const [data, setData] = useState<PlansResponse | null>(null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [useAi, setUseAi] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (groups && groups.length > 0 && !groups.some((group) => group.id === sectionId)) setSectionId(pickInitialGroup(groups, preferred));
  }, [groups, sectionId, preferred]);

  const load = useCallback(async () => {
    if (!sectionId) return;
    try {
      const result = await readResult<PlansResponse>(await apiFetch(`/api/teacher/plans?sectionId=${encodeURIComponent(sectionId)}`));
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الخطط");
      setData(result.data);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحميل الخطط");
    }
  }, [apiFetch, sectionId]);

  useEffect(() => {
    setData(null);
    setOpenId(null);
    setNotice(null);
    void load();
    if (!sectionId) return;
    void (async () => {
      const result = await readResult<{ members: GroupMember[] }>(await apiFetch(`/api/groups/${encodeURIComponent(sectionId)}`));
      setMembers(result.ok && result.data ? result.data.members : []);
    })();
  }, [load, apiFetch, sectionId]);

  const post = useCallback(
    async (body: Record<string, unknown>, label: string): Promise<{ ok: boolean; data: Record<string, any> | null }> => {
      setBusy(label);
      try {
        const result = await readResult<Record<string, any>>(await apiFetch("/api/teacher/plans", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
        if (!result.ok) {
          toast.error(result.error ?? "تعذّرت العملية");
          return { ok: false, data: null };
        }
        return { ok: true, data: result.data };
      } finally {
        setBusy(null);
      }
    },
    [apiFetch, toast],
  );

  const generate = async () => {
    setNotice(null);
    const result = await post({ action: "generate", sectionId, useAi }, "generate");
    if (!result.ok || !result.data) return;
    const created = (result.data.created as unknown[]).length;
    if (created > 0) toast.success(`اقتُرحت ${created} خطة جديدة`);
    else if (result.data.reason === "no_data") setNotice("لا توجد بيانات كافية بعد: أجرِ كويزاً أو سجّل حضوراً أو انتظر تقييمات الطلبة، ثم أعد التحليل.");
    else setNotice("لا جديد: الخطط الحالية تغطي وضع المجموعة، أو لا توجد مشكلات تستحق خطة الآن.");
    await load();
  };

  const toggle = (plan: TeacherPlanView) => {
    if (openId === plan.id) {
      setOpenId(null);
      setDraft(null);
    } else {
      setOpenId(plan.id);
      setDraft(draftOf(plan));
    }
  };

  const save = async (plan: TeacherPlanView): Promise<boolean> => {
    if (!draft) return false;
    const result = await post({ action: "edit", planId: plan.id, title: draft.title, summary: draft.summary, teacherNote: draft.teacherNote, targetStudentIds: draft.targets, actions: draft.actions.map((action) => ({ id: action.id ?? undefined, kind: action.kind, title: action.title, detail: action.detail })) }, `save-${plan.id}`);
    if (result.ok) await load();
    return result.ok;
  };

  const act = async (plan: TeacherPlanView, action: "approve" | "dismiss" | "reopen" | "apply") => {
    if (action === "apply" && draft && openId === plan.id) {
      const saved = await save(plan);
      if (!saved) return;
    }
    const result = await post({ action, planId: plan.id }, `${action}-${plan.id}`);
    if (!result.ok || !result.data) return;
    if (action === "apply") toast.success(`وصلت الخطة إلى ${result.data.notified as number} من الطلبة`);
    if (action === "approve") toast.success("اعتُمدت الخطة");
    await load();
    if (action === "apply" || action === "dismiss") {
      setOpenId(null);
      setDraft(null);
    }
  };

  const writable = data?.writable ?? false;
  const memberName = useMemo(() => new Map(members.map((member) => [member.id, member.name])), [members]);

  if (groups === null || groups.length === 0 || (groupsError && !groups)) return <GroupsGate groups={groups} error={groupsError} />;

  return (
    <div className="space-y-5">
      <GroupPicker groups={groups} value={sectionId} onChange={setSectionId} />

      <section className="card p-4 sm:p-5" aria-label="تحليل أداء المجموعة">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <IconTile icon={Sparkles} tone="violet" size="md" />
            <div>
              <h2 className="text-base font-extrabold text-ink-900">اقتراح خطط من أداء المجموعة</h2>
              <p className="mt-0.5 text-sm leading-6 text-ink-600">يقرأ النظام درجات المفاهيم ونتائج الكويزات والغياب، ويقترح خطة لكل مشكلة بأرقامها. أنت من يقرر: عدّل، اعتمد، ثم طبّق.</p>
              {data ? <p className="mt-1 text-xs text-ink-500">{data.insights.lines.join(" · ")}</p> : null}
            </div>
          </div>
          <div className="flex flex-col items-stretch gap-2 sm:items-end">
            <Button tone="primary" onClick={() => void generate()} busy={busy === "generate"} disabled={!writable || !sectionId}>
              <Sparkles className="h-4 w-4" aria-hidden /> حلّل واقترح خططاً
            </Button>
            <label className={`flex items-center gap-2 text-xs ${data?.aiAvailable ? "text-ink-700" : "text-ink-400"}`}>
              <input type="checkbox" checked={useAi && Boolean(data?.aiAvailable)} disabled={!data?.aiAvailable} onChange={(event) => setUseAi(event.target.checked)} className="h-4 w-4 rounded border-ink-300" />
              <Bot className="h-3.5 w-3.5" aria-hidden />
              {data?.aiAvailable ? "تحسين الصياغة بالذكاء الاصطناعي" : "الذكاء الاصطناعي غير مفعّل: تُستعمل القواعد المحلية"}
            </label>
          </div>
        </div>
        {!writable && data ? <p className="mt-3 rounded-lg bg-amber-700 px-3 py-2 text-xs text-white">المجموعة مؤرشفة: الخطط للقراءة فقط.</p> : null}
        {notice ? (
          <p className="mt-3 rounded-lg bg-ink-50 px-3 py-2 text-sm text-ink-700" role="status">
            {notice}
          </p>
        ) : null}
      </section>

      {error && !data ? (
        <p className="card p-4 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}

      {data && data.plans.length === 0 ? <EmptyState icon={ClipboardList} tone="violet" title="لا خطط بعد" text="اضغط «حلّل واقترح خططاً» لتظهر هنا الخطط المبنية على أداء هذه المجموعة." /> : null}

      {data && data.plans.length > 0 ? (
        <ul className="divide-y divide-ink-100 overflow-hidden rounded-2xl border border-ink-200 bg-white" aria-label="الخطط العلاجية">
          {data.plans.map((plan) => {
            const open = openId === plan.id;
            const status = STATUS_LABEL[plan.status];
            const locked = !writable || plan.status === "applied";
            return (
              <li key={plan.id} data-testid={`plan-${plan.id}`}>
                <button type="button" onClick={() => toggle(plan)} className="flex w-full items-center gap-3 px-4 py-3.5 text-start hover:bg-ink-50 focus:outline-none focus-visible:bg-ink-50" aria-expanded={open}>
                  <IconTile icon={ClipboardList} tone={plan.status === "applied" ? "slate" : "violet"} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-extrabold text-ink-900">{plan.title}</span>
                    <span className="block truncate text-xs text-ink-500">
                      <span className="ltr">{plan.targets.length}</span> طالب مستهدف · {plan.actions.length} إجراءات{plan.source === "ai" ? " · صياغة بالذكاء الاصطناعي" : ""}
                    </span>
                  </span>
                  <span className={`chip ring-1 ring-inset ${status.chip}`}>{status.text}</span>
                  {open ? <ChevronUp className="h-4 w-4 text-ink-400" aria-hidden /> : <ChevronDown className="h-4 w-4 text-ink-400" aria-hidden />}
                </button>

                {open && draft ? (
                  <div className="space-y-4 border-t border-ink-100 bg-ink-50/50 px-4 py-4">
                    <Field label="عنوان الخطة">
                      <input className={INPUT_CLASS} value={draft.title} maxLength={120} disabled={locked} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
                    </Field>
                    <Field label="الملخص">
                      <textarea className={INPUT_CLASS} rows={3} value={draft.summary} maxLength={500} disabled={locked} onChange={(event) => setDraft({ ...draft, summary: event.target.value })} />
                    </Field>

                    <div>
                      <p className="mb-1.5 text-sm font-bold text-ink-800">الأدلة</p>
                      <dl className="divide-y divide-ink-100 rounded-xl border border-ink-200 bg-white text-sm">
                        {plan.evidence.map((item) => (
                          <div key={item.label} className="flex justify-between gap-3 px-3 py-2">
                            <dt className="text-ink-600">{item.label}</dt>
                            <dd className="font-bold text-ink-900">{item.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <p className="text-sm font-bold text-ink-800">الإجراءات</p>
                        {!locked && draft.actions.length < 6 ? (
                          <Button small onClick={() => setDraft({ ...draft, actions: [...draft.actions, { id: null, kind: "practice", title: "", detail: "" }] })}>
                            <Plus className="h-3.5 w-3.5" aria-hidden /> إجراء
                          </Button>
                        ) : null}
                      </div>
                      <ul className="space-y-2">
                        {draft.actions.map((action, index) => (
                          <li key={action.id ?? `new-${index}`} className="grid gap-2 rounded-xl border border-ink-200 bg-white p-3 sm:grid-cols-[10rem_1fr_auto]">
                            <select
                              aria-label="نوع الإجراء"
                              className={INPUT_CLASS}
                              value={action.kind}
                              disabled={locked}
                              onChange={(event) => setDraft({ ...draft, actions: draft.actions.map((item, at) => (at === index ? { ...item, kind: event.target.value as TeacherPlanActionKind } : item)) })}
                            >
                              {TEACHER_PLAN_ACTION_KINDS.map((kind) => (
                                <option key={kind} value={kind}>
                                  {ACTION_KIND_LABELS[kind]}
                                </option>
                              ))}
                            </select>
                            <div className="space-y-1.5">
                              <input aria-label="عنوان الإجراء" className={INPUT_CLASS} value={action.title} maxLength={120} disabled={locked} placeholder="ماذا ستفعل؟" onChange={(event) => setDraft({ ...draft, actions: draft.actions.map((item, at) => (at === index ? { ...item, title: event.target.value } : item)) })} />
                              <textarea aria-label="تفاصيل الإجراء" className={INPUT_CLASS} rows={2} value={action.detail} maxLength={400} disabled={locked} placeholder="كيف؟ ومتى؟" onChange={(event) => setDraft({ ...draft, actions: draft.actions.map((item, at) => (at === index ? { ...item, detail: event.target.value } : item)) })} />
                            </div>
                            {!locked && draft.actions.length > 1 ? (
                              <button type="button" onClick={() => setDraft({ ...draft, actions: draft.actions.filter((_, at) => at !== index) })} className="self-start rounded-lg p-2 text-ink-400 hover:bg-rose-50 hover:text-rose-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400" aria-label="حذف الإجراء">
                                <Trash2 className="h-4 w-4" aria-hidden />
                              </button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <p className="mb-1.5 text-sm font-bold text-ink-800">
                        الطلبة المستهدفون <span className="font-normal text-ink-500">({draft.targets.length})</span>
                      </p>
                      <ul className="grid max-h-56 gap-1 overflow-y-auto rounded-xl border border-ink-200 bg-white p-2 sm:grid-cols-2">
                        {(members.length > 0 ? members.map((member) => ({ id: member.id, name: member.name })) : plan.targets).map((member) => {
                          const checked = draft.targets.includes(member.id);
                          return (
                            <li key={member.id}>
                              <label className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${locked ? "" : "cursor-pointer hover:bg-ink-50"}`}>
                                <input type="checkbox" className="h-4 w-4 rounded border-ink-300" checked={checked} disabled={locked} onChange={() => setDraft({ ...draft, targets: checked ? draft.targets.filter((id) => id !== member.id) : [...draft.targets, member.id] })} />
                                <span className={checked ? "font-semibold text-ink-900" : "text-ink-600"}>{memberName.get(member.id) ?? member.name}</span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    </div>

                    <Field label="ملاحظتك للطلبة (اختيارية، تصل مع الإشعار)">
                      <textarea className={INPUT_CLASS} rows={2} value={draft.teacherNote} maxLength={600} disabled={locked} onChange={(event) => setDraft({ ...draft, teacherNote: event.target.value })} />
                    </Field>

                    {plan.status === "applied" ? (
                      <p className="rounded-lg bg-ink-100 px-3 py-2 text-sm text-ink-700">طُبِّقت هذه الخطة وأُرسلت إلى {plan.appliedCount} من الطلبة.</p>
                    ) : writable ? (
                      <div className="flex flex-wrap items-center gap-2">
                        {plan.status !== "dismissed" ? (
                          <>
                            <Button onClick={() => void save(plan).then((ok) => ok && toast.success("حُفظت التعديلات"))} busy={busy === `save-${plan.id}`}>
                              حفظ التعديل
                            </Button>
                            {plan.status === "suggested" ? (
                              <Button onClick={() => void act(plan, "approve")} busy={busy === `approve-${plan.id}`}>
                                <CheckCheck className="h-4 w-4" aria-hidden /> اعتماد
                              </Button>
                            ) : null}
                            <Button tone="primary" onClick={() => void act(plan, "apply")} busy={busy === `apply-${plan.id}`} disabled={draft.targets.length === 0}>
                              <Send className="h-4 w-4" aria-hidden /> تطبيق على {draft.targets.length} طالب
                            </Button>
                            <Button tone="ghost" onClick={() => void act(plan, "dismiss")} busy={busy === `dismiss-${plan.id}`}>
                              <X className="h-4 w-4" aria-hidden /> إهمال
                            </Button>
                          </>
                        ) : (
                          <Button onClick={() => void act(plan, "reopen")} busy={busy === `reopen-${plan.id}`}>
                            <RotateCcw className="h-4 w-4" aria-hidden /> إعادة فتح الخطة
                          </Button>
                        )}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
