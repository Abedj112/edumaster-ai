/**
 * المصادقة والجلسات (مستقلة، بلا خدمات خارجية، على `node:crypto` فقط).
 *
 * - كلمات المرور: scrypt (N=16384, r=8, p=1) بملح عشوائي 16 بايت، والمقارنة بزمن ثابت.
 * - الجلسة: رمز موقَّع HMAC-SHA256 داخل ملف تعريف ارتباط `HttpOnly; SameSite=Lax` (وSecure عبر HTTPS).
 *   السر من EDUMASTER_SESSION_SECRET، وإلا يُولَّد ويُحفظ في مجلد البيانات (أو الذاكرة إن تعذّرت الكتابة).
 * - الأدوار: student | instructor | qa_admin. التحقق في كل مسار API على الخادم.
 * - رمز البرمجة (EDUMASTER_ADMIN_TOKEN) ما زال مدعوماً للوصول الخارجي: صلاحية كاملة مثل المدرس.
 * - حسابات العرض (demo) بلا كلمة مرور ولا تعمل إلا خارج الإنتاج (تطوير/اختبارات)؛ في الإنتاج مغلقة دائماً.
 */

import { avatarUrlFor } from "@/lib/avatarUrl";
import {
  createHash,
  createHmac,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { NextRequest, NextResponse } from "next/server";

import { ROLE_LABELS } from "@/lib/demoAccounts";
import { canActivateDeptHead, canRevertDeptHead } from "@/lib/deptHead";
import { isTeacherRole, roleAllowed } from "@/lib/roles";
import { fail } from "@/lib/http";
import { PERMISSION_LABELS, ROLE_PERMISSIONS } from "@/lib/permissions";
import { getDataDir, getDatabase } from "@/lib/db/storage";
import { BOOT_COOKIE, BOOT_COOKIE_MAX_AGE_S, tabGuardEnabled } from "@/lib/tabGuard";
import type { AuthUser } from "@/types/auth";
import type { EduMasterDatabase, UserAccount, UserRole } from "@/types/edumaster";


export const SESSION_COOKIE = "edumaster_session";

/* ════════════════════ أوضاع التشغيل ════════════════════ */

/**
 * هل الدخول بحسابات العرض متاح؟ لبيئة التطوير والاختبارات فقط (NODE_ENV != production).
 * في الإنتاج مغلق دائماً مهما كانت قيمة EDUMASTER_DEMO_MODE: لا واجهة ولا مسار ولا جلسة تجريبية.
 */
export function isDemoEnabled(): boolean {
  return process.env.NODE_ENV !== "production";
}

export function isTokenConfigured(): boolean {
  return Boolean(process.env.EDUMASTER_ADMIN_TOKEN?.trim());
}

function sessionTtlSeconds(user: UserAccount): number {
  const configured = Number(process.env.EDUMASTER_SESSION_TTL_HOURS);
  const hours = Number.isFinite(configured) && configured > 0 ? Math.min(configured, 24 * 30) : user.demo ? 8 : 24 * 7;
  return Math.round(hours * 3600);
}

/* ════════════════════ كلمات المرور (scrypt) ════════════════════ */

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

function deriveKey(password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password.normalize("NFKC"), salt, SCRYPT_KEYLEN, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM });
  return ["scrypt", SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString("base64url"), key.toString("base64url")].join("$");
}

let dummyHashPromise: Promise<string> | null = null;

