import type { UserRole } from "@/types/edumaster";

/**
 * الصلاحيات الصريحة لكل دور (تُعرض في GET /api/auth/me وتُستخدم في الواجهة).
 * الحماية الفعلية تُنفَّذ في كل مسار API على الخادم؛ هذه القوائم للعرض وتقييد الروابط.
 */

export const PERMISSION_LABELS = {
  "learn:nour": "جلسات التلميذ الافتراضي «مرشد» داخل النطاق المعتمد",
  "view:own-diagnosis": "ملف التشخيص الشخصي للفجوات",
  "view:own-plans": "الخطط العلاجية وإعادة التحقق الخاصة بك",
  "manage:lectures": "رفع المحاضرات وإدارتها لمساقاتك",
  "lock:scope": "قفل نطاق الصفحات المعتمد",
  "approve:questions": "اعتماد الأسئلة وتوليدها",
  "view:section-progress": "استعراض تقدم طلبة شعبك",
  "view:department": "لوحة القسم الشاملة",
  "view:college": "لوحة الكلية الشاملة",
  "view:clo-reports": "تقارير تحقق مخرجات التعلم (CLOs)",
  "compare:sections": "مقارنة الشعب",
  "view:teacher-readonly": "عرض لوحة المدرس للقراءة فقط",
  "send:remedial-alert": "إرسال تنبيه علاجي موجَّه لطالب ضمن نطاقك",
  "export:qa-report": "تصدير تقرير الجودة (CSV) وطباعة تقرير الاعتماد",
  "read:confidential": "قراءة الرسائل السرية للطلبة والرد عليها (رئيس القسم فقط)",
} as const;

export type PermissionCode = keyof typeof PERMISSION_LABELS;

export const ROLE_PERMISSIONS: Record<UserRole, readonly PermissionCode[]> = {
  student: ["learn:nour", "view:own-diagnosis", "view:own-plans"],
  instructor: [
    "manage:lectures",
    "lock:scope",
    "approve:questions",
    "view:section-progress",
    "view:clo-reports",
    "compare:sections",
    "send:remedial-alert",
    "export:qa-report",
  ],
  dept_head: [
    "manage:lectures",
    "lock:scope",
    "approve:questions",
    "view:section-progress",
    "view:clo-reports",
    "compare:sections",
    "send:remedial-alert",
    "export:qa-report",
    "view:department",
    "read:confidential",
  ],
  qa_admin: [
    "view:department",
    "view:college",
    "view:clo-reports",
    "compare:sections",
    "view:teacher-readonly",
    "send:remedial-alert",
    "export:qa-report",
  ],
};

export const ALL_ROLES: readonly UserRole[] = ["student", "instructor", "dept_head", "qa_admin"];

/** من يصل إلى كل صفحة (الصفحات غير المذكورة عامة: /login فقط). */
export const ROUTE_ROLES: ReadonlyArray<{ prefix: string; exact?: boolean; roles: readonly UserRole[] }> = [
  { prefix: "/", exact: true, roles: ["instructor", "dept_head", "qa_admin"] },
  { prefix: "/student", roles: ["student"] },
  { prefix: "/teacher", roles: ["instructor", "dept_head", "qa_admin"] },
  { prefix: "/qa", roles: ["instructor", "dept_head", "qa_admin"] },
  { prefix: "/knowledge-map", roles: ALL_ROLES },
];

export function rolesForPath(pathname: string): readonly UserRole[] | null {
  for (const entry of ROUTE_ROLES) {
    if (entry.exact ? pathname === entry.prefix : pathname === entry.prefix || pathname.startsWith(`${entry.prefix}/`)) {
      return entry.roles;
    }
  }
  return null;
}
