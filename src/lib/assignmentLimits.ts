/** ثوابت الواجبات (آمنة للاستعمال في الواجهة والخادم). حدود حجم الملفات في uploadLimits.ts. */
export const ASSIGNMENT_TITLE_MAX = 150;
export const ASSIGNMENT_DESCRIPTION_MAX = 4000;
export const ASSIGNMENT_NOTE_MAX = 1000;
export const ASSIGNMENT_FEEDBACK_MAX = 1000;
export const ASSIGNMENT_DEFAULT_MAX_GRADE = 10;
export const ASSIGNMENT_MAX_GRADE_LIMIT = 1000;

/** حالة الواجب كما يراها الطالب. */
export const STUDENT_ASSIGNMENT_STATES = ["not_submitted", "submitted", "late", "graded"] as const;
export type StudentAssignmentState = (typeof STUDENT_ASSIGNMENT_STATES)[number];

export const STUDENT_STATE_LABELS: Record<StudentAssignmentState, string> = {
  not_submitted: "لم يُسلَّم بعد",
  submitted: "تم التسليم ✓",
  late: "متأخر",
  graded: "تم التقييم",
};
