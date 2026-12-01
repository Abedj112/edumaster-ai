import type { UserRole } from "@/types/edumaster";
import { isTeacherRole } from "@/lib/roles";

/**
 * عناصر الشريط الجانبي لكل دور. الأقسام داخل صفحة المدرس/الطالب تُحدَّد بمعامل ?tab= في الرابط،
 * فيبقى كل قسم قابلاً للمشاركة والرجوع إليه بزر المتصفح.
 */

export type NavIcon =
  | "hub"
  | "polls"
  | "library"
  | "home"
  | "groups"
  | "questions"
  | "quiz"
  | "ask"
  | "messages"
  | "attendance"
  | "students"
  | "map"
  | "qa"
  | "status"
  | "plans"
  | "study"
  | "online"
  | "confidential"
  | "assignments";

export interface NavItem {
  /** مسار الصفحة بلا معاملات. */
  path: string;
  /** عنصر «العودة إلى كل المجموعات»: لا يُظلَّل أبداً ولا يحمل معامل المجموعة. */
  hub?: boolean;
  /** قيمة ?tab= (إن وُجدت). غيابها مع path يطابق القسم الافتراضي. */
  tab?: string;
  label: string;
  icon: NavIcon;
}

export interface NavGroup {
  heading: string | null;
  items: NavItem[];
}

/** معامل الرابط الذي يحدد مجموعة المساحة الحالية (g=<sectionId>): غيابه ⇒ مركز المجموعات بلا شريط جانبي. */
export const GROUP_PARAM = "g";

export const TEACHER_TABS = ["online", "groups", "library", "questions", "polls", "ask", "quiz", "attendance", "students", "plans", "messages", "confidential", "assignments"] as const;
export type TeacherTab = (typeof TEACHER_TABS)[number];
export const STUDENT_TABS = ["home", "online", "library", "assignments", "polls", "plans", "quiz", "ask", "confidential", "messages"] as const;
export type StudentTab = (typeof STUDENT_TABS)[number];

/** تبويب الواجبات (للمدرس والطالب). */
export const ASSIGNMENTS_LABEL = "الواجبات";

/** تسمية القسم الموحّد: المحاضرات والمواد + رفع المحاضرات + تحديد النطاق المعتمد. */
export const SOURCES_LABEL = "المصادر التعليمية";

/** روابط قديمة (?tab=lectures) تُحوَّل إلى القسم الموحّد. */
export const LEGACY_TAB_ALIASES: Readonly<Record<string, string>> = { lectures: "library" };

