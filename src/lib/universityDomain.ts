/** النطاق المؤسسي للجامعة (من البيئة فقط؛ بلا اعتماديات). */

/** نطاق البريد المؤسسي (مثل hebron.edu) من EDUMASTER_UNIVERSITY_DOMAIN؛ فارغ إن لم يُضبط. */
export function universityDomain(): string {
  return (process.env.EDUMASTER_UNIVERSITY_DOMAIN ?? "").trim().toLowerCase().replace(/^@/, "");
}

/**
 * هل البريد من النطاق المؤسسي نفسه تماماً؟ المطابقة تامة: «x@hebron.edu» نعم،
 * أما «x@student.hebron.edu» أو «x@evilhebron.edu» فلا (يُعامَلان كبريد طالب).
 */
export function isUniversityEmail(email: string): boolean {
  const domain = universityDomain();
  if (!domain) return false;
  const at = email.lastIndexOf("@");
  return at > 0 && email.slice(at + 1).toLowerCase() === domain;
}
