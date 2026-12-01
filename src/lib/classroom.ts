/**
 * تكامل Google Classroom.
 *  - وضع Google الحقيقي: يُفعَّل تلقائياً عند وجود GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET (OAuth 2.0 بتفويض الشفرة،
 *    رموز مشفّرة AES-256-GCM في القاعدة، وقراءة المساقات والقوائم ومواد المحاضرات عبر Classroom REST API).
 *  - وضع الجسر التفاعلي: بلا مفاتيح، كتالوج ثابت يحاكي Classroom لتجربة الاستيراد كاملة.
 * كلا الوضعين يمرّان بالمسار نفسه: قائمة مساقات ← استيراد طلبة أو مسودة محاضرة ← سجل مزامنة.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { BRIDGE_COURSES, bridgeCourse } from "@/data/classroomBridge";
import { deriveSecret } from "@/lib/auth";
import { scrubSecrets } from "@/lib/errorSafety";
import { openSecret, sealSecret } from "@/lib/secretBox";
import type {
  ClassroomLink,
  ClassroomProviderKind,
  ClassroomSyncLog,
  EduMasterDatabase,
  ID,
  Student,
} from "@/types/edumaster";

/* ───────────────────── الأنواع ───────────────────── */

export interface ClassroomCourse {
  id: string;
  name: string;
  section: string;
  ownerName: string;
  studentCount: number | null;
  materialCount: number | null;
  suggestedCourseId: ID | null;
}

export interface ClassroomStudent {
  externalId: string;
  name: string;
  email: string;
}

export interface ClassroomMaterial {
  id: string;
  title: string;
  description: string;
  pages: string[];
  updatedAt: string;
}

export interface ClassroomProvider {
  kind: ClassroomProviderKind;
  listCourses(): Promise<ClassroomCourse[]>;
  listStudents(courseId: string): Promise<ClassroomStudent[]>;
  listMaterials(courseId: string): Promise<ClassroomMaterial[]>;
}

export class ClassroomError extends Error {
  constructor(
    message: string,
    readonly status: number = 502,
  ) {
    super(message);
  }
}

/* ───────────────────── الإعداد ───────────────────── */

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/classroom.courses.readonly",
  "https://www.googleapis.com/auth/classroom.rosters.readonly",
  "https://www.googleapis.com/auth/classroom.profile.emails",
  "https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly",
] as const;

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const API_BASE = "https://classroom.googleapis.com/v1";

export function googleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

/**
 * google: ربط حقيقي بمفاتيح Google. bridge: كتالوج تجريبي ثابت — لا يعمل إلا في وضع التجريب الصريح (EDUMASTER_SEED=demo).
 * off: لا مفاتيح ولا تجريب ⇒ التكامل غير مفعّل ولا تُعرض أي مساقات وهمية.
 */
export function classroomMode(): ClassroomProviderKind | "off" {
  if (googleConfigured()) return "google";
  return process.env.EDUMASTER_SEED?.trim().toLowerCase() === "demo" ? "bridge" : "off";
}

let fetchImpl: typeof fetch | null = null;

/** للاختبارات: يحقن بديلاً لـ fetch (لا يُستخدم في الإنتاج). */
export function setClassroomFetch(replacement: typeof fetch | null): void {
  fetchImpl = replacement;
}

function doFetch(input: string, init?: RequestInit): Promise<Response> {
  return (fetchImpl ?? fetch)(input, init);
}

