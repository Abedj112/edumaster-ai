/**
 * تسجيل الدخول وإنشاء الحساب عبر Google (OpenID Connect، تفويض الشفرة من الخادم).
 *
 *  1) GET /api/auth/google            → يوقّع حالة ويضع بذرة في ملف ارتباط قصير العمر ثم يحوّل إلى Google.
 *  2) GET /api/auth/google/callback   → يتحقق من الحالة والبذرة، يبدّل الشفرة، يقرأ الملف الشخصي (sub/email/email_verified)،
 *                                       ثم `signInWithGoogleProfile` يجد الحساب أو ينشئه، ويفتح جلسة المنصة المعتادة.
 *
 * قرارات الأمان:
 *  - لا يُقبل إلا بريد موثَّق من Google (email_verified=true).
 *  - الحساب الجديد يكون «طالباً» دائماً، إلا إن كان بريده في قائمة EDUMASTER_INSTRUCTOR_EMAILS أو EDUMASTER_QA_EMAILS
 *    (بريد كامل أو نطاق يبدأ بـ @). لا يستطيع أحد رفع دوره من الواجهة.
 *  - حسابات العرض التجريبية لا تُطابَق بالبريد أبداً.
 *  - الحالة (state) موقَّعة بـ HMAC ومرتبطة بالمتصفح الذي بدأ الدخول عبر ملف الارتباط (منع login-CSRF).
 *  - مسار `next` الداخلي فقط (يبدأ بـ / ولا يبدأ بـ // أو /\).
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { deriveSecret, normalizeEmail } from "@/lib/auth";
import { addStudentToSection, findSectionByCode } from "@/lib/groups";
import { ApiError } from "@/lib/mutate";
import type { EduMasterDatabase, ID, Student, Teacher, UserAccount, UserRole } from "@/types/edumaster";
import { isTeacherRole } from "@/lib/roles";
import { isUniversityEmail } from "@/lib/universityDomain";

export const OAUTH_NONCE_COOKIE = "edumaster_oauth";
const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo";
const STATE_TTL_MS = 10 * 60_000;

export class GoogleAuthError extends Error {
  constructor(
    message: string,
    readonly code: "exchange_failed" | "profile_failed" | "unverified" | "domain_not_allowed" | "disabled" | "conflict",
  ) {
    super(message);
  }
}

/* ───────────────────── الإعداد ───────────────────── */

export function googleLoginConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

let fetchImpl: typeof fetch | null = null;

/** للاختبارات: يحقن بديلاً لـ fetch (لا يُستخدم في الإنتاج). */
export function setGoogleAuthFetch(replacement: typeof fetch | null): void {
  fetchImpl = replacement;
}

function doFetch(input: string, init?: RequestInit): Promise<Response> {
  return (fetchImpl ?? fetch)(input, init);
}

