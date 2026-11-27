/**
 * تحليلات ضمان الجودة: تُحسب كلها من سجلات الطلبة (الإتقان، التشخيص، الخطط،
 * إعادة التحقق) فلا توجد أرقام مكتوبة يدوياً تتعارض مع البيانات الأصلية.
 * تُعاد الحسابات نفسها في المرحلة 5 عند تحديث لوحة الجودة.
 */

import {
  GAP_TYPES,
  type CLOAttainment,
  type College,
  type CollegeQAAnalytics,
  type Course,
  type CourseQASummary,
  type Department,
  type DepartmentQAAnalytics,
  type EduMasterDatabase,
  type GapDistribution,
  type GapType,
  type ID,
  type QARecommendation,
  type QualityAssuranceData,
  type StudentRiskProfile,
  type TrendPoint,
} from "@/types/edumaster";
import { GAP_TYPE_INFO } from "@/lib/labels";
import {
  AT_RISK_THRESHOLD,
  aggregateStruggleRisk,
  estimateStruggleRisk,
  type RiskFeatures,
} from "@/lib/risk";
import { average, roundTo } from "@/lib/random";

const DAY_MS = 86_400_000;
const MAX_AT_RISK_LISTED = 20;

export function emptyGapDistribution(): GapDistribution {
  return {
    concept_misunderstanding: 0,
    weak_linking: 0,
    weak_application: 0,
    analysis_difficulty: 0,
  };
}

function countGaps(
  diagnoses: readonly { primaryGap: GapType; resolved: boolean }[],
): GapDistribution {
  const distribution = emptyGapDistribution();
  for (const diagnosis of diagnoses) {
    if (!diagnosis.resolved) distribution[diagnosis.primaryGap] += 1;
  }
  return distribution;
}

function mergeDistributions(parts: readonly GapDistribution[]): GapDistribution {
  const total = emptyGapDistribution();
  for (const part of parts) {
    for (const gap of GAP_TYPES) total[gap] += part[gap];
  }
  return total;
}

/* ───────────────────── خطر الطالب ───────────────────── */

const DECLINE_FULL_POINTS = 30;
const WEAK_SCORE = 60;

/** هبوط متوسط آخر ثلاث محاولات عن الثلاث التي قبلها (يتطلب أربع محاولات على الأقل). */
export function comprehensionDecline(
  attempts: readonly { score: number; submittedAt: string }[],
): { value: number; recentMean: number | null; earlierMean: number | null } {
  if (attempts.length < 4) return { value: 0, recentMean: null, earlierMean: null };
  const ordered = [...attempts].sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  const recent = ordered.slice(-3).map((item) => item.score);
  const earlier = ordered.slice(Math.max(0, ordered.length - 6), ordered.length - 3).map((item) => item.score);
  const recentMean = average(recent);
  const earlierMean = average(earlier);
  const drop = Math.max(0, earlierMean - recentMean);
  return { value: Math.min(1, drop / DECLINE_FULL_POINTS), recentMean: roundTo(recentMean, 1), earlierMean: roundTo(earlierMean, 1) };
}

/** مفاهيم ضعيفة (دون 60) أحد متطلباتها المباشرة ضعيف أيضاً. */
function prerequisiteStruggleCount(
  db: EduMasterDatabase,
  records: readonly { conceptId: ID; lastScore: number }[],
): number {
  const scoreByConcept = new Map(records.map((record) => [record.conceptId, record.lastScore]));
  let count = 0;
  for (const record of records) {
    if (record.lastScore >= WEAK_SCORE) continue;
    const concept = db.concepts.find((item) => item.id === record.conceptId);
    const weakPrerequisite = (concept?.prerequisites ?? []).some((id) => (scoreByConcept.get(id) ?? 100) < WEAK_SCORE);
    if (weakPrerequisite) count += 1;
  }
  return count;
}