export function redirectUriFor(request: Request): string {
  const configured = process.env.GOOGLE_REDIRECT_URI?.trim();
  if (configured) return configured;
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host") || "localhost:3000";
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = forwardedProto || (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}/api/integrations/classroom/callback`;
}

/* ───────────────────── حالة OAuth الموقَّعة ───────────────────── */

const STATE_TTL_MS = 10 * 60_000;

function stateSignature(body: string): string {
  return createHmac("sha256", deriveSecret("classroom-oauth-state")).update(body).digest("base64url");
}

export function createOAuthState(userId: ID, now: number = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ u: userId, t: now, n: randomBytes(8).toString("hex") })).toString("base64url");
  return `${body}.${stateSignature(body)}`;
}

export function verifyOAuthState(state: string, userId: ID, now: number = Date.now()): boolean {
  const [body, signature] = state.split(".");
  if (!body || !signature) return false;
  const expected = stateSignature(body);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { u?: string; t?: number };
    return parsed.u === userId && typeof parsed.t === "number" && now - parsed.t >= 0 && now - parsed.t <= STATE_TTL_MS;
  } catch {
    return false;
  }
}

export function buildAuthUrl(request: Request, userId: ID): string {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID?.trim() ?? "",
    redirect_uri: redirectUriFor(request),
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: createOAuthState(userId),
  });
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

/* ───────────────────── الرموز ───────────────────── */

interface StoredTokens {
  access: string;
  refresh: string;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  id_token?: string;
  error?: string;
  error_description?: string;
}

async function postToken(form: Record<string, string>): Promise<TokenResponse> {
  const response = await doFetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });
  const body = (await response.json().catch(() => ({}))) as TokenResponse;
  if (!response.ok || !body.access_token) {
    throw new ClassroomError(`رفض Google طلب الرمز: ${scrubSecrets(String(body.error_description ?? body.error ?? response.status)).slice(0, 160)}`, 502);
  }
  return body;
}

function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  const payload = idToken.split(".")[1];
  if (!payload) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { email?: unknown };
    return typeof parsed.email === "string" ? parsed.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

export async function exchangeCode(code: string, redirectUri: string, now: Date = new Date()): Promise<Pick<ClassroomLink, "googleEmail" | "tokenCipher" | "scope" | "accessExpiresAt">> {
  const token = await postToken({
    code,
    client_id: process.env.GOOGLE_CLIENT_ID?.trim() ?? "",
    client_secret: process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "",
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });
  if (!token.refresh_token) {
    throw new ClassroomError("لم يُرجع Google رمز تحديث؛ أعد الربط واقبل كل الأذونات", 502);
  }
  const stored: StoredTokens = { access: token.access_token as string, refresh: token.refresh_token };
  return {
    googleEmail: emailFromIdToken(token.id_token),
    tokenCipher: sealSecret(JSON.stringify(stored)),
    scope: GOOGLE_SCOPES.join(" "),
    accessExpiresAt: new Date(now.getTime() + (token.expires_in ?? 3600) * 1000).toISOString(),
  };
}

/** يعيد رمز وصول صالحاً (يجدّده إن قارب الانتهاء) ويعيد الحقول المحدَّثة للحفظ. */
export async function accessTokenFor(
  link: ClassroomLink,
  now: Date = new Date(),
): Promise<{ accessToken: string; update: Pick<ClassroomLink, "tokenCipher" | "accessExpiresAt"> | null }> {
  const opened = openSecret(link.tokenCipher);
  if (!opened) throw new ClassroomError("تعذّر فك رموز الربط (تغيّر سر الجلسة)؛ أعد ربط حساب Google", 409);
  const stored = JSON.parse(opened) as StoredTokens;
  if (new Date(link.accessExpiresAt).getTime() - now.getTime() > 60_000) {
    return { accessToken: stored.access, update: null };
  }
  const token = await postToken({
    refresh_token: stored.refresh,
    client_id: process.env.GOOGLE_CLIENT_ID?.trim() ?? "",
    client_secret: process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "",
    grant_type: "refresh_token",
  });
  const next: StoredTokens = { access: token.access_token as string, refresh: token.refresh_token ?? stored.refresh };
  return {
    accessToken: next.access,
    update: {
      tokenCipher: sealSecret(JSON.stringify(next)),
      accessExpiresAt: new Date(now.getTime() + (token.expires_in ?? 3600) * 1000).toISOString(),
    },
  };
}

/* ───────────────────── مزوّد Google ───────────────────── */

interface GoogleCourse {
  id?: string;
  name?: string;
  section?: string;
  ownerId?: string;
}

interface GoogleStudentRow {
  userId?: string;
  profile?: { id?: string; name?: { fullName?: string }; emailAddress?: string };
}

interface GoogleMaterial {
  id?: string;
  title?: string;
  description?: string;
  updateTime?: string;
}

const PAGE_CHARS = 1800;

/** يقسّم نص الوصف إلى صفحات بحدود فقرات (كل صفحة ≤ ~1800 حرف). */
export function paginateText(title: string, text: string): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  const full = `# ${title}\n\n${clean}`;
  const pages: string[] = [];
  let current = "";
  for (const paragraph of full.split(/\n{2,}/)) {
    if (current.length > 0 && current.length + paragraph.length + 2 > PAGE_CHARS) {
      pages.push(current.trim());
      current = "";
    }
    current += `${current ? "\n\n" : ""}${paragraph}`;
  }
  if (current.trim().length > 0) pages.push(current.trim());
  return pages;
}

