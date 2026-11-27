import type { UserRole } from "@/types/edumaster";

/** نصوص بطاقات «دخول سريع بحساب تجريبي» (للواجهة فقط؛ الحسابات نفسها في بيانات الانطلاق). */
export interface DemoCardInfo {
  userId: string;
  title: string;
  caption: string;
  role: UserRole;
}

export const DEMO_CARDS: readonly DemoCardInfo[] = [
  {
    userId: "usr-demo-layan",
    title: "ليان عودة",
    caption: "طالبة متعثرة في مفهوم أساسي (Big-O): تشخيص ومسار علاجي جاهزان للعرض",
    role: "student",
  },
  {
    userId: "usr-demo-ahmad",
    title: "أحمد القواسمي",
    caption: "طالب فشلت إعادة تحققه الأولى (المفاتيح): يعرض الخطة العلاجية الجديدة",
    role: "student",
  },
  {
    userId: "usr-demo-sara",
    title: "سارة الجعبري",
    caption: "طالبة متقنة: إتقان عالٍ في مساق هياكل البيانات",
    role: "student",
  },
  {
    userId: "usr-demo-sami",
    title: "د. سامي المصري",
    caption: "مدرس المساق: النطاق، الأسئلة، الحضور وتقدم طلبة الشعبة",
    role: "instructor",
  },
  {
    userId: "usr-demo-muna",
    title: "أ. د. منى الخطيب",
    caption: "رئيسة القسم / ضمان الجودة: لوحة القسم والكلية ومقارنة الشعب",
    role: "qa_admin",
  },
];

export const ROLE_LABELS: Record<UserRole, string> = {
  student: "طالب",
  instructor: "مدرس مساق",
  dept_head: "رئيس القسم",
  qa_admin: "ضمان الجودة",
};

/** الصفحة الرئيسة لكل دور بعد الدخول. */
export const ROLE_HOME: Record<UserRole, string> = {
  student: "/student",
  instructor: "/teacher",
  dept_head: "/teacher",
  qa_admin: "/qa",
};
