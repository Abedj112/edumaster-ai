import type { EduMasterDatabase, ID, Student, UserAccount } from "@/types/edumaster";
import { isoDaysAgo } from "@/lib/dates";

/**
 * حسابات العرض التجريبي (الدخول السريع) — بلا كلمة مرور (passwordHash فارغ)،
 * فلا يمكن الدخول بها إلا عبر POST /api/auth/demo، وهذا يُرفض ما لم يُفعَّل
 * EDUMASTER_DEMO_MODE=true (أو يكن التشغيل تطويراً). المعرّفات ثابتة لأن بيانات الانطلاق حتمية.
 */

export const DEMO_STUDENT_ACCOUNTS: ReadonlyArray<{ userId: ID; studentId: ID }> = [
  { userId: "usr-demo-layan", studentId: "stu-layan" },
  { userId: "usr-demo-ahmad", studentId: "stu-ahmad" },
  { userId: "usr-demo-sara", studentId: "stu-sara" },
];

export const DEMO_INSTRUCTOR_ACCOUNT = { userId: "usr-demo-sami", teacherId: "tch-sami" } as const;
export const DEMO_QA_ACCOUNT = { userId: "usr-demo-muna", departmentId: "dep-cs", displayName: "أ. د. منى الخطيب", email: "m.khatib@uni.edu" } as const;

function studentAccount(userId: ID, student: Student, createdAt: string): UserAccount {
  return {
    id: userId,
    role: "student",
    email: student.email.toLowerCase(),
    studentNumber: student.studentNumber,
    displayName: student.name,
    studentId: student.id,
    teacherId: null,
    departmentId: null,
    passwordHash: "",
    demo: true,
    disabled: false,
    createdAt,
    lastLoginAt: null,
  };
}

export function createSeedUsers(
  db: Pick<EduMasterDatabase, "students" | "teachers">,
  now: Date,
): UserAccount[] {
  const createdAt = isoDaysAgo(now, 60);
  const users: UserAccount[] = [];

  for (const entry of DEMO_STUDENT_ACCOUNTS) {
    const student = db.students.find((item) => item.id === entry.studentId);
    if (student) users.push(studentAccount(entry.userId, student, createdAt));
  }

  const teacher = db.teachers.find((item) => item.id === DEMO_INSTRUCTOR_ACCOUNT.teacherId);
  if (teacher) {
    users.push({
      id: DEMO_INSTRUCTOR_ACCOUNT.userId,
      role: "instructor",
      email: teacher.email.toLowerCase(),
      studentNumber: null,
      displayName: teacher.name,
      studentId: null,
      teacherId: teacher.id,
      departmentId: teacher.departmentId,
      passwordHash: "",
      demo: true,
      disabled: false,
      createdAt,
      lastLoginAt: null,
    });
  }

  users.push({
    id: DEMO_QA_ACCOUNT.userId,
    role: "qa_admin",
    email: DEMO_QA_ACCOUNT.email,
    studentNumber: null,
    displayName: DEMO_QA_ACCOUNT.displayName,
    studentId: null,
    teacherId: null,
    departmentId: DEMO_QA_ACCOUNT.departmentId,
    passwordHash: "",
    demo: true,
    disabled: false,
    createdAt,
    lastLoginAt: null,
  });

  return users;
}