async function googleGet<T>(accessToken: string, path: string): Promise<T> {
  const response = await doFetch(`${API_BASE}${path}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (response.status === 401 || response.status === 403) {
    throw new ClassroomError("رفض Google الطلب: صلاحيات غير كافية أو انتهى الربط. أعد ربط حساب Google.", 403);
  }
  if (!response.ok) throw new ClassroomError(`خطأ من Google Classroom (${response.status})`, 502);
  return (await response.json()) as T;
}

export function googleProvider(accessToken: string): ClassroomProvider {
  return {
    kind: "google",
    async listCourses() {
      const data = await googleGet<{ courses?: GoogleCourse[] }>(accessToken, "/courses?teacherId=me&courseStates=ACTIVE&pageSize=50");
      return (data.courses ?? [])
        .filter((course): course is GoogleCourse & { id: string } => typeof course.id === "string")
        .map((course) => ({
          id: course.id,
          name: course.name ?? course.id,
          section: course.section ?? "",
          ownerName: "",
          studentCount: null,
          materialCount: null,
          suggestedCourseId: null,
        }));
    },
    async listStudents(courseId) {
      const data = await googleGet<{ students?: GoogleStudentRow[] }>(accessToken, `/courses/${encodeURIComponent(courseId)}/students?pageSize=200`);
      return (data.students ?? []).flatMap((row) => {
        const id = row.userId ?? row.profile?.id;
        if (!id) return [];
        return [{ externalId: `g-${id}`, name: row.profile?.name?.fullName ?? "", email: (row.profile?.emailAddress ?? "").toLowerCase() }];
      });
    },
    async listMaterials(courseId) {
      const data = await googleGet<{ courseWorkMaterial?: GoogleMaterial[] }>(accessToken, `/courses/${encodeURIComponent(courseId)}/courseWorkMaterials?pageSize=50`);
      return (data.courseWorkMaterial ?? []).flatMap((item) => {
        if (!item.id || !item.title) return [];
        const description = item.description?.trim() ?? "";
        return [
          {
            id: item.id,
            title: item.title,
            description: description.slice(0, 160),
            pages: description.length > 0 ? paginateText(item.title, description) : [],
            updatedAt: item.updateTime ?? new Date(0).toISOString(),
          },
        ];
      });
    },
  };
}

/* ───────────────────── مزوّد الجسر ───────────────────── */

export function bridgeProvider(): ClassroomProvider {
  return {
    kind: "bridge",
    async listCourses() {
      return BRIDGE_COURSES.map((course) => ({
        id: course.id,
        name: course.name,
        section: course.section,
        ownerName: course.ownerName,
        studentCount: course.students.length,
        materialCount: course.materials.length,
        suggestedCourseId: course.suggestedCourseId,
      }));
    },
    async listStudents(courseId) {
      const course = bridgeCourse(courseId);
      if (!course) throw new ClassroomError("مساق Classroom غير موجود", 404);
      return course.students.map((item) => ({ ...item }));
    },
    async listMaterials(courseId) {
      const course = bridgeCourse(courseId);
      if (!course) throw new ClassroomError("مساق Classroom غير موجود", 404);
      return course.materials.map((item) => ({ ...item, pages: [...item.pages] }));
    },
  };
}

/* ───────────────────── استيراد الطلبة ───────────────────── */

export interface StudentImportResult {
  created: number;
  matched: number;
  skipped: number;
  notes: string[];
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 8);
}

/**
 * يضيف طلبة Classroom إلى شعبة: يطابق الموجود (بالبريد أو المعرّف الخارجي) بدل تكراره،
 * ويتجاوز من بلا بريد صالح أو إذا امتلأت السعة. الطلبة الجدد بلا حسابات دخول:
 * يطالبون بسجلهم عند التسجيل بالبريد نفسه.
 */
export function importStudentsInto(
  draft: EduMasterDatabase,
  sectionId: ID,
  incoming: readonly ClassroomStudent[],
  now: Date,
): StudentImportResult {
  const section = draft.sections.find((item) => item.id === sectionId);
  if (!section) throw new ClassroomError("الشعبة غير موجودة", 404);
  const result: StudentImportResult = { created: 0, matched: 0, skipped: 0, notes: [] };
  const seenInBatch = new Set<string>();

  for (const row of incoming) {
    const email = row.email.trim().toLowerCase();
    const name = row.name.trim().replace(/\s+/g, " ");
    if (!EMAIL_PATTERN.test(email) || email.length > 120 || name.length < 2) {
      result.skipped += 1;
      result.notes.push(`تُجوهل «${name || row.externalId}»: بريد أو اسم غير صالح`);
      continue;
    }
    if (seenInBatch.has(email)) {
      result.skipped += 1;
      continue;
    }
    seenInBatch.add(email);

    const existing = draft.students.find(
      (student) => student.email.toLowerCase() === email || (student.externalId !== undefined && student.externalId === row.externalId),
    );
    if (existing) {
      result.matched += 1;
      if (!section.studentIds.includes(existing.id)) {
        if (section.studentIds.length >= section.capacity) {
          result.skipped += 1;
          result.matched -= 1;
          result.notes.push(`الشعبة ممتلئة: لم يُضَف «${existing.name}»`);
          continue;
        }
        section.studentIds.push(existing.id);
        existing.sectionIds = [...existing.sectionIds, section.id];
      }
      continue;
    }

    if (section.studentIds.length >= section.capacity) {
      result.skipped += 1;
      result.notes.push(`الشعبة ممتلئة: لم يُضَف «${name}»`);
      continue;
    }
    let id = `stu-cls-${shortHash(email)}`;
    while (draft.students.some((student) => student.id === id)) id = `${id}x`;
    let studentNumber = `CLS-${shortHash(`${email}:${row.externalId}`).toUpperCase()}`;
    while (draft.students.some((student) => student.studentNumber === studentNumber)) studentNumber = `${studentNumber}X`;

    const created: Student = {
      id,
      name,
      email,
      studentNumber,
      sectionIds: [section.id],
      enrolledAt: now.toISOString(),
      learnerProfile: "developing",
      source: "classroom",
      externalId: row.externalId,
    };
    draft.students.push(created);
    section.studentIds.push(created.id);
    result.created += 1;
  }
  return result;
}

/* ───────────────────── سجل المزامنة ───────────────────── */

export function lastSyncAt(logs: readonly ClassroomSyncLog[]): string | null {
  return logs.reduce<string | null>((latest, log) => (latest === null || log.at > latest ? log.at : latest), null);
}