export function computeStudentRiskProfiles(
  db: EduMasterDatabase,
  now: Date,
): StudentRiskProfile[] {
  const profiles: StudentRiskProfile[] = [];
  const sectionOfStudent = new Map<ID, ID>();
  for (const section of db.sections) {
    for (const studentId of section.studentIds) sectionOfStudent.set(studentId, section.id);
  }
  const courseOfSection = new Map(db.sections.map((s) => [s.id, s.courseId]));

  for (const student of db.students) {
    const sectionId = sectionOfStudent.get(student.id);
    if (!sectionId) continue;
    const courseId = courseOfSection.get(sectionId);
    if (!courseId) continue;

    const records = db.mastery.filter((record) => record.studentId === student.id);
    if (records.length === 0) continue;

    const attempts = db.attempts.filter((attempt) => attempt.studentId === student.id);
    const plans = db.remedialPlans.filter((plan) => plan.studentId === student.id);
    const verifications = db.verifications.filter((v) => v.studentId === student.id);

    const scores = records.map((record) => record.lastScore);
    const openPlans = plans.filter(
      (plan) => plan.status === "assigned" || plan.status === "in_progress",
    );
    const applicationGapConcepts = new Set(
      db.diagnoses
        .filter(
          (diagnosis) =>
            diagnosis.studentId === student.id &&
            !diagnosis.resolved &&
            (diagnosis.primaryGap === "weak_application" || diagnosis.secondaryGaps.includes("weak_application")),
        )
        .map((diagnosis) => diagnosis.conceptId),
    ).size;
    const momentum = comprehensionDecline(attempts);
    const struggleConcepts = prerequisiteStruggleCount(db, records);
    const features: RiskFeatures = {
      applicationGapRepeat: Math.min(1, Math.max(0, (applicationGapConcepts - 1) / 3)),
      comprehensionDecline: momentum.value,
      prerequisiteStruggle: Math.min(1, struggleConcepts / 2),
      facts: {
        applicationGapConcepts,
        recentMean: momentum.recentMean,
        earlierMean: momentum.earlierMean,
        prerequisiteStruggleConcepts: struggleConcepts,
      },
      meanScore: average(scores),
      minScore: Math.min(...scores),
      gapRate: records.filter((record) => record.status === "gap").length / records.length,
      openPlanRate: plans.length === 0 ? 0 : openPlans.length / plans.length,
      failedVerificationRate:
        verifications.length === 0
          ? 0
          : verifications.filter((v) => !v.passed).length / verifications.length,
    };

    const lastActivity = attempts.reduce(
      (latest, attempt) => (attempt.submittedAt > latest ? attempt.submittedAt : latest),
      attempts[0]?.submittedAt ?? now.toISOString(),
    );

    profiles.push({
      studentId: student.id,
      sectionId,
      courseId,
      risk: estimateStruggleRisk(features, attempts.length, now),
      masteredConcepts: records.filter((record) => record.status === "mastered").length,
      gapConcepts: records.filter((record) => record.status === "gap").length,
      openRemedialPlans: openPlans.length,
      lastActivityAt: lastActivity,
    });
  }

  return profiles;
}

/* ───────────────────── ملخص المساق ───────────────────── */

export function computeCloAttainment(
  db: EduMasterDatabase,
  course: Course,
  studentIds: ReadonlySet<ID>,
): CLOAttainment[] {
  return course.clos.map((clo) => {
    const conceptIds = new Set(
      db.concepts
        .filter((concept) => concept.courseId === course.id && concept.cloIds.includes(clo.id))
        .map((concept) => concept.id),
    );

    const perStudent = new Map<ID, number[]>();
    for (const record of db.mastery) {
      if (!studentIds.has(record.studentId) || !conceptIds.has(record.conceptId)) continue;
      const list = perStudent.get(record.studentId) ?? [];
      list.push(record.lastScore);
      perStudent.set(record.studentId, list);
    }

    const studentScores = [...perStudent.values()].map((values) => average(values));
    const attainment = studentScores.length === 0 ? 0 : roundTo(average(studentScores), 1);

    return {
      cloId: clo.id,
      courseId: course.id,
      attainment,
      target: clo.targetAttainment,
      met: studentScores.length > 0 && attainment >= clo.targetAttainment,
      studentsAssessed: studentScores.length,
      studentsBelowTarget: studentScores.filter((score) => score < clo.targetAttainment).length,
    };
  });
}

