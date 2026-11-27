/**
 * ملخصات تقدم الطلبة ومقارنة الشعب.
 * دوال خالصة على نسخة القاعدة؛ تقييد من يرى ماذا يتم في المسارات عبر `access.ts`.
 */

import { GAP_TYPE_INFO } from "@/lib/labels";
import type { EduMasterDatabase, GapType, ID, Percent, RiskLevel } from "@/types/edumaster";

export interface StudentProgressRow {
  studentId: ID;
  name: string;
  studentNumber: string;
  sectionId: ID;
  sectionCode: string;
  courseId: ID;
  courseCode: string;
  assessedConcepts: number;
  masteredConcepts: number;
  partialConcepts: number;
  gapConcepts: number;
  averageMastery: Percent;
  openRemedialPlans: number;
  verifiedPlans: number;
  topGap: { type: GapType; label: string } | null;
  riskLevel: RiskLevel | null;
  riskScore: number | null;
  lastActivityAt: string | null;
}

export interface SectionComparisonRow {
  sectionId: ID;
  sectionCode: string;
  courseId: ID;
  courseCode: string;
  courseName: string;
  teacherName: string;
  enrolled: number;
  assessedStudents: number;
  averageMastery: Percent;
  masteredShare: Percent;
  gapShare: Percent;
  atRiskStudents: number;
  openRemedialPlans: number;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

function latestIso(values: Array<string | null | undefined>): string | null {
  let best: string | null = null;
  for (const value of values) {
    if (value && (!best || value > best)) best = value;
  }
  return best;
}

/** تقدم الطلبة المسجّلين في الشعب المعطاة (صف لكل طالب × شعبة). */
export function buildProgressRows(db: EduMasterDatabase, sectionIds: ReadonlySet<ID>): StudentProgressRow[] {
  const riskByStudent = new Map<string, { level: RiskLevel; score: number }>();
  for (const department of db.qa.departments) {
    for (const profile of department.atRiskStudents) {
      riskByStudent.set(`${profile.studentId}:${profile.sectionId}`, { level: profile.risk.riskLevel, score: profile.risk.riskScore });
    }
  }

  const rows: StudentProgressRow[] = [];
  for (const section of db.sections) {
    if (!sectionIds.has(section.id)) continue;
    const course = db.courses.find((item) => item.id === section.courseId);
    for (const studentId of section.studentIds) {
      const student = db.students.find((item) => item.id === studentId);
      if (!student) continue;
      const mastery = db.mastery.filter((item) => item.studentId === studentId && item.courseId === section.courseId && item.status !== "unassessed");
      const mastered = mastery.filter((item) => item.status === "mastered").length;
      const partial = mastery.filter((item) => item.status === "partial").length;
      const gaps = mastery.filter((item) => item.status === "gap").length;
      const average = mastery.length === 0 ? 0 : mastery.reduce((sum, item) => sum + item.bestScore, 0) / mastery.length;

      const plans = db.remedialPlans.filter((plan) => plan.studentId === studentId && plan.sectionId === section.id);
      const open = plans.filter((plan) => plan.status === "assigned" || plan.status === "in_progress" || plan.status === "completed").length;
      const verified = plans.filter((plan) => plan.status === "verified").length;

      const counts = new Map<GapType, number>();
      for (const diagnosis of db.diagnoses) {
        if (diagnosis.studentId !== studentId || diagnosis.sectionId !== section.id || diagnosis.resolved) continue;
        counts.set(diagnosis.primaryGap, (counts.get(diagnosis.primaryGap) ?? 0) + 1);
      }
      let topGap: StudentProgressRow["topGap"] = null;
      let topCount = 0;
      for (const [type, count] of counts) {
        if (count > topCount) {
          topCount = count;
          topGap = { type, label: GAP_TYPE_INFO[type].label };
        }
      }

      const risk = riskByStudent.get(`${studentId}:${section.id}`) ?? null;
      rows.push({
        studentId,
        name: student.name,
        studentNumber: student.studentNumber || student.email,
        sectionId: section.id,
        sectionCode: section.code,
        courseId: section.courseId,
        courseCode: course?.code ?? "",
        assessedConcepts: mastery.length,
        masteredConcepts: mastered,
        partialConcepts: partial,
        gapConcepts: gaps,
        averageMastery: round(average),
        openRemedialPlans: open,
        verifiedPlans: verified,
        topGap,
        riskLevel: risk?.level ?? null,
        riskScore: risk ? Math.round(risk.score * 100) / 100 : null,
        lastActivityAt: latestIso([
          ...mastery.map((item) => item.updatedAt),
          ...db.sessions.filter((item) => item.studentId === studentId).map((item) => item.startedAt),
        ]),
      });
    }
  }
  return rows.sort((a, b) => a.sectionCode.localeCompare(b.sectionCode) || b.gapConcepts - a.gapConcepts || a.name.localeCompare(b.name, "ar"));
}

/** مقارنة الشعب: الإتقان ونسب الفجوات والمعرَّضون للتعثر والخطط المفتوحة. */
export function buildSectionComparison(db: EduMasterDatabase, sectionIds: ReadonlySet<ID>): SectionComparisonRow[] {
  const rows = buildProgressRows(db, sectionIds);
  const result: SectionComparisonRow[] = [];
  for (const section of db.sections) {
    if (!sectionIds.has(section.id)) continue;
    const course = db.courses.find((item) => item.id === section.courseId);
    const teacher = db.teachers.find((item) => item.id === section.teacherId);
    const mine = rows.filter((row) => row.sectionId === section.id);
    const assessed = mine.filter((row) => row.assessedConcepts > 0);
    const concepts = assessed.reduce((sum, row) => sum + row.assessedConcepts, 0);
    const mastered = assessed.reduce((sum, row) => sum + row.masteredConcepts, 0);
    const gaps = assessed.reduce((sum, row) => sum + row.gapConcepts, 0);
    result.push({
      sectionId: section.id,
      sectionCode: section.code,
      courseId: section.courseId,
      courseCode: course?.code ?? "",
      courseName: course?.name ?? "",
      teacherName: teacher?.name ?? "",
      enrolled: section.studentIds.length,
      assessedStudents: assessed.length,
      averageMastery: assessed.length === 0 ? 0 : round(assessed.reduce((sum, row) => sum + row.averageMastery, 0) / assessed.length),
      masteredShare: concepts === 0 ? 0 : round((mastered / concepts) * 100),
      gapShare: concepts === 0 ? 0 : round((gaps / concepts) * 100),
      atRiskStudents: mine.filter((row) => row.riskLevel === "high" || row.riskLevel === "critical").length,
      openRemedialPlans: mine.reduce((sum, row) => sum + row.openRemedialPlans, 0),
    });
  }
  return result.sort((a, b) => a.courseCode.localeCompare(b.courseCode) || a.sectionCode.localeCompare(b.sectionCode));
}