/** عنوان العودة المسجَّل في Google Cloud Console (GOOGLE_AUTH_REDIRECT_URI يتجاوز المشتق من الطلب). */
export function googleRedirectUri(request: Request): string {
  const configured = process.env.GOOGLE_AUTH_REDIRECT_URI?.trim();
  if (configured) return configured;
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host") || "localhost:3000";
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = forwardedProto || (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}/api/auth/google/callback`;
}

/* ───────────────────── الحالة الموقَّعة ───────────────────── */

export interface LoginStatePayload {
  /** بذرة عشوائية تُقارن بملف الارتباط. */
  n: string;
  t: number;
  /** مسار الوجهة بعد الدخول (داخلي فقط). */
  nx: string | null;
  /** كود دعوة اختياري. */
  iv: string | null;
}

function sign(body: string): string {
  return createHmac("sha256", deriveSecret("google-login-state")).update(body).digest("base64url");
}

/**
 * يقبل مساراً داخلياً نسبياً فقط؛ وإلا null (حماية من Open Redirect).
 * يُرفض: ما لا يبدأ بـ «/»، و«//» و«/\\» (مضيف مقنّع)، وأي محرف تحكم (تبويب/سطر جديد تحذفها المتصفحات فتُنتج «//»)،
 * وأي شرطة معكوسة، وكل ما يحلّله URL إلى أصل آخر، ومسارات /api/ و/login.
 */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return null;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f || value[index] === "\\") return null;
  }
  try {
    const parsed = new URL(value, "http://edumaster.invalid");
    if (parsed.origin !== "http://edumaster.invalid") return null;
  } catch {
    return null;
  }
  if (value.startsWith("/api/") || value.startsWith("/login")) return null;
  return value.slice(0, 300);
}

export function createLoginState(options: { next: string | null; invite: string | null }, now: number = Date.now()): { state: string; nonce: string } {
  const nonce = randomBytes(16).toString("hex");
  const payload: LoginStatePayload = { n: nonce, t: now, nx: safeNextPath(options.next), iv: options.invite?.trim().slice(0, 40) || null };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return { state: `${body}.${sign(body)}`, nonce };
}

export function verifyLoginState(state: string, cookieNonce: string | null | undefined, now: number = Date.now()): LoginStatePayload | null {
  if (!cookieNonce) return null;
  const [body, signature, extra] = state.split(".");
  if (!body || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<LoginStatePayload>;
    if (typeof payload.n !== "string" || typeof payload.t !== "number") return null;
    if (now - payload.t < 0 || now - payload.t > STATE_TTL_MS) return null;
    const a = Buffer.from(payload.n);
    const b = Buffer.from(cookieNonce);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return {
      n: payload.n,
      t: payload.t,
      nx: typeof payload.nx === "string" ? safeNextPath(payload.nx) : null,
      iv: typeof payload.iv === "string" ? payload.iv : null,
    };
  } catch {
    return null;
  }
}

export function buildGoogleAuthUrl(request: Request, state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID?.trim() ?? "",
    redirect_uri: googleRedirectUri(request),
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });
  const domains = allowedDomains();
  if (domains.length === 1) params.set("hd", domains[0] as string);
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

/* ───────────────────── الملف الشخصي من Google ───────────────────── */

export interface GoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

export async function fetchGoogleProfile(code: string, redirectUri: string): Promise<GoogleProfile> {
  const tokenResponse = await doFetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID?.trim() ?? "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "",
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }).toString(),
  });
  const token = (await tokenResponse.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (!tokenResponse.ok || !token.access_token) {
    throw new GoogleAuthError(`رفض Google تبديل الشفرة: ${token.error ?? tokenResponse.status}`, "exchange_failed");
  }
  const infoResponse = await doFetch(USERINFO_ENDPOINT, { headers: { Authorization: `Bearer ${token.access_token}` } });
  const info = (await infoResponse.json().catch(() => ({}))) as { sub?: unknown; email?: unknown; email_verified?: unknown; name?: unknown };
  if (!infoResponse.ok || typeof info.sub !== "string" || typeof info.email !== "string") {
    throw new GoogleAuthError("تعذّر قراءة بيانات حساب Google", "profile_failed");
  }
  const email = normalizeEmail(info.email);
  return {
    sub: info.sub,
    email,
    emailVerified: info.email_verified === true || info.email_verified === "true",
    name: typeof info.name === "string" && info.name.trim() ? info.name.trim().replace(/\s+/g, " ").slice(0, 80) : email.split("@")[0] ?? email,
  };
}

/* ───────────────────── الأدوار والنطاقات المسموحة ───────────────────── */

function parseList(value: string | undefined): string[] {
  return (value ?? "")
    .split(/[,\s;]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function emailListed(email: string, list: string[]): boolean {
  const domain = email.slice(email.lastIndexOf("@"));
  return list.some((entry) => (entry.startsWith("@") ? entry === domain : entry === email));
}

function allowedDomains(): string[] {
  return parseList(process.env.EDUMASTER_ALLOWED_EMAIL_DOMAINS).map((domain) => domain.replace(/^@/, ""));
}

export { isUniversityEmail, universityDomain } from "@/lib/universityDomain";

/**
 * الدور الذي يُمنح لحساب جديد بهذا البريد:
 *  - EDUMASTER_QA_EMAILS ← ضمان الجودة، EDUMASTER_DEPT_HEAD_EMAILS ← رئيس القسم،
 *  - EDUMASTER_INSTRUCTOR_EMAILS أو نطاق الجامعة نفسه (EDUMASTER_UNIVERSITY_DOMAIN) ← مدرس،
 *  - أي نطاق آخر ← طالب.
 */
export function roleForNewEmail(email: string): UserRole {
  const lower = email.toLowerCase();
  if (emailListed(lower, parseList(process.env.EDUMASTER_QA_EMAILS))) return "qa_admin";
  if (emailListed(lower, parseList(process.env.EDUMASTER_DEPT_HEAD_EMAILS))) return "dept_head";
  if (emailListed(lower, parseList(process.env.EDUMASTER_INSTRUCTOR_EMAILS))) return "instructor";
  if (isUniversityEmail(lower)) return "instructor";
  return "student";
}

/** هل البريد مُدرج مسبقاً في EDUMASTER_DEPT_HEAD_EMAILS؟ */
export function isListedDeptHead(email: string): boolean {
  return emailListed(email.toLowerCase(), parseList(process.env.EDUMASTER_DEPT_HEAD_EMAILS));
}

function domainAllowed(email: string): boolean {
  const domains = allowedDomains();
  if (domains.length === 0) return true;
  if (
    emailListed(email, parseList(process.env.EDUMASTER_QA_EMAILS)) ||
    emailListed(email, parseList(process.env.EDUMASTER_DEPT_HEAD_EMAILS)) ||
    emailListed(email, parseList(process.env.EDUMASTER_INSTRUCTOR_EMAILS)) ||
    isUniversityEmail(email)
  ) return true;
  return domains.includes(email.slice(email.lastIndexOf("@") + 1));
}

/* ───────────────────── إيجاد الحساب أو إنشاؤه ───────────────────── */

export interface GoogleSignInResult {
  user: UserAccount;
  created: boolean;
  /** نتيجة الانضمام لمجموعة إن قُدِّم كود: اسم المجموعة عند النجاح، أو سبب الفشل. */
  join: { ok: true; groupName: string; alreadyMember: boolean } | { ok: false; reason: string; code: string } | null;
}

function newId(prefix: string): string {
  return `${prefix}-${randomBytes(5).toString("hex")}`;
}

function defaultDepartmentId(db: EduMasterDatabase): ID {
  const configured = process.env.EDUMASTER_DEFAULT_DEPARTMENT?.trim();
  if (configured && db.departments.some((department) => department.id === configured)) return configured;
  const first = db.departments[0];
  if (!first) throw new GoogleAuthError("لا توجد أقسام في قاعدة البيانات لإسناد الحساب إليها", "conflict");
  return first.id;
}

function shortNameOf(name: string): string {
  return name.split(" ").slice(0, 2).join(" ");
}

/** يعمل على نسخة قابلة للتعديل (draft) داخل `guardedUpdate`/`updateDatabase`. */
export function signInWithGoogleProfile(
  draft: EduMasterDatabase,
  profile: GoogleProfile,
  options: { invite: string | null; now?: Date },
): GoogleSignInResult {
  const now = (options.now ?? new Date()).toISOString();
  if (!profile.emailVerified) throw new GoogleAuthError("بريد Google غير موثَّق", "unverified");
  if (!domainAllowed(profile.email)) throw new GoogleAuthError("نطاق هذا البريد غير مسموح بالدخول", "domain_not_allowed");

  if (draft.users.some((user) => user.demo && user.email === profile.email)) {
    /* بريد محجوز لحساب عرض تجريبي: لا يُطابَق به ولا يُنشأ حساب مكرّر البريد. */
    throw new GoogleAuthError("هذا البريد محجوز لحساب تجريبي", "conflict");
  }
  const bySub = draft.users.find((user) => user.googleSub === profile.sub && !user.demo);
  const byEmail = draft.users.find((user) => user.email === profile.email && !user.demo);
  if (!bySub && byEmail?.googleSub && byEmail.googleSub !== profile.sub) {
    throw new GoogleAuthError("هذا البريد مرتبط بحساب Google آخر", "conflict");
  }
  let user = bySub ?? byEmail ?? null;
  let created = false;

  if (user) {
    if (user.disabled) throw new GoogleAuthError("هذا الحساب معطَّل", "disabled");
    if (!user.googleSub) user.googleSub = profile.sub;
    /* ترقية مسبقة: مدرس موجود ببريد مُدرج في EDUMASTER_DEPT_HEAD_EMAILS يصير رئيس قسم عند دخوله. */
    if (user.role === "instructor" && isListedDeptHead(profile.email)) user.role = "dept_head";
    user.lastLoginAt = now;
  } else {
    user = createGoogleAccount(draft, profile, now);
    created = true;
  }

  let join: GoogleSignInResult["join"] = null;
  if (options.invite && user.role === "student" && user.studentId) {
    const student = draft.students.find((item) => item.id === user?.studentId);
    const section = findSectionByCode(draft, options.invite);
    if (!section || !student) {
      join = { ok: false, reason: "كود الانضمام غير صحيح", code: "invalid_code" };
    } else {
      try {
        const outcome = addStudentToSection(draft, student, section);
        join = { ok: true, groupName: section.name?.trim() || section.code, alreadyMember: outcome.alreadyMember };
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        const code = (error.details as { code?: string } | undefined)?.code ?? "join_failed";
        join = { ok: false, reason: error.message, code };
      }
    }
  }
  return { user: structuredClone(user), created, join };
}

function createGoogleAccount(draft: EduMasterDatabase, profile: GoogleProfile, now: string): UserAccount {
  const role = roleForNewEmail(profile.email);
  const account: UserAccount = {
    id: newId("usr"),
    role,
    email: profile.email,
    studentNumber: null,
    displayName: profile.name,
    studentId: null,
    teacherId: null,
    departmentId: null,
    passwordHash: "",
    googleSub: profile.sub,
    demo: false,
    disabled: false,
    createdAt: now,
    lastLoginAt: now,
  };

  if (role === "student") {
    /* سجل طالب بلا حساب ببريد Google نفسه (مستورد من Classroom مثلاً) يُسلَّم له بدل إنشاء سجل مكرّر. */
    const claimable = draft.students.find(
      (student) => student.email.toLowerCase() === profile.email && !draft.users.some((existing) => existing.studentId === student.id),
    );
    let student: Student;
    if (claimable) {
      student = claimable;
    } else {
      student = {
        id: newId("stu"),
        name: profile.name,
        email: profile.email,
        studentNumber: "",
        sectionIds: [],
        enrolledAt: now,
        learnerProfile: "developing",
      };
      draft.students.push(student);
    }
    account.studentId = student.id;
    account.studentNumber = student.studentNumber || null;
    account.displayName = student.name || profile.name;
  } else if (isTeacherRole(role)) {
    const linked = draft.teachers.find(
      (teacher) => teacher.email.toLowerCase() === profile.email && !draft.users.some((existing) => existing.teacherId === teacher.id && !existing.demo),
    );
    let teacher: Teacher;
    if (linked) {
      teacher = linked;
    } else {
      teacher = {
        id: newId("tch"),
        name: profile.name,
        shortName: shortNameOf(profile.name),
        title: role === "dept_head" ? "رئيس القسم" : "مدرس",
        email: profile.email,
        phone: "",
        departmentId: defaultDepartmentId(draft),
      };
      draft.teachers.push(teacher);
    }
    account.teacherId = teacher.id;
    account.departmentId = teacher.departmentId;
  } else {
    account.departmentId = defaultDepartmentId(draft);
  }
  draft.users.push(account);
  return account;
}