export function navFor(role: UserRole): NavGroup[] {
  if (role === "student") {
    return [
      { heading: null, items: [{ path: "/student", hub: true, label: "كل المجموعات", icon: "hub" }] },
      {
        heading: "في هذه المجموعة",
        items: [
          { path: "/student", tab: "home", label: "دراستي", icon: "study" },
          { path: "/student", tab: "online", label: "المحاضرة الإلكترونية", icon: "online" },
          { path: "/student", tab: "library", label: SOURCES_LABEL, icon: "library" },
          { path: "/student", tab: "assignments", label: ASSIGNMENTS_LABEL, icon: "assignments" },
          { path: "/student", tab: "polls", label: "الاستطلاعات", icon: "polls" },
          { path: "/student", tab: "quiz", label: "كويز المحاضرة", icon: "quiz" },
          { path: "/student", tab: "ask", label: "سؤال مجهول للمدرس في المحاضرة", icon: "ask" },
          { path: "/student", tab: "confidential", label: "اسأل بسرية", icon: "confidential" },
          { path: "/student", tab: "plans", label: "خططي العلاجية", icon: "plans" },
          { path: "/student", tab: "messages", label: "رسائلي", icon: "messages" },
        ],
      },
      { heading: "استكشف", items: [{ path: "/knowledge-map", label: "الخريطة المعرفية", icon: "map" }] },
    ];
  }
  const instructor = isTeacherRole(role);
  const teaching: NavGroup[] = [
    ...(instructor ? ([{ heading: null, items: [{ path: "/teacher", hub: true, label: "كل المجموعات", icon: "hub" }] }] as NavGroup[]) : []),
    {
      heading: instructor ? "أثناء المحاضرة" : "الصف",
      items: [
        ...(instructor ? ([{ path: "/teacher", tab: "online", label: "المحاضرة الإلكترونية", icon: "online" }] as NavItem[]) : []),
        { path: "/teacher", tab: "library", label: SOURCES_LABEL, icon: "library" },
        ...(instructor
          ? ([
              { path: "/teacher", tab: "polls", label: "استطلاع مباشر", icon: "polls" },
              { path: "/teacher", tab: "quiz", label: "كويز مباشر", icon: "quiz" },
              { path: "/teacher", tab: "ask", label: "أسئلة الطلبة في المحاضرة", icon: "ask" },
              { path: "/teacher", tab: "attendance", label: "الحضور والغياب", icon: "attendance" },
            ] as NavItem[])
          : []),
      ],
    },
    {
      heading: "المحتوى والمتابعة",
      items: [
        { path: "/teacher", tab: "questions", label: "بنك الأسئلة", icon: "questions" },
        ...(instructor ? ([{ path: "/teacher", tab: "assignments", label: ASSIGNMENTS_LABEL, icon: "assignments" }] as NavItem[]) : []),
        { path: "/teacher", tab: "students", label: "تقدم الطلبة", icon: "students" },
        ...(instructor ? ([{ path: "/teacher", tab: "plans", label: "خطط علاجية مقترحة", icon: "plans" }] as NavItem[]) : []),
        ...(instructor ? ([{ path: "/teacher", tab: "messages", label: "سجل الرسائل", icon: "messages" }] as NavItem[]) : []),
        ...(role === "dept_head" ? ([{ path: "/teacher", tab: "confidential", label: "الرسائل السرية", icon: "confidential" }] as NavItem[]) : []),
      ],
    },
    {
      heading: "المزيد",
      items: [
        { path: "/teacher", tab: "groups", label: instructor ? "إدارة المجموعات" : "المجموعات", icon: "groups" },
        { path: "/knowledge-map", label: "الخريطة المعرفية", icon: "map" },
        { path: "/qa", label: "ضمان الجودة", icon: "qa" },
      ],
    },
  ];
  if (role === "qa_admin") teaching.unshift({ heading: null, items: [{ path: "/", label: "حالة النظام", icon: "status" }] });
  return teaching;
}

export function isNavActive(item: NavItem, pathname: string, tab: string | null, defaultTab: string | null): boolean {
  if (item.hub) return false;
  if (item.path === "/") return pathname === "/";
  if (!(pathname === item.path || pathname.startsWith(`${item.path}/`))) return false;
  if (!item.tab) return true;
  return (tab ?? defaultTab) === item.tab;
}

export function defaultTabFor(role: UserRole, pathname: string): string | null {
  if (pathname.startsWith("/student")) return "home";
  if (pathname.startsWith("/teacher")) return "library";
  return null;
}

/** معاملات الرابط التي تجعل الصفحة «مساحة عمل» (شريط جانبي) بدل «مركز المجموعات». */
const WORKSPACE_PARAMS = [GROUP_PARAM, "tab", "concept", "plan"] as const;

/**
 * هل الصفحة الحالية هي مركز المجموعات؟ (للمدرس والطالب فقط): /teacher و/student بلا مجموعة ولا قسم ولا رابط عميق.
 * ضمان الجودة والصفحات العامة (الخريطة المعرفية…) لا مركز لها.
 */
export function isHubView(role: UserRole, pathname: string, params: { get(name: string): string | null }): boolean {
  if (role === "qa_admin") return false;
  const hubPath = role === "student" ? "/student" : "/teacher";
  if (pathname !== hubPath) return false;
  return WORKSPACE_PARAMS.every((name) => !params.get(name));
}

/** رابط عنصر تنقل داخل مساحة مجموعة (يحمل معامل المجموعة للمسارات الخاصة بها فقط). */
export function hrefForItem(item: NavItem, groupId: string | null): string {
  const query = new URLSearchParams();
  if (item.tab) query.set("tab", item.tab);
  if (groupId && !item.hub && (item.path === "/teacher" || item.path === "/student")) query.set(GROUP_PARAM, groupId);
  const text = query.toString();
  return text ? `${item.path}?${text}` : item.path;
}

export function pageTitleFor(pathname: string): string {
  if (pathname.startsWith("/student")) return "دراستي";
  if (pathname.startsWith("/teacher")) return "لوحة المدرس";
  if (pathname.startsWith("/knowledge-map")) return "الخريطة المعرفية";
  if (pathname.startsWith("/qa")) return "ضمان الجودة";
  return "EduMaster AI";
}