function buildCourseSummary(
  db: EduMasterDatabase,
  course: Course,
  profiles: readonly StudentRiskProfile[],
  now: Date,
): CourseQASummary {
  const sections = db.sections.filter((section) => section.courseId === course.id);
  const sectionIds = sections.map((section) => section.id);
  const studentIds = new Set(sections.flatMap((section) => section.studentIds));

  const records = db.mastery.filter((record) => record.courseId === course.id);
  const assessed = new Set(records.map((record) => record.studentId));

  const conceptAverages = new Map<ID, number[]>();
  for (const record of records) {
    const list = conceptAverages.get(record.conceptId) ?? [];
    list.push(record.lastScore);
    conceptAverages.set(record.conceptId, list);
  }
  const weakestConceptIds = [...conceptAverages.entries()]
    .map(([conceptId, scores]) => ({ conceptId, mean: average(scores) }))
    .sort((a, b) => a.mean - b.mean)
    .slice(0, 3)
    .map((entry) => entry.conceptId);

  const sectionSet = new Set(sectionIds);
  const diagnoses = db.diagnoses.filter((d) => sectionSet.has(d.sectionId));
  const plans = db.remedialPlans.filter((p) => sectionSet.has(p.sectionId));
  const planIds = new Set(plans.map((plan) => plan.id));
  const verifications = db.verifications.filter((v) => planIds.has(v.planId));

  const finishedStatuses = new Set(["completed", "verified", "verification_failed"]);
  const courseProfiles = profiles.filter((profile) => profile.courseId === course.id);

  return {
    courseId: course.id,
    sectionIds,
    enrolled: studentIds.size,
    assessedStudents: assessed.size,
    averageMastery: roundTo(average(records.map((record) => record.lastScore)), 1),
    cloAttainment: computeCloAttainment(db, course, studentIds),
    gapDistribution: countGaps(diagnoses),
    weakestConceptIds,
    courseRisk: aggregateStruggleRisk(
      courseProfiles.map((profile) => profile.risk),
      now,
    ),
    remedialCompletionRate:
      plans.length === 0
        ? 0
        : roundTo((plans.filter((p) => finishedStatuses.has(p.status)).length / plans.length) * 100, 1),
    verificationSuccessRate:
      verifications.length === 0
        ? 0
        : roundTo((verifications.filter((v) => v.passed).length / verifications.length) * 100, 1),
  };
}

/* ───────────────────── الاتجاه الزمني ───────────────────── */

function buildTrend(db: EduMasterDatabase, courseIds: ReadonlySet<ID>, now: Date): TrendPoint[] {
  const sectionToCourse = new Map(db.sections.map((s) => [s.id, s.courseId]));
  const buckets: number[][] = [[], [], [], [], []];

  for (const attempt of db.attempts) {
    const courseId = sectionToCourse.get(attempt.sectionId);
    if (!courseId || !courseIds.has(courseId)) continue;
    const daysAgo = (now.getTime() - new Date(attempt.submittedAt).getTime()) / DAY_MS;
    const index = Math.min(4, Math.max(0, Math.floor(daysAgo / 7)));
    (buckets[index] as number[]).push(attempt.score);
  }

  const points: TrendPoint[] = [];
  let carry = 0;
  for (let week = 1; week <= 5; week++) {
    const bucket = buckets[5 - week] as number[];
    const value = bucket.length > 0 ? roundTo(average(bucket), 1) : carry;
    carry = value;
    points.push({ label: `الأسبوع ${week}`, value });
  }
  return points;
}

/* ───────────────────── التوصيات ───────────────────── */

const GAP_ACTIONS: Record<GapType, string> = {
  concept_misunderstanding:
    "أعد شرح المفاهيم الأساسية بأسلوب مبسّط مع مثال محلول قبل الانتقال إلى الفصل التالي.",
  weak_linking:
    "أضف نشاط «خريطة المفاهيم» يربط المفهوم الجديد بالمتطلبات السابقة وراجع المتطلبات في بداية المحاضرة.",
  weak_application:
    "خصّص جزءاً من الحصة لمسائل تطبيقية موجّهة، وأضف مهام تدريب قصيرة بعد كل مفهوم.",
  analysis_difficulty:
    "أضف أسئلة مقارنة وتعليل («لماذا؟» و«ماذا لو؟») ونمذج أسلوب التحليل خطوة بخطوة.",
};