/** تجزئة وهمية للمقارنة عند غياب الحساب، فلا يختلف زمن الرد (منع تعداد الحسابات). */
function dummyHash(): Promise<string> {
  dummyHashPromise ??= hashPassword(randomBytes(12).toString("hex"));
  return dummyHashPromise;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, nRaw, rRaw, pRaw, saltRaw, hashRaw] = parts as [string, string, string, string, string, string];
  const n = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p) || n < 1024 || n > 1 << 20) return false;
  try {
    const salt = Buffer.from(saltRaw, "base64url");
    const expected = Buffer.from(hashRaw, "base64url");
    if (salt.length < 8 || expected.length !== SCRYPT_KEYLEN) return false;
    const actual = await deriveKey(password, salt, { N: n, r, p, maxmem: SCRYPT_MAXMEM });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** يتحقق من كلمة المرور مقابل حساب (أو يهدر زمناً مماثلاً إن لم يوجد حساب صالح). */
export async function checkCredentials(user: UserAccount | null, password: string): Promise<boolean> {
  if (!user || user.demo || user.disabled || user.passwordHash === "") {
    await verifyPassword(password, await dummyHash());
    return false;
  }
  return verifyPassword(password, user.passwordHash);
}

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** يعيد رسالة الخطأ أو null إن كانت كلمة المرور مقبولة. */
export function validatePassword(password: unknown, context: { email?: string; studentNumber?: string } = {}): string | null {
  if (typeof password !== "string") return "كلمة المرور مطلوبة";
  if (password.length < PASSWORD_MIN) return `كلمة المرور قصيرة: ${PASSWORD_MIN} أحرف على الأقل`;
  if (password.length > PASSWORD_MAX) return `كلمة المرور طويلة: ${PASSWORD_MAX} حرفاً كحد أقصى`;
  if (!/\p{L}/u.test(password) || !/\p{N}/u.test(password)) return "كلمة المرور يجب أن تحوي حرفاً ورقماً على الأقل";
  const lowered = password.toLowerCase();
  if (context.email && lowered === context.email.toLowerCase()) return "كلمة المرور لا يجوز أن تطابق البريد";
  if (context.studentNumber && password === context.studentNumber) return "كلمة المرور لا يجوز أن تطابق الرقم الجامعي";
  return null;
}

/* ════════════════════ رموز الجلسة (HMAC-SHA256) ════════════════════ */

let secretCache: Buffer | null = null;

import { isPlaceholderSecret } from "@/lib/secretCheck";
export { isPlaceholderSecret };

function sessionSecret(): Buffer {
  if (secretCache) return secretCache;
  const fromEnv = process.env.EDUMASTER_SESSION_SECRET?.trim();
  if (fromEnv && isPlaceholderSecret(fromEnv)) {
    console.warn("[EduMaster] EDUMASTER_SESSION_SECRET قيمة نموذجية معروفة ⇒ تم تجاهلها وتوليد سر عشوائي. ولّد قيمة حقيقية: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"");
  } else if (fromEnv && fromEnv.length >= 16) {
    secretCache = Buffer.from(fromEnv, "utf8");
    return secretCache;
  }
  const memoryOnly = process.env.EDUMASTER_STORAGE?.trim().toLowerCase() === "memory";
  const file = path.join(getDataDir(), "session-secret");
  if (!memoryOnly) {
    try {
      const stored = fs.readFileSync(file, "utf8").trim();
      if (stored.length >= 32) {
        secretCache = Buffer.from(stored, "utf8");
        return secretCache;
      }
    } catch {
      /* لا ملف بعد */
    }
  }
  const generated = randomBytes(48).toString("hex");
  if (!memoryOnly) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, generated, { encoding: "utf8", mode: 0o600 });
    } catch {
      /* نظام ملفات للقراءة فقط: يبقى السر في الذاكرة (تنتهي الجلسات عند إعادة التشغيل) */
    }
  }
  secretCache = Buffer.from(generated, "utf8");
  return secretCache;
}

/** مفتاح مشتق لغرض محدد من سر الجلسة (للتوقيع/التشفير الداخلي دون كشف السر نفسه). */
export function deriveSecret(purpose: string): Buffer {
  return createHmac("sha256", sessionSecret()).update(`derive.${purpose}`).digest();
}

function sign(payloadB64: string): string {
  return createHmac("sha256", sessionSecret()).update(`v1.${payloadB64}`).digest("base64url");
}

/** بصمة قصيرة لتجزئة كلمة المرور: تغيّرها يُبطل الجلسات القديمة. */
function credentialVersion(user: UserAccount): string {
  return createHash("sha256").update(`pv:${user.passwordHash}:${user.disabled ? 1 : 0}`).digest("base64url").slice(0, 10);
}

interface SessionClaims {
  uid: string;
  role: UserRole;
  iat: number;
  exp: number;
  ver: string;
}

export function createSessionToken(user: UserAccount, now: number = Date.now()): { token: string; maxAge: number } {
  const maxAge = sessionTtlSeconds(user);
  const claims: SessionClaims = {
    uid: user.id,
    role: user.role,
    iat: Math.floor(now / 1000),
    exp: Math.floor(now / 1000) + maxAge,
    ver: credentialVersion(user),
  };
  const payload = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  return { token: `${payload}.${sign(payload)}`, maxAge };
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function verifySessionToken(token: string, now: number = Date.now()): SessionClaims | null {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  if (!safeEqual(signature, sign(payload))) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<SessionClaims>;
    if (typeof claims.uid !== "string" || typeof claims.role !== "string" || typeof claims.ver !== "string") return null;
    if (typeof claims.exp !== "number" || claims.exp * 1000 <= now) return null;
    return claims as SessionClaims;
  } catch {
    return null;
  }
}

