"use client";

import { ArrowRight, BarChart3, BookOpen, GraduationCap, Layers, Lightbulb, Route, ShieldCheck, Zap } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CardGrid, EmptyState, SectionTitle, ToneCard, toneAt, type Tone } from "@/components/cards";
import { readResult, useSession } from "@/components/session/SessionProvider";
import GroupHeader, { useGroupById } from "@/components/hub/GroupHeader";
import StudentHub from "@/components/hub/StudentHub";
import GroupsBar, { type JoinNotice } from "@/components/student/GroupsBar";
import { MasteryBar, StatusChip } from "@/components/student/parts";
import { useStudentPolls } from "@/components/student/PollsStudent";
import { useStudentQuizzes } from "@/components/student/useStudentQuizzes";
import OnlineLectureStudent from "@/components/student/OnlineLectureStudent";
import { Button, Spinner } from "@/components/ui";
import { GAP_TYPE_INFO, REMEDIAL_STATUS_LABELS } from "@/lib/labels";
import ConfidentialAsk from "@/components/student/ConfidentialAsk";
import { GROUP_PARAM, STUDENT_TABS, type StudentTab } from "@/lib/navigation";
import type { ConceptCard, CourseCard, LectureCard, StudentOverview } from "@/types/student";
import { useVisiblePolling } from "@/components/useVisiblePolling";
import { warmServer } from "@/lib/warm";

const OVERVIEW_POLL_MS = 20_000;

/* الأقسام الثقيلة تُحمَّل عند فتحها فقط (حزمة مستقلة لكل قسم) لتسريع أول عرض. */
const PanelLoading = () => (
  <p className="card flex items-center justify-center gap-2 p-10 text-ink-500" role="status">
    <Spinner /> جارٍ التحميل…
  </p>
);
const AnonAskBox = dynamic(() => import("@/components/student/AnonAskBox"), { loading: PanelLoading });
const LiveQuizStudent = dynamic(() => import("@/components/student/LiveQuizStudent"), { loading: PanelLoading });
const NourSessionPanel = dynamic(() => import("@/components/student/NourSessionPanel"), { loading: PanelLoading });
const PollsStudent = dynamic(() => import("@/components/student/PollsStudent"), { loading: PanelLoading });
const AssignmentsStudent = dynamic(() => import("@/components/student/AssignmentsStudent"), { loading: PanelLoading });
const RemedialPanel = dynamic(() => import("@/components/student/RemedialPanel"), { loading: PanelLoading });
const StudentMessages = dynamic(() => import("@/components/student/StudentMessages"), { loading: PanelLoading });
const LibraryPanel = dynamic(() => import("@/components/viewer/LibraryPanel"), { loading: PanelLoading });

type View = { kind: "idle" } | { kind: "session"; conceptId: string } | { kind: "plan"; planId: string };

interface Located {
  course: CourseCard;
  lecture: LectureCard;
  concept: ConceptCard;
}

function locate(overview: StudentOverview | null, conceptId: string): Located | null {
  if (!overview) return null;
  for (const course of overview.courses) {
    for (const lecture of course.lectures) {
      const concept = lecture.concepts.find((item) => item.id === conceptId);
      if (concept) return { course, lecture, concept };
    }
  }
  return null;
}

const NO_NOTICE: JoinNotice = { joined: null, group: null, joinError: null };

const MASTERY_TONE: Record<string, Tone> = { mastered: "emerald", partial: "amber", gap: "rose", unassessed: "sky" };
const GAP_TONE: Record<string, Tone> = { concept: "rose", linking: "amber", application: "violet", analysis: "teal" };

function resolveTab(value: string | null | undefined): StudentTab {
  return value && (STUDENT_TABS as readonly string[]).includes(value) ? (value as StudentTab) : "home";
}

type StudentAppProps = { initialConceptId?: string | null; initialPlanId?: string | null; initialCode?: string | null; initialTab?: string | null; notice?: JoinNotice; groupId?: string | null };

/**
 * نقطة الدخول: مركز المجموعات (بلا شريط جانبي) ما لم يُطلب قسم أو مجموعة أو رابط عميق (مفهوم/خطة)؛ وإلا مساحة الدراسة.
 */