function buildCourseRecommendations(
  course: Course,
  summary: CourseQASummary,
): QARecommendation[] {
  const recommendations: QARecommendation[] = [];

  for (const attainment of summary.cloAttainment) {
    if (attainment.studentsAssessed === 0 || attainment.met) continue;
    const clo = course.clos.find((item) => item.id === attainment.cloId);
    const severe = attainment.attainment < attainment.target - 15;
    recommendations.push({
      id: `rec-${attainment.cloId}`,
      severity: severe ? "critical" : "warning",
      scope: "course",
      targetId: course.id,
      title: `مخرج ${clo?.code ?? attainment.cloId} في ${course.code} دون الهدف`,
      rationale: `بلغ التحقق ${attainment.attainment}% مقابل هدف ${attainment.target}% (${attainment.studentsBelowTarget} من ${attainment.studentsAssessed} طالباً دون الهدف).`,
      suggestedAction:
        "نفّذ نشاطاً علاجياً جماعياً على المفاهيم المرتبطة بالمخرج وأعد القياس بعد أسبوعين.",
    });
  }

  const totalGaps = GAP_TYPES.reduce((sum, gap) => sum + summary.gapDistribution[gap], 0);
  if (totalGaps >= 5) {
    const dominant = [...GAP_TYPES].sort(
      (a, b) => summary.gapDistribution[b] - summary.gapDistribution[a],
    )[0] as GapType;
    const share = summary.gapDistribution[dominant] / totalGaps;
    if (share >= 0.4) {
      recommendations.push({
        id: `rec-gap-${course.id}`,
        severity: "warning",
        scope: "course",
        targetId: course.id,
        title: `غلبة «${GAP_TYPE_INFO[dominant].label}» في ${course.code}`,
        rationale: `يمثّل هذا النوع ${Math.round(share * 100)}% من الفجوات المفتوحة (${summary.gapDistribution[dominant]} من ${totalGaps}).`,
        suggestedAction: GAP_ACTIONS[dominant],
      });
    }
  }

  if (summary.courseRisk.riskLevel === "high" || summary.courseRisk.riskLevel === "critical") {
    recommendations.push({
      id: `rec-risk-${course.id}`,
      severity: "critical",
      scope: "course",
      targetId: course.id,
      title: `خطر تعثر مرتفع في ${course.code}`,
      rationale: `متوسط خطر التعثر ${Math.round(summary.courseRisk.riskScore * 100)}% (± ${summary.courseRisk.uncertainty}%).`,
      suggestedAction: "راجع قائمة الطلبة المعرّضين للتعثر وابدأ بالتواصل المباشر معهم.",
    });
  }

  if (summary.verificationSuccessRate > 0 && summary.verificationSuccessRate < 60) {
    recommendations.push({
      id: `rec-verify-${course.id}`,
      severity: "info",
      scope: "course",
      targetId: course.id,
      title: `نجاح إعادة التحقق منخفض في ${course.code}`,
      rationale: `نجح ${summary.verificationSuccessRate}% فقط من إعادات التحقق بعد إتمام الخطط العلاجية.`,
      suggestedAction: "راجع جودة الخطوات العلاجية وأضف أمثلة محلولة أكثر للمفاهيم المتعثّر فيها.",
    });
  }

  return recommendations;
}

/* ───────────────────── القسم والكلية ───────────────────── */

interface DepartmentComputation {
  analytics: DepartmentQAAnalytics;
  profiles: StudentRiskProfile[];
}

