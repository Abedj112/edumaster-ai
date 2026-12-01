"use client";

import IconTile from "@/components/IconTile";
import { BarChart3, CalendarCheck, ClipboardCheck, ClipboardList, NotebookPen, FolderPlus, Library, Lock, Mail, MessageCircleQuestion, TriangleAlert, Users, UserPlus, Video, Zap, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";

import { EmptyState } from "@/components/cards";
import { readResult, useSession } from "@/components/session/SessionProvider";
import GroupHeader, { useGroupById } from "@/components/hub/GroupHeader";
import TeacherHub from "@/components/hub/TeacherHub";
import type { Bootstrap } from "@/components/teacher/types";
import { Spinner } from "@/components/ui";
import { LEGACY_TAB_ALIASES, SOURCES_LABEL, TEACHER_TABS, type TeacherTab } from "@/lib/navigation";
import { isTeacherRole } from "@/lib/roles";

/* اللوحات الثقيلة تُحمَّل عند الحاجة فقط (كل قسم في حزمة مستقلة) فتخفّ الحزمة الأولى وتتحسن سرعة أول عرض. */
const PanelLoading = () => (
  <div className="card flex items-center justify-center gap-2 p-10 text-ink-500" role="status">
    <Spinner className="h-5 w-5" /> جارٍ التحميل…
  </div>
);
const lazyPanel = <P extends object>(loader: () => Promise<{ default: React.ComponentType<P> }>) => dynamic(loader, { loading: PanelLoading });
const ConfidentialInbox = lazyPanel(() => import("@/components/teacher/ConfidentialInbox"));
const AssignmentsPanel = lazyPanel(() => import("@/components/teacher/AssignmentsPanel"));
const AnonQuestionsPanel = lazyPanel(() => import("@/components/teacher/AnonQuestionsPanel"));
const AttendancePanel = lazyPanel(() => import("@/components/teacher/AttendancePanel"));
const GroupsPanel = lazyPanel(() => import("@/components/teacher/GroupsPanel"));
const SourcesPanel = lazyPanel(() => import("@/components/teacher/SourcesPanel"));
const LiveQuizPanel = lazyPanel(() => import("@/components/teacher/LiveQuizPanel"));
const OnlineLecturePanel = lazyPanel(() => import("@/components/teacher/OnlineLecturePanel"));
const MessagesPanel = lazyPanel(() => import("@/components/teacher/MessagesPanel"));
const PlansPanel = lazyPanel(() => import("@/components/teacher/PlansPanel"));
const PollsPanel = lazyPanel(() => import("@/components/teacher/PollsPanel"));
const QuestionsPanel = lazyPanel(() => import("@/components/teacher/QuestionsPanel"));
const StudentsPanel = lazyPanel(() => import("@/components/teacher/StudentsPanel"));

/** عنوان كل قسم ووصفه القصير (التنقل بين الأقسام يتم من الشريط الجانبي عبر ?tab=). */
const TAB_META: Record<TeacherTab, { title: string; hint: string; icon: LucideIcon }> = {
  online: { title: "المحاضرة الإلكترونية", hint: "احفظ رابط Google Meet لمجموعتك وابدأ المحاضرة بزر واحد؛ يصل طلبتك إشعار فوري ويدخلون مباشرة.", icon: Video },
  groups: { title: "مجموعاتي", hint: "أنشئ مجموعتك وشارك كودها، ثم أدر طلابها بسهولة.", icon: UserPlus },
  library: { title: SOURCES_LABEL, hint: "ارفع محاضراتك، اقفل نطاق الصفحات المعتمد لكل منها بنقرة، واعرضها لطلبتك داخل المنصة.", icon: Library },
  polls: { title: "الاستطلاع المباشر", hint: "أرسل سؤالاً بعدة خيارات لطلبتك وشاهد النتائج والنسب لحظةً بلحظة.", icon: BarChart3 },
  questions: { title: "بنك الأسئلة والاعتماد", hint: "راجع الأسئلة المقترحة واعتمدها قبل ظهورها للطلبة.", icon: ClipboardCheck },
  ask: { title: "أسئلة الطلبة في المحاضرة", hint: "أسئلة يرسلها طلبتك دون أسماء؛ تصلك فوراً أثناء المحاضرة.", icon: MessageCircleQuestion },
  quiz: { title: "الكويز المباشر", hint: "أطلق أسئلة سريعة أثناء المحاضرة وشاهد الإجابات تصلك فوراً.", icon: Zap },
  attendance: { title: "الحضور والغياب", hint: "سجّل حضور المحاضرة بنقرة لكل طالب واحفظ الكشف.", icon: CalendarCheck },
  messages: { title: "سجل الرسائل", hint: "راسل طلبتك، وراجع سجل مراسلاتك مع ردودهم. الإشعارات كلها في الجرس أسفل الشاشة.", icon: Mail },
  plans: { title: "خطط علاجية مقترحة", hint: "اقتراحات مبنية على أداء مجموعتك وغيابها: راجعها وعدّلها واعتمدها ثم طبّقها على طلبتك.", icon: ClipboardList },
  assignments: { title: "الواجبات", hint: "انشر واجباً لمجموعتك، تابع من سلّم، حمّل تسليمات الطلبة وقيّمها بدرجة وملاحظة.", icon: NotebookPen },
  confidential: { title: "الرسائل السرية", hint: "رسائل الطلبة الخاصة الموجَّهة إلى رئيس القسم وحده، واسم كل طالب ورقمه ظاهران لك.", icon: Lock },
  students: { title: "تقدم الطلبة", hint: "من يحتاج مساعدتك الآن؟ مستوى الإتقان وخطر التعثر لكل طالب.", icon: Users },
};

/** الأقسام التي تعمل على مساق محدد (يظهر لها اختيار المساق). */
const COURSE_TABS: readonly TeacherTab[] = ["library", "questions", "students"];

function resolveTab(requested: string | null | undefined, role: string | undefined): TeacherTab {
  const fallback: TeacherTab = "library";
  const name = requested ? (LEGACY_TAB_ALIASES[requested] ?? requested) : null;
  if (!name || !(TEACHER_TABS as readonly string[]).includes(name)) return fallback;
  const tab = name as TeacherTab;
  if (tab === "confidential" && role !== "dept_head") return fallback;
  if (!isTeacherRole(role) && (tab === "online" || tab === "quiz" || tab === "attendance" || tab === "ask" || tab === "messages" || tab === "polls" || tab === "plans" || tab === "assignments")) return fallback;
  return tab;
}

/**
 * نقطة الدخول: مركز المجموعات (بلا شريط جانبي) ما لم يُطلب قسم أو مجموعة؛ وإلا مساحة العمل.
 * ضمان الجودة بلا مركز مجموعات (يقرأ كل شيء).
 */
export default function TeacherApp({ initialTab = null, groupId = null }: { initialTab?: string | null; groupId?: string | null } = {}) {
  const { user } = useSession();
  if (isTeacherRole(user?.role) && !initialTab && !groupId) return <TeacherHub />;
  return <TeacherWorkspace initialTab={initialTab} groupId={groupId} />;
}

function TeacherWorkspace({ initialTab = null, groupId = null }: { initialTab?: string | null; groupId?: string | null }) {
  const { apiFetch, writeBlocker, info, user } = useSession();
  const { group } = useGroupById(groupId);
  const [data, setData] = useState<Bootstrap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [courseId, setCourseId] = useState<string>("");
  const tab = resolveTab(initialTab, user?.role);
  const meta = TAB_META[tab];
  const MetaIcon = meta.icon;

  const reload = useCallback(async (): Promise<void> => {
    try {
      const response = await apiFetch("/api/teacher/bootstrap");
      const result = await readResult<Bootstrap>(response);
      if (!result.data || !result.ok) throw new Error(result.error ?? "تعذّر تحميل البيانات");
      setData(result.data);
      setError(null);
      setCourseId((current) => (current && result.data?.courses.some((course) => course.id === current) ? current : (result.data?.courses[0]?.id ?? "")));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحميل البيانات");
    }
  }, [apiFetch]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /* داخل مجموعة: مساقها هو المساق الفعّال دائماً ولا يُعرض منتقي المساق. */
  const effectiveCourseId = group?.courseId ?? courseId;
  const course = useMemo(() => data?.courses.find((item) => item.id === effectiveCourseId) ?? null, [data, effectiveCourseId]);

  if (error && !data) {
    return (
      <div className="card flex items-center gap-2 p-6 text-red-700" role="alert">
        <TriangleAlert className="h-5 w-5" aria-hidden />
        {error}
      </div>
    );
  }
  if (!data) {
    return (
      <div className="card flex items-center justify-center gap-2 p-10 text-ink-500" role="status">
        <Spinner className="h-5 w-5" /> جارٍ تحميل لوحة المدرس…
      </div>
    );
  }

  return (
    <div>
      {groupId ? <GroupHeader groupId={groupId} hubHref="/teacher" /> : null}
      {writeBlocker ? (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-900 bg-amber-700 p-3 text-sm text-white" role="alert">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{writeBlocker} ما زال بإمكانك تصفّح البيانات.</span>
        </div>
      ) : null}
      {info?.storage.warning ? (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-900 bg-amber-700 p-3 text-sm text-white" role="alert" data-testid="storage-warning">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{info.storage.warning}</span>
        </div>
      ) : info?.storage.mode === "memory" ? (
        <div className="mb-4 rounded-xl border border-ink-200 bg-white p-3 text-xs text-ink-600">
          التخزين يعمل في الذاكرة ({info.storage.fallbackReason ?? "نظام ملفات للقراءة فقط"}): التعديلات تُفقد عند إعادة تشغيل الخادم.
        </div>
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-start gap-3">
          <IconTile icon={MetaIcon} tone="teal" size="lg" />
          <div>
            <h1 className="text-2xl font-extrabold text-ink-900">{meta.title}</h1>
            <p className="text-sm text-ink-500">{meta.hint}</p>
          </div>
        </div>
        {COURSE_TABS.includes(tab) && course && !group ? (
          <label className="text-sm">
            <span className="mb-1 block font-semibold text-ink-700">المساق</span>
            <select
              value={courseId}
              onChange={(event) => setCourseId(event.target.value)}
              className="min-w-56 rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-200"
            >
              {data.courses.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.code} — {item.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      <div className="mt-5" role="region" aria-label={meta.title}>
        {tab === "groups" ? <GroupsPanel readOnly={!isTeacherRole(user?.role)} onChanged={reload} /> : null}
        {tab === "online" && isTeacherRole(user?.role) ? <OnlineLecturePanel /> : null}
        {tab === "polls" ? <PollsPanel /> : null}
        {tab === "assignments" && isTeacherRole(user?.role) ? <AssignmentsPanel /> : null}
        {tab === "plans" && isTeacherRole(user?.role) ? <PlansPanel /> : null}
        {tab === "ask" ? <AnonQuestionsPanel /> : null}
        {tab === "messages" ? <MessagesPanel /> : null}
        {tab === "confidential" && user?.role === "dept_head" ? <ConfidentialInbox /> : null}
        {tab === "quiz" ? <LiveQuizPanel /> : null}
        {tab === "attendance" ? <AttendancePanel /> : null}
        {COURSE_TABS.includes(tab) && !course ? (
          <EmptyState
            icon={FolderPlus}
            title="لا توجد مساقات في حسابك بعد"
            text="أنشئ مجموعتك الأولى وسيظهر مساقها هنا مباشرة لترفع محاضراتك وتتابع طلبتك."
            actionLabel="إنشاء مجموعة"
            actionHref="/teacher?tab=groups"
          />
        ) : null}
        {course && tab === "library" ? <SourcesPanel data={data} course={course} groupId={groupId} onChanged={reload} /> : null}
        {course && tab === "questions" ? <QuestionsPanel data={data} course={course} onChanged={reload} /> : null}
        {course && tab === "students" ? <StudentsPanel course={course} /> : null}
      </div>
    </div>
  );
}
