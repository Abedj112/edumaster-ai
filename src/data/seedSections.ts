import type { ID } from "@/types/edumaster";

/**
 * مواصفات الشعب الدراسية الثلاث. تُستعمل في توليد الطلبة (seedLearning.ts)
 * وفي بناء الشعب نفسها (seedData.ts)، ولذلك فُصلت في ملف مستقل لتجنّب
 * الاستيراد الدائري.
 */
export interface SectionSpec {
  id: ID;
  courseId: ID;
  code: string;
  groupCode: string;
  teacherId: ID;
  capacity: number;
  /** عدد الطلبة المسجّلين فعلياً. */
  enrolled: number;
  /** بادئة معرّفات الطلبة المولَّدين (مثل stu-ds-014). */
  studentPrefix: string;
  /** الرقم الذي يتوسط الرقم الجامعي لطلبة الشعبة. */
  studentNumberDigit: number;
  meetingTimes: string;
  room: string;
  createdDaysAgo: number;
}

export const SECTION_SPECS: readonly SectionSpec[] = [
  {
    id: "sec-ds-1",
    courseId: "ds",
    code: "CS201-S1",
    groupCode: "CS201-7K3P",
    teacherId: "tch-sami",
    capacity: 45,
    enrolled: 42,
    studentPrefix: "ds",
    studentNumberDigit: 1,
    meetingTimes: "الأحد والثلاثاء 10:00–11:30",
    room: "قاعة IT-204",
    createdDaysAgo: 70,
  },
  {
    id: "sec-db-1",
    courseId: "db",
    code: "CS220-S1",
    groupCode: "CS220-M4XD",
    teacherId: "tch-huda",
    capacity: 40,
    enrolled: 36,
    studentPrefix: "db",
    studentNumberDigit: 2,
    meetingTimes: "الاثنين والأربعاء 12:00–13:30",
    room: "قاعة IT-310",
    createdDaysAgo: 70,
  },
  {
    id: "sec-ml-1",
    courseId: "ml",
    code: "CS340-S1",
    groupCode: "CS340-Q9ZR",
    teacherId: "tch-raed",
    capacity: 35,
    enrolled: 28,
    studentPrefix: "ml",
    studentNumberDigit: 3,
    meetingTimes: "الأحد والثلاثاء 13:00–14:30",
    room: "مختبر IT-Lab2",
    createdDaysAgo: 40,
  },
];