function computeDepartment(
  db: EduMasterDatabase,
  department: Department,
  now: Date,
): DepartmentComputation {
  const term = db.courses.find((c) => c.departmentId === department.id)?.term ?? "";
  const courses = db.courses.filter((course) => course.departmentId === department.id);
  const courseIds = new Set(courses.map((course) => course.id));

  const allProfiles = computeStudentRiskProfiles(db, now);
  const profiles = allProfiles.filter((profile) => courseIds.has(profile.courseId));

  const summaries = courses.map((course) => buildCourseSummary(db, course, profiles, now));
  const records = db.mastery.filter((record) => courseIds.has(record.courseId));

  const allClo = summaries.flatMap((summary) => summary.cloAttainment);
  const measured = allClo.filter((item) => item.studentsAssessed > 0);
  const cloAttainmentRate =
    measured.length === 0
      ? 0
      : roundTo((measured.filter((item) => item.met).length / measured.length) * 100, 1);

  const atRisk = profiles
    .filter((profile) => profile.risk.riskScore >= AT_RISK_THRESHOLD)
    .sort((a, b) => b.risk.riskScore - a.risk.riskScore)
    .slice(0, MAX_AT_RISK_LISTED);

  const recommendations = courses.flatMap((course) => {
    const summary = summaries.find((item) => item.courseId === course.id);
    return summary ? buildCourseRecommendations(course, summary) : [];
  });

  const atRiskShare =
    profiles.length === 0
      ? 0
      : profiles.filter((p) => p.risk.riskScore >= AT_RISK_THRESHOLD).length / profiles.length;
  if (atRiskShare >= 0.15) {
    recommendations.push({
      id: `rec-dept-risk-${department.id}`,
      severity: "warning",
      scope: "department",
      targetId: department.id,
      title: "نسبة الطلبة المعرّضين للتعثر مرتفعة على مستوى القسم",
      rationale: `${Math.round(atRiskShare * 100)}% من الطلبة المقيَّمين بلغ خطر تعثرهم ${Math.round(AT_RISK_THRESHOLD * 100)}% أو أكثر.`,
      suggestedAction: "فعّل جلسات دعم أسبوعية للمساقات الأعلى خطراً وتابع الخطط العلاجية المفتوحة.",
    });
  }

  const severityRank = { critical: 0, warning: 1, info: 2 } as const;
  recommendations.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);

  const analytics: DepartmentQAAnalytics = {
    id: `qa-${department.id}`,
    departmentId: department.id,
    term,
    generatedAt: now.toISOString(),
    courses: summaries,
    enrolledStudents: new Set(
      db.sections.filter((s) => courseIds.has(s.courseId)).flatMap((s) => s.studentIds),
    ).size,
    averageMastery: roundTo(average(records.map((record) => record.lastScore)), 1),
    cloAttainmentRate,
    gapDistribution: mergeDistributions(summaries.map((summary) => summary.gapDistribution)),
    atRiskStudents: atRisk,
    departmentRisk: aggregateStruggleRisk(
      profiles.map((profile) => profile.risk),
      now,
    ),
    trend: buildTrend(db, courseIds, now),
    recommendations,
  };

  return { analytics, profiles };
}

function computeCollege(
  db: EduMasterDatabase,
  college: College,
  now: Date,
): CollegeQAAnalytics {
  const departments = db.departments.filter((department) => department.collegeId === college.id);
  const computations = departments.map((department) => computeDepartment(db, department, now));
  const allProfiles = computations.flatMap((item) => item.profiles);
  const departmentIds = new Set(departments.map((department) => department.id));
  const courseIds = new Set(
    db.courses.filter((course) => departmentIds.has(course.departmentId)).map((c) => c.id),
  );

  const records = db.mastery.filter((record) => courseIds.has(record.courseId));
  const measuredRate = computations.map((item) => item.analytics.cloAttainmentRate);
  const term = computations[0]?.analytics.term ?? "";

  const recommendations: QARecommendation[] = computations
    .flatMap((item) => item.analytics.recommendations)
    .filter((recommendation) => recommendation.severity === "critical")
    .map((recommendation) => ({
      ...recommendation,
      id: `${recommendation.id}-college`,
      scope: "college" as const,
    }));

  return {
    id: `qa-${college.id}`,
    collegeId: college.id,
    term,
    generatedAt: now.toISOString(),
    departments: computations.map((item) => {
      const department = departments.find((d) => d.id === item.analytics.departmentId);
      return {
        departmentId: item.analytics.departmentId,
        name: department?.name ?? item.analytics.departmentId,
        enrolledStudents: item.analytics.enrolledStudents,
        averageMastery: item.analytics.averageMastery,
        cloAttainmentRate: item.analytics.cloAttainmentRate,
        atRiskCount: item.profiles.filter((p) => p.risk.riskScore >= AT_RISK_THRESHOLD).length,
        risk: item.analytics.departmentRisk,
      };
    }),
    enrolledStudents: computations.reduce((sum, item) => sum + item.analytics.enrolledStudents, 0),
    averageMastery: roundTo(average(records.map((record) => record.lastScore)), 1),
    cloAttainmentRate: roundTo(average(measuredRate), 1),
    gapDistribution: mergeDistributions(computations.map((item) => item.analytics.gapDistribution)),
    collegeRisk: aggregateStruggleRisk(
      allProfiles.map((profile) => profile.risk),
      now,
    ),
    trend: buildTrend(db, courseIds, now),
    recommendations,
  };
}

/** يحسب كل تحليلات الجودة (أقسام وكليات) من بيانات قاعدة البيانات. */
export function buildQualityAssurance(
  db: EduMasterDatabase,
  now: Date,
): QualityAssuranceData {
  return {
    departments: db.departments.map((department) => computeDepartment(db, department, now).analytics),
    colleges: db.colleges.map((college) => computeCollege(db, college, now)),
  };
}

