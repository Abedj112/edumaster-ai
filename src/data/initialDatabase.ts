/**
 * قاعدة البيانات الأولية.
 *
 * الافتراضي (الإنتاج والاستخدام الفعلي): قاعدة **فارغة** من أي بيانات وهمية — بلا طلبة ولا مدرسين ولا مساقات ولا
 * محاضرات ولا إجابات. يوجد فقط هيكل مؤسسي واحد (كلية وقسم) لازم لربط حسابات المدرسين ومسؤولي الجودة؛
 * اسماهما من EDUMASTER_COLLEGE_NAME وEDUMASTER_DEPARTMENT_NAME (وإلا «الكلية» و«القسم»).
 * كل ما عدا ذلك يُنشأ من المستخدمين الحقيقيين: المدرس ينشئ مجموعته ومساقه، والطلبة ينضمون بالكود.
 *
 * وضع التجريب الصريح: EDUMASTER_SEED=demo يحمّل بيانات العرض القديمة (حسابات تجريبية وطلبة ومحاضرات) — للتطوير
 * والاختبارات الآلية فقط، ولا يُفعَّل أبداً تلقائياً.
 */

import { APP_VERSION, SCHEMA_VERSION, createSeedDatabase } from "@/data/seedData";
import type { EduMasterDatabase } from "@/types/edumaster";

export const MAIN_COLLEGE_ID = "col-main";
export const MAIN_DEPARTMENT_ID = "dep-main";

function envName(name: string, fallback: string): string {
  const value = process.env[name]?.trim().replace(/\s+/g, " ");
  return value ? value.slice(0, 80) : fallback;
}

/** بيانات العرض للتطوير والاختبارات فقط: في الإنتاج تُتجاهل EDUMASTER_SEED=demo فتبدأ القاعدة فارغة دائماً. */
export function isDemoSeedRequested(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.EDUMASTER_SEED?.trim().toLowerCase() === "demo";
}

export function createEmptyDatabase(now: Date = new Date()): EduMasterDatabase {
  const stamp = now.toISOString();
  return {
    meta: { schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION, seededAt: stamp, updatedAt: stamp, revision: 1 },
    colleges: [{ id: MAIN_COLLEGE_ID, name: envName("EDUMASTER_COLLEGE_NAME", "الكلية"), nameEn: "", deanName: "" }],
    departments: [{ id: MAIN_DEPARTMENT_ID, collegeId: MAIN_COLLEGE_ID, name: envName("EDUMASTER_DEPARTMENT_NAME", "القسم"), nameEn: "", headName: "" }],
    teachers: [],
    students: [],
    courses: [],
    sections: [],
    lectures: [],
    chunks: [],
    concepts: [],
    questions: [],
    sessions: [],
    attempts: [],
    mastery: [],
    diagnoses: [],
    remedialPlans: [],
    verifications: [],
    users: [],
    notifications: [],
    classroomSyncs: [],
    classroomLinks: [],
    liveQuizzes: [],
    attendance: [],
    anonQuestions: [],
    messages: [],
    polls: [],
    attendanceSessions: [],
    teacherPlans: [],
    confidentialMessages: [],
    assignments: [],
    assignmentSubmissions: [],
    qa: { departments: [], colleges: [] },
  };
}

export function createInitialDatabase(now: Date = new Date()): EduMasterDatabase {
  return isDemoSeedRequested() ? createSeedDatabase(now) : createEmptyDatabase(now);
}
