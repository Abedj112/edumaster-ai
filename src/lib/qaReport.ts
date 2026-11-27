/**
 * بيانات لوحة ضمان الجودة (المرحلة 6): تحقق المخرجات لكل شعبة، قائمة التنبؤ بالتعثر مرتبة بالخطر،
 * وأثر المسارات العلاجية (متوسط الإتقان قبل/بعد). تُحسب كلها من قاعدة البيانات الحالية
 * ضمن نطاق العارض: مدير الجودة يرى الكل، والمدرس يرى شعبه فقط.
 */

import { computeCloAttainment, computeStudentRiskProfiles } from "@/lib/analytics";
import { findOpenPlan } from "@/lib/nour";
import { CLO_STATUS_LABELS, cloStatusOf, type CloStatus } from "@/lib/qaShared";
import { AT_RISK_THRESHOLD } from "@/lib/risk";
import { CLO_ACHIEVED_FROM, CLO_FOLLOW_UP_FROM } from "@/lib/qaShared";
import { buildSectionComparison } from "@/lib/progress";
import type { Principal } from "@/lib/auth";
import type {
  EduMasterDatabase,
  GapType,
  ID,
  RiskLevel,
  StudentNotification,
  UserRole,
} from "@/types/edumaster";
import { isTeacherRole } from "@/lib/roles";

export { CLO_ACHIEVED_FROM, CLO_FOLLOW_UP_FROM, CLO_STATUS_LABELS, cloStatusOf, type CloStatus } from "@/lib/qaShared";

/* ───────────────────── النطاق ───────────────────── */

export interface QaViewer {
  role: UserRole;
  teacherId: ID | null;
  userId: ID | null;
  displayName: string;
}

export function qaViewerOf(principal: Principal): QaViewer {
  if (principal.kind === "token") return { role: "qa_admin", teacherId: null, userId: null, displayName: "رمز الإدارة" };
  const { user } = principal;
  return { role: user.role, teacherId: user.teacherId, userId: user.id, displayName: user.displayName };
}

export function qaSectionScope(db: EduMasterDatabase, viewer: QaViewer): Set<ID> {
  if (viewer.role === "qa_admin") return new Set(db.sections.map((section) => section.id));
  if (isTeacherRole(viewer.role)) {
    return new Set(db.sections.filter((section) => section.teacherId === viewer.teacherId).map((section) => section.id));
  }
  return new Set();
}

/* ───────────────────── الأنواع ───────────────────── */

export interface CloCell {
  sectionId: ID;
  sectionCode: string;
  courseId: ID;
  courseCode: string;
  cloId: ID;
  cloCode: string;
  cloText: string;
  attainment: number;
  target: number;
  studentsAssessed: number;
  studentsBelowTarget: number;
  status: CloStatus;
}

export interface CausalFactor {
  key: "applicationGapRepeat" | "comprehensionDecline" | "prerequisiteStruggle";
  label: string;
  /** أثره على الخطر (موجب = يرفع). */
  contribution: number;
  active: boolean;
  detail: string;
}

export interface RiskRow {
  studentId: ID;
  studentName: string;
  studentNumber: string;
  sectionId: ID;
  sectionCode: string;
  courseId: ID;
  courseCode: string;
  riskScore: number;
  riskLevel: RiskLevel;
  confidenceInterval: { lower: number; upper: number };
  /** ± نقاط مئوية. */
  uncertainty: number;
  sampleSize: number;
  atRisk: boolean;
  factors: CausalFactor[];
  topDrivers: { key: string; label: string; contribution: number; detail: string }[];
  weakestConceptId: ID | null;
  weakestConceptTitle: string | null;
  weakestScore: number | null;
  openPlanId: ID | null;
  alertCount: number;
  lastAlertAt: string | null;
  lastAlertRead: boolean;
}

export interface ImpactRow {
  key: string;
  label: string;
  verifications: number;
  passed: number;
  meanBefore: number;
  meanAfter: number;
  meanDelta: number;
  passRate: number;
}

export interface ImpactDetail {
  verificationId: ID;
  studentName: string;
  sectionCode: string;
  conceptTitle: string;
  gapType: GapType | null;
  before: number;
  after: number;
  delta: number;
  passed: boolean;
  verifiedAt: string;
}

export interface RemedialImpact {
  total: ImpactRow;
  bySection: ImpactRow[];
  details: ImpactDetail[];
  openPlans: number;
  completedPlans: number;
  failedVerifications: number;
}

export interface QaKpis {
  students: number;
  assessedStudents: number;
  averageMastery: number;
  atRiskStudents: number;
  cloAchieved: number;
  cloFollowUp: number;
  cloIntervention: number;
  cloTotal: number;
  alertsSent: number;
}