/** يحوّل رمزاً إلى مستخدم صالح (موجود، غير معطّل، الدور والبصمة مطابقان) أو null. */
export async function userFromToken(token: string | null | undefined, db?: EduMasterDatabase): Promise<UserAccount | null> {
  if (!token) return null;
  const claims = verifySessionToken(token);
  if (!claims) return null;
  const database = db ?? (await getDatabase());
  const user = database.users.find((item) => item.id === claims.uid);
  if (!user || user.disabled || user.role !== claims.role) return null;
  if (user.demo && !isDemoEnabled()) return null;
  if (!safeEqual(claims.ver, credentialVersion(user))) return null;
  return user;
}

/* ════════════════════ ملف تعريف الارتباط ════════════════════ */

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return null;
}

function isLoopbackHost(host: string): boolean {
  const name = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  return name === "localhost" || name === "::1" || /^127\.\d+\.\d+\.\d+$/.test(name);
}

/**
 * ملف الارتباط Secure: دائماً خلف HTTPS، وفي الإنتاج يُفرض Secure لكل مضيف غير محلي (حتى لو أخفق الوكيل في تمرير x-forwarded-proto).
 * الاستثناء الوحيد: مضيف loopback للتجربة المحلية، أو ضبط EDUMASTER_INSECURE_COOKIES=1 صراحةً لنشر داخلي على HTTP.
 */
function isSecureRequest(request: Request): boolean {
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwarded === "https") return true;
  let protocol = "";
  let host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host") || "";
  try {
    const url = new URL(request.url);
    protocol = url.protocol;
    if (!host) host = url.host;
  } catch {
    /* عنوان غير صالح: نكتفي بالترويسات */
  }
  if (protocol === "https:" && !forwarded) return true;
  if (process.env.NODE_ENV === "production" && process.env.EDUMASTER_INSECURE_COOKIES !== "1") {
    return !isLoopbackHost(host);
  }
  return false;
}

export function setSessionCookie(response: NextResponse, request: Request, user: UserAccount): NextResponse {
  const { token, maxAge } = createSessionToken(user);
  const guard = tabGuardEnabled();
  const secure = isSecureRequest(request);
  /* مع حارس التبويب: كوكي جلسة المتصفح (يزول بإغلاقه)؛ انتهاء الصلاحية الفعلي مضمَّن في الرمز الموقَّع نفسه. */
  response.cookies.set({
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    ...(guard ? {} : { maxAge }),
  });
  if (guard) {
    /* علامة ولادة التبويب: تقرؤها الواجهة مرة واحدة بعد الدخول ثم تمسحها (انظر tabGuard.ts). */
    response.cookies.set({ name: BOOT_COOKIE, value: "1", httpOnly: false, sameSite: "lax", secure, path: "/", maxAge: BOOT_COOKIE_MAX_AGE_S });
  }
  return response;
}

export function clearSessionCookie(response: NextResponse, request: Request): NextResponse {
  const secure = isSecureRequest(request);
  response.cookies.set({
    name: SESSION_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });
  response.cookies.set({ name: BOOT_COOKIE, value: "", httpOnly: false, sameSite: "lax", secure, path: "/", maxAge: 0 });
  return response;
}

/* ════════════════════ هوية الطلب ════════════════════ */

export async function getSessionUser(request: Request, db?: EduMasterDatabase): Promise<UserAccount | null> {
  return userFromToken(readCookie(request, SESSION_COOKIE), db);
}

export function extractToken(request: NextRequest | Request): string {
  const header = request.headers.get("authorization");
  const bearer = header?.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  return bearer || request.headers.get("x-admin-token")?.trim() || "";
}

/** هل يحمل الطلب رمز البرمجة الصحيح؟ */
export function hasValidToken(request: NextRequest | Request): boolean {
  const expected = process.env.EDUMASTER_ADMIN_TOKEN?.trim() ?? "";
  if (!expected) return false;
  const provided = extractToken(request);
  return provided !== "" && safeEqual(provided, expected);
}

export type Principal = { kind: "user"; user: UserAccount } | { kind: "token" };

export async function resolvePrincipal(request: NextRequest | Request, db?: EduMasterDatabase): Promise<Principal | null> {
  if (hasValidToken(request)) return { kind: "token" };
  const user = await getSessionUser(request, db);
  return user ? { kind: "user", user } : null;
}

export type Guard = { ok: true; principal: Principal; db: EduMasterDatabase } | { ok: false; response: NextResponse };

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** الوضع الصارم لـ CSRF: يُفرض في الإنتاج دائماً، ويمكن تفعيله في أي بيئة بـ EDUMASTER_STRICT_CSRF=1 (يستعمله verify:security). */
function strictCsrf(): boolean {
  return process.env.NODE_ENV === "production" || process.env.EDUMASTER_STRICT_CSRF === "1";
}

