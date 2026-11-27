/**
 * ينشئ حساباً حقيقياً لمدرس أو ضمان جودة أو طالب (التسجيل الذاتي في الواجهة للطلبة فقط).
 *
 *   npm run user:create -- --role instructor --email a.b@uni.edu --name "د. فلان الفلاني" --teacher tch-sami --password "Secret-Pass-1"
 *   npm run user:create -- --role qa_admin   --email head@uni.edu --name "أ. د. فلانة"     --department dep-cs  --password "Secret-Pass-2"
 *   npm run user:create -- --role student    --email s@uni.edu --name "اسم الطالب" --number 20250001 --section sec-ds-1 --password "Secret-Pass-3"
 *
 * كلمة المرور تُمرَّر بالخيار --password أو بالمتغير EDUMASTER_NEW_PASSWORD (الأفضل لتجنّب بقائها في سجل الطرفية).
 */

import { hashPassword, normalizeDigits, normalizeEmail, validatePassword } from "../src/lib/auth";
import { updateDatabase } from "../src/lib/db/storage";
import { USER_ROLES, type Student, type UserAccount, type UserRole } from "../src/types/edumaster";

function parseArgs(argv: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token?.startsWith("--")) continue;
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      map.set(token.slice(2), "true");
    } else {
      map.set(token.slice(2), value);
      index += 1;
    }
  }
  return map;
}

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const role = args.get("role") as UserRole | undefined;
  if (!role || !(USER_ROLES as readonly string[]).includes(role)) fail(`--role مطلوب: ${USER_ROLES.join(" | ")}`);
  const email = normalizeEmail(args.get("email") ?? "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) fail("--email غير صالح");
  const name = (args.get("name") ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 4) fail("--name مطلوب (الاسم الكامل)");
  const password = args.get("password") ?? process.env.EDUMASTER_NEW_PASSWORD ?? "";
  const passwordError = validatePassword(password, { email });
  if (passwordError) fail(passwordError);
  const hash = await hashPassword(password);
  const now = new Date().toISOString();
  const id = `usr-${role}-${Math.random().toString(36).slice(2, 8)}`;

  const created = await updateDatabase((draft) => {
    if (draft.users.some((user) => user.email === email)) throw new Error("البريد مسجَّل مسبقاً");
    const account: UserAccount = {
      id,
      role,
      email,
      studentNumber: null,
      displayName: name,
      studentId: null,
      teacherId: null,
      departmentId: null,
      passwordHash: hash,
      demo: false,
      disabled: false,
      createdAt: now,
      lastLoginAt: null,
    };

    if (role === "instructor") {
      const teacherId = args.get("teacher") ?? "";
      if (!draft.teachers.some((teacher) => teacher.id === teacherId)) {
        throw new Error(`--teacher مطلوب ويجب أن يطابق مدرساً موجوداً: ${draft.teachers.map((teacher) => teacher.id).join(", ")}`);
      }
      if (draft.users.some((user) => user.role === "instructor" && user.teacherId === teacherId && !user.disabled)) {
        throw new Error("لهذا المدرس حساب فعّال بالفعل");
      }
      account.teacherId = teacherId;
    } else if (role === "qa_admin") {
      const departmentId = args.get("department") ?? "";
      if (!draft.departments.some((department) => department.id === departmentId)) {
        throw new Error(`--department مطلوب ويجب أن يطابق قسماً موجوداً: ${draft.departments.map((department) => department.id).join(", ")}`);
      }
      account.departmentId = departmentId;
    } else {
      const number = normalizeDigits(args.get("number") ?? "");
      const sectionId = args.get("section") ?? "";
      if (!/^\d{6,12}$/.test(number)) throw new Error("--number (الرقم الجامعي: 6–12 رقماً) مطلوب للطالب");
      const section = draft.sections.find((item) => item.id === sectionId);
      if (!section) throw new Error(`--section مطلوب: ${draft.sections.map((item) => item.id).join(", ")}`);
      if (section.studentIds.length >= section.capacity) throw new Error("الشعبة ممتلئة");
      if (draft.users.some((user) => user.studentNumber === number) || draft.students.some((student) => student.studentNumber === number)) {
        throw new Error("الرقم الجامعي مسجَّل مسبقاً");
      }
      const student: Student = {
        id: `stu-${Math.random().toString(36).slice(2, 10)}`,
        name,
        email,
        studentNumber: number,
        sectionIds: [section.id],
        enrolledAt: now,
        learnerProfile: "developing",
      };
      draft.students.push(student);
      section.studentIds.push(student.id);
      account.studentId = student.id;
      account.studentNumber = number;
    }
    draft.users.push(account);
  }).catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));

  console.log(`✓ أُنشئ حساب ${role}: ${email} (المراجعة ${created.meta.revision})`);
}

main().catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