export interface QaDashboard {
  generatedAt: string;
  scope: { role: UserRole; label: string; sectionIds: ID[]; courseIds: ID[] };
  kpis: QaKpis;
  sections: ReturnType<typeof buildSectionComparison>;
  clo: CloCell[];
  risk: RiskRow[];
  impact: RemedialImpact;
  thresholds: { achievedFrom: number; followUpFrom: number; atRisk: number };
  riskModelVersion: string;
}

/* ───────────────────── الحساب ───────────────────── */

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

const FACTOR_KEYS = ["applicationGapRepeat", "comprehensionDecline", "prerequisiteStruggle"] as const;
const ACTIVE_FACTOR_MIN = 0.15;

function impactRow(key: string, label: string, items: readonly { before: number; after: number; passed: boolean }[]): ImpactRow {
  const before = mean(items.map((item) => item.before));
  const after = mean(items.map((item) => item.after));
  return {
    key,
    label,
    verifications: items.length,
    passed: items.filter((item) => item.passed).length,
    meanBefore: round1(before),
    meanAfter: round1(after),
    meanDelta: round1(after - before),
    passRate: items.length === 0 ? 0 : round1((items.filter((item) => item.passed).length / items.length) * 100),
  };
}

export function buildQaDashboard(db: EduMasterDatabase, viewer: QaViewer, now: Date = new Date()): QaDashboard {
  const sectionIds = qaSectionScope(db, viewer);
  const sections = db.sections.filter((section) => sectionIds.has(section.id));
  const courseIds = new Set(sections.map((section) => section.courseId));
  const courseById = new Map(db.courses.map((course) => [course.id, course]));
  const sectionById = new Map(db.sections.map((section) => [section.id, section]));
  const studentById = new Map(db.students.map((student) => [student.id, student]));
  const conceptById = new Map(db.concepts.map((concept) => [concept.id, concept]));

  /* ───── تحقق المخرجات: كل شعبة × كل مخرج ───── */
  const clo: CloCell[] = [];
  for (const section of sections) {
    const course = courseById.get(section.courseId);
    if (!course) continue;
    const attainments = computeCloAttainment(db, course, new Set(section.studentIds));
    for (const item of attainments) {
      const definition = course.clos.find((candidate) => candidate.id === item.cloId);
      if (!definition) continue;
      clo.push({
        sectionId: section.id,
        sectionCode: section.code,
        courseId: course.id,
        courseCode: course.code,
        cloId: definition.id,
        cloCode: definition.code,
        cloText: definition.text,
        attainment: item.attainment,
        target: item.target,
        studentsAssessed: item.studentsAssessed,
        studentsBelowTarget: item.studentsBelowTarget,
        status: item.studentsAssessed === 0 ? "intervention" : cloStatusOf(item.attainment),
      });
    }
  }

  /* ───── التنبؤ بالتعثر ───── */
  const profiles = computeStudentRiskProfiles(db, now).filter((profile) => sectionIds.has(profile.sectionId));
  const risk: RiskRow[] = profiles.map((profile) => {
    const student = studentById.get(profile.studentId);
    const section = sectionById.get(profile.sectionId);
    const course = courseById.get(profile.courseId);
    const records = db.mastery.filter(
      (record) => record.studentId === profile.studentId && record.courseId === profile.courseId,
    );
    const weakest = records.reduce<(typeof records)[number] | null>(
      (best, record) => (best === null || record.lastScore < best.lastScore ? record : best),
      null,
    );
    const open = weakest ? findOpenPlan(db, profile.studentId, weakest.conceptId) : undefined;
    const notes = db.notifications
      .filter((note) => note.studentId === profile.studentId && note.kind === "remedial_alert")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const drivers = profile.risk.drivers;
    const factors: CausalFactor[] = FACTOR_KEYS.map((key) => {
      const driver = drivers.find((candidate) => candidate.key === key);
      return {
        key,
        label: driver?.label ?? key,
        contribution: driver?.contribution ?? 0,
        active: (driver?.contribution ?? 0) >= ACTIVE_FACTOR_MIN,
        detail: driver?.detail ?? "",
      };
    });
    return {
      studentId: profile.studentId,
      studentName: student?.name ?? profile.studentId,
      studentNumber: student?.studentNumber || student?.email || "",
      sectionId: profile.sectionId,
      sectionCode: section?.code ?? "",
      courseId: profile.courseId,
      courseCode: course?.code ?? "",
      riskScore: profile.risk.riskScore,
      riskLevel: profile.risk.riskLevel,
      confidenceInterval: profile.risk.confidenceInterval,
      uncertainty: profile.risk.uncertainty,
      sampleSize: profile.risk.sampleSize,
      atRisk: profile.risk.riskScore >= AT_RISK_THRESHOLD,
      factors,
      topDrivers: drivers
        .filter((driver) => driver.contribution > 0.15)
        .sort((a, b) => b.contribution - a.contribution)
        .slice(0, 3)
        .map((driver) => ({ key: driver.key, label: driver.label, contribution: driver.contribution, detail: driver.detail ?? "" })),
      weakestConceptId: weakest?.conceptId ?? null,
      weakestConceptTitle: weakest ? (conceptById.get(weakest.conceptId)?.title ?? null) : null,
      weakestScore: weakest ? Math.round(weakest.lastScore) : null,
      openPlanId: open?.id ?? null,
      alertCount: notes.length,
      lastAlertAt: notes[0]?.createdAt ?? null,
      lastAlertRead: notes[0] ? notes[0].readAt !== null : false,
    };
  });
  risk.sort((a, b) => b.riskScore - a.riskScore || a.studentId.localeCompare(b.studentId));

  /* ───── أثر المسارات العلاجية ───── */
  const planById = new Map(db.remedialPlans.map((plan) => [plan.id, plan]));
  const scopedVerifications = db.verifications.filter((verification) => {
    const plan = planById.get(verification.planId);
    return plan !== undefined && sectionIds.has(plan.sectionId);
  });
  const items = scopedVerifications.map((verification) => {
    const plan = planById.get(verification.planId);
    return {
      verification,
      plan,
      before: verification.before.score,
      after: verification.after.score,
      passed: verification.passed,
    };
  });
  const bySection: ImpactRow[] = sections
    .map((section) =>
      impactRow(
        section.id,
        section.code,
        items.filter((item) => item.plan?.sectionId === section.id),
      ),
    )
    .filter((row) => row.verifications > 0);
  const details: ImpactDetail[] = items
    .map((item) => ({
      verificationId: item.verification.id,
      studentName: studentById.get(item.verification.studentId)?.name ?? item.verification.studentId,
      sectionCode: item.plan ? (sectionById.get(item.plan.sectionId)?.code ?? "") : "",
      conceptTitle: conceptById.get(item.verification.conceptId)?.title ?? item.verification.conceptId,
      gapType: item.plan?.gapType ?? null,
      before: Math.round(item.before),
      after: Math.round(item.after),
      delta: Math.round(item.verification.delta),
      passed: item.passed,
      verifiedAt: item.verification.verifiedAt,
    }))
    .sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt));
  const scopedPlans = db.remedialPlans.filter((plan) => sectionIds.has(plan.sectionId));
  const impact: RemedialImpact = {
    total: impactRow("all", "الإجمالي", items),
    bySection,
    details,
    openPlans: scopedPlans.filter((plan) => plan.status === "assigned" || plan.status === "in_progress").length,
    completedPlans: scopedPlans.filter((plan) => plan.status === "verified").length,
    failedVerifications: items.filter((item) => !item.passed).length,
  };

  /* ───── المؤشرات ───── */
  const studentIds = new Set(sections.flatMap((section) => section.studentIds));
  const scopedRecords = db.mastery.filter((record) => studentIds.has(record.studentId) && courseIds.has(record.courseId));
  const assessedStudents = new Set(scopedRecords.map((record) => record.studentId));
  const sectionNotes = db.notifications.filter((note) => sectionIds.has(note.sectionId));
  const kpis: QaKpis = {
    students: studentIds.size,
    assessedStudents: assessedStudents.size,
    averageMastery: round1(mean(scopedRecords.map((record) => record.lastScore))),
    atRiskStudents: risk.filter((row) => row.atRisk).length,
    cloAchieved: clo.filter((cell) => cell.status === "achieved").length,
    cloFollowUp: clo.filter((cell) => cell.status === "follow_up").length,
    cloIntervention: clo.filter((cell) => cell.status === "intervention").length,
    cloTotal: clo.length,
    alertsSent: sectionNotes.length,
  };

  return {
    generatedAt: now.toISOString(),
    scope: {
      role: viewer.role,
      label: viewer.role === "qa_admin" ? "كل الشعب (ضمان الجودة)" : `شعب المدرس: ${viewer.displayName}`,
      sectionIds: sections.map((section) => section.id),
      courseIds: [...courseIds],
    },
    kpis,
    sections: buildSectionComparison(db, sectionIds),
    clo,
    risk,
    impact,
    thresholds: { achievedFrom: CLO_ACHIEVED_FROM, followUpFrom: CLO_FOLLOW_UP_FROM, atRisk: AT_RISK_THRESHOLD },
    riskModelVersion: profiles[0]?.risk.modelVersion ?? "",
  };
}