function hostOf(value: string): string | null {
  try {
    return new URL(value).host;
  } catch {
    return null;
  }
}

/**
 * حماية CSRF للطلبات المعدِّلة المعتمدة على ملف الارتباط. ترتيب الفحص:
 *  1) Sec-Fetch-Site: cross-site مرفوض دائماً.
 *  2) Origin إن وُجد: يجب أن يطابق المضيف تماماً («null» ونطاقات أخرى ⇒ رفض).
 *  3) Referer إن غاب Origin: يجب أن يطابق المضيف.
 *  4) غياب Origin وReferer: يُقبل same-origin/none فقط؛ same-site (نطاق شقيق) مرفوض؛
 *     وبلا أي ترويسة (عميل غير متصفح) يُرفض في الوضع الصارم (الإنتاج) ويُقبل في التطوير والاختبارات.
 */
export function isSameOrigin(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site")?.toLowerCase() ?? "";
  if (site === "cross-site") return false;
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host");
  const origin = request.headers.get("origin");
  if (origin) return hostOf(origin) === host;
  const referer = request.headers.get("referer");
  if (referer) return hostOf(referer) === host;
  if (site === "same-origin" || site === "none") return true;
  if (site === "same-site") return false;
  return !strictCsrf();
}

/**
 * يتطلب هوية بأحد الأدوار. رمز البرمجة الصحيح يجتاز دائماً (وصول خارجي كامل).
 * 401 بلا هوية · 403 دور غير مسموح أو أصل مختلف.
 */
export async function requireRole(request: NextRequest | Request, roles: readonly UserRole[]): Promise<Guard> {
  const db = await getDatabase();
  const principal = await resolvePrincipal(request, db);
  if (!principal) {
    return { ok: false, response: fail(401, "سجّل الدخول للمتابعة", { code: "unauthenticated" }) };
  }
  if (principal.kind === "user") {
    if (!SAFE_METHODS.has(request.method.toUpperCase()) && !isSameOrigin(request)) {
      return { ok: false, response: fail(403, "طلب مرفوض: الأصل لا يطابق الموقع", { code: "csrf" }) };
    }
    if (!roleAllowed(principal.user.role, roles)) {
      return {
        ok: false,
        response: fail(403, `هذه العملية غير متاحة لدور «${ROLE_LABELS[principal.user.role]}»`, { code: "forbidden", role: principal.user.role }),
      };
    }
  }
  return { ok: true, principal, db };
}

/** أي مستخدم مسجَّل (أو رمز برمجة). */
export function requireAuth(request: NextRequest | Request): Promise<Guard> {
  return requireRole(request, ["student", "instructor", "dept_head", "qa_admin"]);
}

/* ════════════════════ صورة المستخدم للواجهة ════════════════════ */

export function toAuthUser(user: UserAccount, db: EduMasterDatabase): AuthUser {
  const sections =
    user.role === "student"
      ? db.sections.filter((section) => section.studentIds.includes(user.studentId ?? ""))
      : isTeacherRole(user.role)
        ? db.sections.filter((section) => section.teacherId === user.teacherId && !section.deletedAt)
        : [];
  const courseIds = isTeacherRole(user.role) ? [...new Set(sections.map((section) => section.courseId))] : [];
  return {
    id: user.id,
    role: user.role,
    roleLabel: ROLE_LABELS[user.role],
    displayName: user.displayName,
    email: user.email,
    studentNumber: user.studentNumber,
    studentId: user.studentId,
    teacherId: user.teacherId,
    departmentId: user.departmentId,
    demo: user.demo,
    avatarUrl: avatarUrlFor(user),
    permissions: ROLE_PERMISSIONS[user.role].map((code) => ({ code, label: PERMISSION_LABELS[code] })),
    sectionIds: sections.map((section) => section.id),
    courseIds,
    canActivateDeptHead: canActivateDeptHead(user),
    canRevertDeptHead: canRevertDeptHead(user),
  };
}

/* ════════════════════ تطبيع المعرّفات ════════════════════ */

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_INDIC = "۰۱۲۳۴۵۶۷۸۹";

/** يحوّل الأرقام العربية/الفارسية إلى لاتينية ويقصّ المسافات. */
export function normalizeDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_INDIC.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String(EASTERN_INDIC.indexOf(digit)))
    .trim();
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function findUserByIdentifier(db: EduMasterDatabase, identifierRaw: string): UserAccount | null {
  const identifier = normalizeDigits(identifierRaw);
  if (!identifier) return null;
  if (identifier.includes("@")) {
    const email = normalizeEmail(identifier);
    return db.users.find((user) => user.email === email) ?? null;
  }
  return db.users.find((user) => user.studentNumber === identifier) ?? null;
}
