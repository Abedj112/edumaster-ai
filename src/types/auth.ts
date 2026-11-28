import type { ID, UserRole } from "@/types/edumaster";

/** صورة المستخدم المعروضة للواجهة (بلا أي سر). */
export interface AuthUser {
  id: ID;
  role: UserRole;
  roleLabel: string;
  displayName: string;
  email: string;
  studentNumber: string | null;
  studentId: ID | null;
  teacherId: ID | null;
  departmentId: ID | null;
  demo: boolean;
  /** رابط صورة البروفايل (يحمل رقم نسخة) أو null. */
  avatarUrl: string | null;
  permissions: Array<{ code: string; label: string }>;
  /** شعب الطالب أو شعب المدرس. */
  sectionIds: ID[];
  /** مساقات المدرس (للمدرس فقط). */
  courseIds: ID[];
  /** يظهر زرّ «تفعيل صلاحية رئيس القسم» (مدرس ببريد الجامعة والرمز مضبوط في الخادم). */
  canActivateDeptHead: boolean;
  /** يظهر زرّ «العودة إلى دكتور عادي» (رئيس قسم حقيقي ببريد الجامعة، فيستطيع الترقية مجدداً بالرمز). */
  canRevertDeptHead: boolean;
}

export interface DemoAccountView {
  userId: ID;
  title: string;
  caption: string;
  role: UserRole;
}

export interface RegisterSectionView {
  id: ID;
  code: string;
  courseCode: string;
  courseName: string;
  teacherName: string;
  seatsLeft: number;
  meetingTimes: string;
}