/* ───────────────────── التصدير CSV ───────────────────── */

function csvCell(value: string | number | boolean | null | undefined): string {
  const text = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function csvLines(rows: readonly (readonly (string | number | boolean | null | undefined)[])[]): string[] {
  return rows.map((row) => row.map(csvCell).join(","));
}

/** CSV بثلاثة أقسام (تحقق المخرجات، التنبؤ، الأثر العلاجي) مع BOM ليفتحه Excel بالعربية. */
export function buildQaCsv(dashboard: QaDashboard): string {
  const lines: string[] = [];
  lines.push(...csvLines([["تقرير ضمان الجودة", dashboard.generatedAt], ["النطاق", dashboard.scope.label], [""]]));

  lines.push(...csvLines([["القسم", "تحقق مخرجات التعلم"]]));
  lines.push(
    ...csvLines([
      ["الشعبة", "المساق", "المخرج", "النص", "نسبة التحقق %", "المستهدف %", "المقيَّمون", "دون المستهدف", "الحالة"],
      ...dashboard.clo.map((cell) => [
        cell.sectionCode,
        cell.courseCode,
        cell.cloCode,
        cell.cloText,
        cell.attainment,
        cell.target,
        cell.studentsAssessed,
        cell.studentsBelowTarget,
        CLO_STATUS_LABELS[cell.status],
      ]),
    ]),
  );
  lines.push("");

  lines.push(...csvLines([["القسم", "التنبؤ بالتعثر"]]));
  lines.push(
    ...csvLines([
      ["الترتيب", "الطالب", "الرقم الجامعي", "الشعبة", "درجة الخطر %", "المستوى", "فترة الثقة من %", "فترة الثقة إلى %", "عدم اليقين ±%", "العوامل السببية", "أضعف مفهوم", "تنبيهات مرسلة"],
      ...dashboard.risk.map((row, index) => [
        index + 1,
        row.studentName,
        row.studentNumber,
        row.sectionCode,
        round1(row.riskScore * 100),
        row.riskLevel,
        round1(row.confidenceInterval.lower * 100),
        round1(row.confidenceInterval.upper * 100),
        row.uncertainty,
        row.factors.filter((factor) => factor.active).map((factor) => `${factor.label} (${factor.detail})`).join(" | "),
        row.weakestConceptTitle ?? "",
        row.alertCount,
      ]),
    ]),
  );
  lines.push("");

  lines.push(...csvLines([["القسم", "أثر المسارات العلاجية"]]));
  lines.push(
    ...csvLines([
      ["الشعبة", "إعادات التحقق", "نجح", "متوسط قبل %", "متوسط بعد %", "الفرق", "نسبة النجاح %"],
      ...[...dashboard.impact.bySection, dashboard.impact.total].map((row) => [
        row.label,
        row.verifications,
        row.passed,
        row.meanBefore,
        row.meanAfter,
        row.meanDelta,
        row.passRate,
      ]),
    ]),
  );
  lines.push("");
  lines.push(
    ...csvLines([
      ["الطالب", "الشعبة", "المفهوم", "قبل %", "بعد %", "الفرق", "النتيجة", "التاريخ"],
      ...dashboard.impact.details.map((detail) => [
        detail.studentName,
        detail.sectionCode,
        detail.conceptTitle,
        detail.before,
        detail.after,
        detail.delta,
        detail.passed ? "نجح" : "لم ينجح",
        detail.verifiedAt,
      ]),
    ]),
  );

  return `﻿${lines.join("\r\n")}\r\n`;
}

/* ───────────────────── التنبيه العلاجي ───────────────────── */

export function composeAlertMessage(row: Pick<RiskRow, "weakestConceptTitle" | "factors" | "openPlanId" | "riskScore">): { title: string; message: string } {
  const concept = row.weakestConceptTitle ?? "أحد المفاهيم";
  const active = row.factors.filter((factor) => factor.active).map((factor) => factor.label);
  const reasons = active.length > 0 ? `لاحظنا: ${active.join("، ")}.` : "لاحظنا تعثراً في أدائك الأخير.";
  const plan = row.openPlanId
    ? "أكمل خطتك العلاجية المفتوحة ثم أعد التحقق."
    : "ابدأ جلسة علاجية مع مرشد لتقوية هذا المفهوم.";
  return {
    title: `تنبيه علاجي: ${concept}`,
    message: `${reasons} نقترح أن تبدأ بمفهوم «${concept}». ${plan}`,
  };
}

export function isRemedialAlert(note: StudentNotification): boolean {
  return note.kind === "remedial_alert";
}