export default function StudentApp(props: StudentAppProps = {}) {
  const { user } = useSession();
  const { initialConceptId = null, initialPlanId = null, initialTab = null, groupId = null } = props;
  if (user?.studentId && !initialTab && !groupId && !initialConceptId && !initialPlanId) {
    return <StudentHub initialCode={props.initialCode ?? null} notice={props.notice ?? NO_NOTICE} />;
  }
  return <StudentWorkspace {...props} />;
}

function StudentWorkspace({
  initialConceptId = null,
  initialPlanId = null,
  initialCode = null,
  initialTab = null,
  notice = NO_NOTICE,
  groupId = null,
}: StudentAppProps) {
  const { apiFetch, user } = useSession();
  const { group } = useGroupById(groupId);
  const router = useRouter();
  const tab = resolveTab(initialTab);
  const quizzes = useStudentQuizzes(tab === "quiz");
  const polls = useStudentPolls(tab === "polls");
  /** عند فتح هدف من تنبيه/رابط نغيّر القسم أيضاً دون أن يُصفَّر العرض المختار. */
  const keepViewOnTabChange = useRef(false);
  /** هوية الطالب من الجلسة الموقَّعة؛ لا اختيار يدوي ولا وصول لطالب آخر (يفرضه الخادم أيضاً). */
  const studentId = user?.studentId ?? "";
  /** هل يقرأ الطالب محاضرة الآن؟ (وضع القارئ الهادئ: بلا الشريطين الأخضرين). */
  const [reading, setReading] = useState(false);
  const [overview, setOverview] = useState<StudentOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [courseId, setCourseId] = useState("");
  const [lectureId, setLectureId] = useState("");
  const [view, setView] = useState<View>({ kind: "idle" });
  const requestSeq = useRef(0);
  /** رابط عميق (?concept= أو ?plan=) يُطبَّق مرة لكل قيمة جديدة بعد تحميل البيانات. */
  const appliedLinkKey = useRef<string | null>(null);

  const loadOverview = useCallback(
    async (silent: boolean): Promise<void> => {
      if (!studentId) {
        setLoading(false);
        return;
      }
      const seq = ++requestSeq.current;
      if (!silent) setLoading(true);
      try {
        const response = await apiFetch(`/api/student/overview?studentId=${encodeURIComponent(studentId)}`);
        const result = await readResult<StudentOverview>(response);
        if (seq !== requestSeq.current) return;
        if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل بياناتك");
        setOverview(result.data);
        setError(null);
        setCourseId((current) => (result.data?.courses.some((course) => course.id === current) ? current : (result.data?.courses[0]?.id ?? "")));
      } catch (reason) {
        if (seq === requestSeq.current) setError(reason instanceof Error ? reason.message : "تعذّر تحميل بياناتك");
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [apiFetch, studentId],
  );

  /* تغيير القسم من الشريط الجانبي يعيد العرض إلى القائمة، إلا إذا كان التغيير ناتجاً عن فتح هدف. */
  useEffect(() => {
    if (keepViewOnTabChange.current) {
      keepViewOnTabChange.current = false;
      return;
    }
    setView({ kind: "idle" });
  }, [tab]);

  useEffect(() => {
    setOverview(null);
    setView({ kind: "idle" });
    setLectureId("");
    void loadOverview(false);
  }, [loadOverview]);

  /* تسخين صامت لدالة Vercel وNeon بمجرد فتح «دراستي»، قبل أن يختار الطالب مفهوماً أو يضغط «إرسال». */
  useEffect(() => {
    if (tab === "home" || tab === "library") warmServer();
  }, [tab]);

  /* استطلاع دوري هادئ ليظهر البث المباشر وتحديثات الإتقان */
  useVisiblePolling(() => void loadOverview(true), OVERVIEW_POLL_MS, Boolean(studentId));

  const goTo = useCallback(
    (next: StudentTab) => {
      if (next !== tab) {
        keepViewOnTabChange.current = true;
        router.replace(`/student?tab=${next}${groupId ? `&${GROUP_PARAM}=${encodeURIComponent(groupId)}` : ""}`, { scroll: false });
      }
    },
    [router, tab, groupId],
  );

  /** يفتح مفهوماً أو خطة علاجية (من التنبيه أو الرابط). */
  const openTarget = useCallback(
    (target: { conceptId?: string | null; planId?: string | null }): boolean => {
      if (!overview) return false;
      const plan = target.planId ? overview.plans.find((item) => item.id === target.planId) : undefined;
      if (plan) {
        const where = locate(overview, plan.conceptId);
        if (where) {
          setCourseId(where.course.id);
          setLectureId(where.lecture.id);
        }
        setView({ kind: "plan", planId: plan.id });
        goTo("plans");
        return true;
      }
      const where = target.conceptId ? locate(overview, target.conceptId) : null;
      if (where) {
        setCourseId(where.course.id);
        setLectureId(where.lecture.id);
        setView({ kind: "session", conceptId: where.concept.id });
        goTo("home");
        return true;
      }
      return false;
    },
    [overview, goTo],
  );

  const linkKey = `${initialConceptId ?? ""}|${initialPlanId ?? ""}`;
  useEffect(() => {
    if (!overview || appliedLinkKey.current === linkKey) return;
    appliedLinkKey.current = linkKey;
    if (!initialConceptId && !initialPlanId) return;
    openTarget({ conceptId: initialConceptId, planId: initialPlanId });
  }, [overview, linkKey, initialConceptId, initialPlanId, openTarget]);

  /* داخل مجموعة: مساقها هو المساق الفعّال دائماً. */
  const effectiveCourseId = group?.courseId ?? courseId;
  const course = useMemo(() => overview?.courses.find((item) => item.id === effectiveCourseId) ?? (group ? null : overview?.courses[0]) ?? null, [overview, effectiveCourseId, group]);
  const lecture = useMemo(() => course?.lectures.find((item) => item.id === lectureId) ?? course?.lectures[0] ?? null, [course, lectureId]);

  const located = view.kind === "session" ? locate(overview, view.conceptId) : null;

  if (!studentId) {
    return <div className="card p-6 text-ink-600">هذه الصفحة خاصة بحسابات الطلبة. سجّل الدخول بحساب طالب لمتابعة جلسات مرشد.</div>;
  }
  if (error && !overview) {
    return (
      <div className="card p-6 text-red-700" role="alert">
        {error}
      </div>
    );
  }

  const liveQuiz = quizzes.state?.live.find((quiz) => quiz.answeredCount < quiz.questions.length) ?? quizzes.state?.live[0] ?? null;
  const backToList = (
    <Button className="mb-4" onClick={() => setView({ kind: "idle" })}>
      <ArrowRight className="h-4 w-4" aria-hidden />
      {tab === "plans" ? "كل خططي العلاجية" : "اختيار مفهوم آخر"}
    </Button>
  );

  const openPoll = polls.state?.open.find((poll) => poll.myOptionId === null) ?? null;

  return (
    <div className={reading ? "mx-auto w-full space-y-3" : "mx-auto max-w-5xl space-y-5"} data-reading={reading ? "1" : "0"}>
      {/* الشريطان الأخضران مثبّتان تحت الشريط العلوي الثابت؛ يختفيان في وضع القراءة ليبقى المحتوى وحده. التنقل من القائمة الجانبية فقط. */}
      {reading ? null : (
      <div className="sticky top-14 z-30 -mx-2 space-y-2 bg-[#fbf6ec] px-2 pb-2 pt-2 sm:-mx-3 sm:px-3" data-testid="pinned-bars">
        {groupId ? <GroupHeader groupId={groupId} hubHref="/student" pinned /> : null}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-3xl border-2 border-brand-900/50 bg-gradient-to-l from-brand-500 via-brand-700 to-brand-900 px-4 py-3 text-white shadow-lift" data-testid="student-identity">
          <div className="flex min-w-0 items-center gap-3">
            <div className="min-w-0">
              <h1 className="truncate text-lg font-extrabold text-white sm:text-xl">أهلاً {user?.displayName}</h1>
              <p className="ltr truncate text-xs text-white/80">{user?.studentNumber || user?.email}</p>
            </div>
          </div>
          {overview ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="student-stats">
              <span className="chip bg-emerald-700 text-white">متقَن {overview.stats.mastered}</span>
              <span className="chip bg-amber-700 text-white">جزئي {overview.stats.partial}</span>
              <span className="chip bg-rose-700 text-white">فجوة {overview.stats.gap}</span>
              <span className="chip bg-white text-ink-700">لم يُقَس {overview.stats.unassessed}</span>
              <span className="chip bg-white text-brand-900">
                المتوسط <span className="ltr">{overview.stats.average}%</span>
              </span>
            </div>
          ) : null}
        </div>
      </div>
      )}

      {tab === "home" && !groupId ? <GroupsBar initialCode={initialCode} notice={notice} onJoined={() => void loadOverview(false)} /> : null}

      {liveQuiz && tab !== "quiz" ? (
        <button
          type="button"
          onClick={() => router.push("/student?tab=quiz")}
          className="flex w-full items-center gap-3 rounded-2xl border-2 border-emerald-900/50 bg-gradient-to-br from-emerald-600 via-emerald-700 to-emerald-900 p-4 text-start text-white shadow-lift transition duration-200 hover:-translate-y-0.5 hover:brightness-110 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
          data-testid="quiz-banner"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/20 text-white ring-1 ring-inset ring-white/40">
            <Zap className="h-6 w-6" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-emerald-100">كويز مباشر الآن</span>
            <span className="block truncate text-base font-extrabold text-white">{liveQuiz.title}</span>
          </span>
          <span className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-sm font-bold text-emerald-800 shadow-sm">ابدأ الإجابة</span>
        </button>
      ) : null}

      {openPoll && tab !== "polls" ? (
        <button
          type="button"
          onClick={() => router.push(`/student?tab=polls${groupId ? `&${GROUP_PARAM}=${encodeURIComponent(groupId)}` : ""}`)}
          className="flex w-full items-center gap-3 rounded-2xl border-2 border-brand-900/50 bg-gradient-to-br from-brand-500 via-brand-700 to-brand-900 p-4 text-start text-white shadow-lift transition duration-200 hover:-translate-y-0.5 hover:brightness-110 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-300"
          data-testid="poll-banner"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/20 text-white ring-1 ring-inset ring-white/40">
            <BarChart3 className="h-6 w-6" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-brand-100">استطلاع مباشر الآن</span>
            <span className="block truncate text-base font-extrabold text-white">{openPoll.question}</span>
          </span>
          <span className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-sm font-bold text-brand-800 shadow-sm">صوّت</span>
        </button>
      ) : null}

      {error ? (
        <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
          {error}
        </p>
      ) : null}

      {loading && !overview ? (
        <p className="card flex items-center justify-center gap-2 p-10 text-ink-500" role="status">
          <Spinner /> جارٍ تحميل مساقاتك…
        </p>
      ) : null}

      {tab === "online" ? <OnlineLectureStudent /> : null}

      {tab === "quiz" ? <LiveQuizStudent quizzes={quizzes} /> : null}

      {tab === "polls" ? <PollsStudent polls={polls} /> : null}

      {tab === "assignments" ? <AssignmentsStudent groupId={groupId} /> : null}

      {overview && tab === "library" ? (
        course ? (
          <LibraryPanel course={course} groupId={groupId} role="student" onReadingChange={setReading} />
        ) : (
          <EmptyState icon={GraduationCap} tone="violet" title="لا توجد مجموعة بعد" text="انضم إلى مجموعة من مركز المجموعات لتظهر محاضراتها هنا." actionLabel="كل المجموعات" actionHref="/student" />
        )
      ) : null}

      {tab === "ask" ? <AnonAskBox /> : null}

      {tab === "confidential" ? <ConfidentialAsk /> : null}

      {tab === "messages" ? <StudentMessages /> : null}

      {overview && tab === "plans" ? (
        view.kind === "plan" ? (
          <div>
            {backToList}
            <RemedialPanel
              key={`${studentId}:${view.planId}`}
              studentId={studentId}
              planId={view.planId}
              onChanged={() => void loadOverview(true)}
              onBack={() => setView({ kind: "idle" })}
              onOpenPlan={(planId) => setView({ kind: "plan", planId })}
            />
          </div>
        ) : (
          <section aria-label="خططي العلاجية">
            <SectionTitle icon={Route} title="خططي العلاجية" hint="اختر خطة لتبدأ علاج الفجوة خطوة بخطوة." />
            {overview.plans.length === 0 ? (
              <EmptyState icon={Route} tone="teal" title="لا توجد خطط علاجية الآن" text="تظهر هنا عندما يكتشف مرشد فجوة في فهمك. ابدأ بتعليمه مفهوماً من محاضرتك." actionLabel="اختيار مفهوم لأعلّمه" actionHref="/student?tab=home" />
            ) : (
              <CardGrid cols="wide" className="" >
                {overview.plans.map((plan) => (
                  <li key={plan.id}>
                    <ToneCard
                      size="large"
                      tone={GAP_TONE[plan.gapType] ?? "amber"}
                      icon={Route}
                      title={plan.conceptTitle}
                      subtitle={GAP_TYPE_INFO[plan.gapType].label}
                      meta={
                        <>
                          <span className="chip bg-white text-ink-800">{REMEDIAL_STATUS_LABELS[plan.status]}</span>
                          <span className="chip ltr bg-white text-ink-800">
                            {plan.done}/{plan.total}
                          </span>
                        </>
                      }
                      footer={<MasteryBar value={plan.total > 0 ? Math.round((plan.done / plan.total) * 100) : 0} height="h-1.5" />}
                      onClick={() => setView({ kind: "plan", planId: plan.id })}
                      testId={`plan-${plan.id}`}
                    />
                  </li>
                ))}
              </CardGrid>
            )}
          </section>
        )
      ) : null}

      {overview && tab === "home" ? (
        view.kind === "session" && located ? (
          <NourSessionPanel
            key={`${studentId}:${located.concept.id}`}
            studentId={studentId}
            concept={located.concept}
            lecture={located.lecture}
            onChanged={() => void loadOverview(true)}
            onBack={() => setView({ kind: "idle" })}
            onOpenPlan={(planId) => {
              void loadOverview(true);
              setView({ kind: "plan", planId });
              goTo("plans");
            }}
          />
        ) : view.kind === "session" ? (
          <div className="card p-6 text-ink-600">
            هذا المفهوم لم يعد متاحاً ضمن النطاق المعتمد.
            <Button className="ms-3" onClick={() => setView({ kind: "idle" })}>
              رجوع
            </Button>
          </div>
        ) : overview.courses.length === 0 ? (
          overview.stats.concepts === 0 ? (
            <EmptyState icon={GraduationCap} tone="violet" title="لم تنضم إلى مجموعة بعد" text="اكتب كود الانضمام الذي أعطاك إياه الدكتور في الأعلى، وستظهر هنا محاضراتك ومفاهيمك فوراً." />
          ) : null
        ) : (
          <div className="space-y-6">
            {course ? (
              <section aria-label="المساق والمحاضرة">
                <SectionTitle icon={BookOpen} title="١. اختر المحاضرة" hint={`${course.code} — ${course.name}`} />
                {overview.courses.length > 1 && !group ? (
                  <div className="mb-3 flex flex-wrap gap-2" role="radiogroup" aria-label="المساق">
                    {overview.courses.map((item, index) => (
                      <button
                        key={item.id}
                        type="button"
                        role="radio"
                        aria-checked={item.id === course.id}
                        onClick={() => {
                          setCourseId(item.id);
                          setLectureId("");
                        }}
                        className={`rounded-xl border px-3 py-2 text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
                          item.id === course.id ? "border-brand-500 bg-brand-600 text-white" : `border-ink-200 bg-white text-ink-700 hover:bg-ink-50 ${index >= 0 ? "" : ""}`
                        }`}
                      >
                        {item.code} — {item.name}
                      </button>
                    ))}
                  </div>
                ) : null}
                {course.lectures.length === 0 ? (
                  <EmptyState icon={Layers} tone="amber" title="لا توجد محاضرات معتمدة بعد" text="سيظهر هنا ما يعتمده المدرس من محاضرات. عُد لاحقاً." />
                ) : (
                  <CardGrid cols="narrow" className="">
                    {course.lectures.map((item, index) => (
                      <li key={item.id}>
                        <ToneCard
                          tone={toneAt(index + 1)}
                          icon={Layers}
                          title={item.title}
                          meta={
                            <span className="chip bg-white text-emerald-800">
                              <ShieldCheck className="h-3 w-3" aria-hidden />
                              معتمد: ص. <span className="ltr">{item.approvedPageRange.from}–{item.approvedPageRange.to}</span>
                            </span>
                          }
                          selected={item.id === lecture?.id}
                          onClick={() => setLectureId(item.id)}
                          testId={`lecture-${item.id}`}
                        />
                      </li>
                    ))}
                  </CardGrid>
                )}
              </section>
            ) : null}

            {lecture ? (
              <section aria-label="المفاهيم القابلة للتعلّم">
                <SectionTitle icon={Lightbulb} title="٢. اختر المفهوم الذي ستعلّمه لمرشد" hint="اضغط على بطاقة المفهوم لتبدأ جلسة قصيرة." />
                {lecture.concepts.length === 0 ? (
                  <EmptyState icon={Lightbulb} tone="sky" title="لا توجد مفاهيم داخل النطاق المعتمد في هذه المحاضرة" text="حدّد المدرس نطاق صفحات هذه المحاضرة، ولم تُستخرج لها مفاهيم ضمنه بعد. جرّب محاضرة أخرى أو عُد لاحقاً." />
                ) : (
                  <div data-testid="concept-list">
                    {lecture.concepts.some((concept) => !concept.questionsReady) ? (
                      <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm leading-7 text-amber-900 ring-1 ring-amber-200" data-testid="pending-questions-note">
                        {lecture.concepts.every((concept) => !concept.questionsReady)
                          ? "المحاضرة منشورة لك، لكن أسئلتها ما زالت بانتظار اعتماد المدرس؛ ستُفتح مفاهيمها للتعلّم فور اعتماد الأسئلة."
                          : "بعض المفاهيم بانتظار اعتماد المدرس لأسئلتها؛ ستُفتح للتعلّم فور اعتمادها."}
                      </p>
                    ) : null}
                    <CardGrid>
                      {lecture.concepts.map((concept) => {
                        const status = concept.mastery?.status ?? "unassessed";
                        return (
                          <li key={concept.id}>
                            <ToneCard
                              size="large"
                              tone={concept.questionsReady ? (MASTERY_TONE[status] ?? "sky") : "sky"}
                              icon={Lightbulb}
                              title={concept.title}
                              subtitle={concept.chapter || undefined}
                              meta={
                                concept.questionsReady ? (
                                  <>
                                    {concept.mastery ? <StatusChip status={concept.mastery.status} score={concept.mastery.score} onDark /> : <span className="chip bg-white text-ink-700">لم يُقَس</span>}
                                    {concept.activeSessionId ? <span className="chip bg-white text-violet-800">جلسة جارية</span> : null}
                                    {concept.openPlanId ? <span className="chip bg-white text-amber-900">خطة علاجية</span> : null}
                                  </>
                                ) : (
                                  <span className="chip bg-white text-amber-900" data-testid={`pending-${concept.id}`}>
                                    قيد اعتماد الأسئلة
                                  </span>
                                )
                              }
                              footer={concept.questionsReady && concept.mastery ? <MasteryBar value={concept.mastery.score} height="h-1.5" /> : undefined}
                              disabled={!concept.questionsReady}
                              onClick={() => setView({ kind: "session", conceptId: concept.id })}
                              testId={`concept-${concept.id}`}
                            />
                          </li>
                        );
                      })}
                    </CardGrid>
                  </div>
                )}
              </section>
            ) : null}

            <HowItWorks />
          </div>
        )
      ) : null}
    </div>
  );
}

function HowItWorks() {
  return (
    <details className="rounded-2xl border border-ink-200 bg-white p-4" data-testid="student-welcome">
      <summary className="cursor-pointer text-sm font-bold text-ink-800">كيف أتعلّم هنا؟</summary>
      <ol className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
        <li className="rounded-xl bg-gradient-to-br from-sky-600 to-sky-900 p-3 text-white shadow-card">
          <p className="font-extrabold text-white">١. علّم مرشد</p>
          <p className="mt-1 text-white/90">اشرح المفهوم له بكلماتك؛ سيسألك أسئلة استقصائية من أسئلة المدرس المعتمدة.</p>
        </li>
        <li className="rounded-xl bg-gradient-to-br from-amber-600 to-orange-900 p-3 text-white shadow-card">
          <p className="font-extrabold text-white">٢. شخِّص الفجوة</p>
          <p className="mt-1 text-white/90">إن ظهر خلل، يحدد مرشد نوعه وسببه من إجابتك وصفحات المحاضرة.</p>
        </li>
        <li className="rounded-xl bg-gradient-to-br from-emerald-600 to-emerald-900 p-3 text-white shadow-card">
          <p className="font-extrabold text-white">٣. عالج وتحقّق</p>
          <p className="mt-1 text-white/90">مسار قصير مخصص، ثم أسئلة جديدة تُظهر أثره قبل/بعد.</p>
        </li>
      </ol>
    </details>
  );
}
