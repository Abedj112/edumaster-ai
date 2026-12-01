/**
 * طبقة التخزين: قاعدة بيانات JSON ملفّية في `.data/db.json` مع احتياطي في الذاكرة.
 *
 * - الكتابة ذرّية (ملف مؤقت ثم rename) فلا يبقى ملف نصف مكتوب.
 * - كل العمليات تمر عبر طابور واحد داخل العملية (mutex) لمنع تداخل الكتابات.
 * - إذا كان الملف تالفاً أو بنسخة مخطط مختلفة يُنسخ احتياطياً ثم يُعاد توليده من seedData.
 * - إذا فشلت الكتابة على القرص (نظام ملفات للقراءة فقط كما في Vercel، أو صلاحيات،
 *   أو امتلاء) يتحول النظام تلقائياً إلى وضع الذاكرة ويستمر العمل دون أعطال؛
 *   وتظهر الحالة في /api/state (storage.mode = "memory").
 *   الذاكرة خاصة بالعملية الواحدة وتضيع عند إعادة تشغيلها.
 * - EDUMASTER_STORAGE=memory يفرض وضع الذاكرة منذ البداية (عروض تجريبية/اختبارات).
 * - مسار المجلد قابل للتخصيص عبر EDUMASTER_DATA_DIR.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

import { APP_VERSION, SCHEMA_VERSION } from "@/data/seedData";
import { createInitialDatabase } from "@/data/initialDatabase";
import { createSeedUsers } from "@/data/seedUsers";
import { analyzeKnowledgeGraph } from "@/lib/graph";
import { appendOnlyViolations } from "@/lib/appendOnly";
import { LEGACY_ANONYMOUS_NAME } from "@/lib/confidentialCheck";
import { validateDatabase } from "@/lib/integrity";
import { PgConflictError, PgStore, createPgClient, isPostgresConfigured, type SqlClient } from "@/lib/db/pgStore";
import { storageWarning } from "@/lib/db/policy";
import { publishDiff } from "@/lib/realtime";
import {
  COLLECTION_NAMES,
  type CollectionCount,
  type EduMasterDatabase,
  type StudentNotification,
  type SystemStatus,
  type TeacherMessage,
} from "@/types/edumaster";

const DATA_FILE_NAME = "db.json";

export function getDataDir(): string {
  const configured = process.env.EDUMASTER_DATA_DIR?.trim();
  return configured ? path.resolve(configured) : path.resolve(process.cwd(), ".data");
}

export function getDataFilePath(): string {
  return path.join(getDataDir(), DATA_FILE_NAME);
}

/* ════════════════════ حالة الوضع (ملف / ذاكرة) ════════════════════ */

type StorageMode = "file" | "memory" | "postgres";

interface StorageState {
  mode: StorageMode;
  fallbackReason: string | null;
  memory: EduMasterDatabase | null;
}

const state: StorageState = {
  mode: process.env.EDUMASTER_STORAGE?.trim().toLowerCase() === "memory" ? "memory" : isPostgresConfigured() ? "postgres" : "file",
  fallbackReason:
    process.env.EDUMASTER_STORAGE?.trim().toLowerCase() === "memory"
      ? "فُرض وضع الذاكرة عبر EDUMASTER_STORAGE=memory"
      : null,
  memory: null,
};

function describeError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code ? `${code}: ${error.message}` : error.message;
  }
  return String(error);
}

function switchToMemory(reason: string, database: EduMasterDatabase): void {
  if (state.mode !== "memory") {
    console.warn(`[edumaster] تعذّر التخزين على القرص، التحويل إلى وضع الذاكرة — ${reason}`);
  }
  state.mode = "memory";
  state.fallbackReason = reason;
  state.memory = database;
}

export function getStorageInfo(): { mode: StorageMode; persistent: boolean; fallbackReason: string | null; warning: string | null } {
  return {
    mode: state.mode,
    persistent: state.mode === "file" || state.mode === "postgres",
    fallbackReason: state.fallbackReason,
    warning: storageWarning(state.mode),
  };
}

/* ════════════════════ PostgreSQL ════════════════════ */

let pgStore: PgStore | null = null;

async function getPgStore(): Promise<PgStore> {
  if (!pgStore) pgStore = new PgStore(await createPgClient());
  return pgStore;
}

/** للاختبارات: حقن عميل SQL جاهز (PGlite) بدل الاتصال عبر DATABASE_URL. */
export async function useSqlClientForTests(client: SqlClient | null): Promise<void> {
  if (pgStore) await pgStore.close().catch(() => undefined);
  cache = null;
  pgStore = client ? new PgStore(client) : null;
  state.mode = client ? "postgres" : process.env.EDUMASTER_STORAGE?.trim().toLowerCase() === "memory" ? "memory" : "file";
  state.fallbackReason = null;
  state.memory = null;
}

/** مخزن PostgreSQL لحفظ الملفات الأصلية للمحاضرات (BYTEA)؛ null خارج وضع postgres (يُستعمل القرص هناك). */
export async function getPgStoreForFiles(): Promise<PgStore | null> {
  return state.mode === "postgres" ? getPgStore() : null;
}

/** مخزن PostgreSQL الحالي (null خارج وضع postgres) — لاختبارات RLS والأدوات. */
export function currentPgStore(): PgStore | null {
  return state.mode === "postgres" ? pgStore : null;
}

/** أول تشغيل على قاعدة فارغة: يستورد ملف db.json القديم إن وُجد وإلا يولّد بيانات الانطلاق. */
async function initialContent(): Promise<EduMasterDatabase> {
  try {
    const raw = await fs.readFile(getDataFilePath(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (isDatabaseShape(parsed)) return parsed;
    const migrated = migrateStored(parsed);
    if (migrated) return migrated;
  } catch {
    /* لا ملف قديم صالح */
  }
  return createInitialDatabase();
}

async function loadFromPg(): Promise<EduMasterDatabase> {
  const store = await getPgStore();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const loaded: unknown = await store.load();
    if (loaded) {
      if (isDatabaseShape(loaded)) return loaded;
      const migrated = migrateStored(loaded);
      if (!migrated) throw new Error("قاعدة PostgreSQL بنسخة مخطط غير مدعومة");
      await store.save(migrated, (loaded as { meta: { revision: number } }).meta.revision).catch((error: unknown) => {
        if (!(error instanceof PgConflictError)) throw error;
      });
      store.invalidate();
      continue;
    }
    const seeded = await initialContent();
    try {
      await store.save(seeded, null);
      return seeded;
    } catch (error) {
      if (!(error instanceof PgConflictError)) throw error;
      store.invalidate(); /* نسخة أخرى هيّأت القاعدة قبلنا؛ أعد القراءة. */
    }
  }
  throw new Error("تعذّر تهيئة قاعدة PostgreSQL بعد عدة محاولات");
}

/* ════════════════════ القفل الداخلي ════════════════════ */

let queue: Promise<unknown> = Promise.resolve();

function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/* ════════════════════ ذاكرة مؤقتة للقراءة ════════════════════ */

interface CacheEntry {
  database: EduMasterDatabase;
  mtimeMs: number;
}

let cache: CacheEntry | null = null;

/* ════════════════════ عمليات الملف ════════════════════ */

export function isDatabaseShape(value: unknown): value is EduMasterDatabase {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  const meta = candidate.meta as Record<string, unknown> | undefined;
  if (!meta || meta.schemaVersion !== SCHEMA_VERSION) return false;
  if (typeof meta.revision !== "number") return false;
  for (const name of COLLECTION_NAMES) {
    if (!Array.isArray(candidate[name])) return false;
  }
  if (!Array.isArray(candidate.users)) return false;
  if (!Array.isArray(candidate.notifications) || !Array.isArray(candidate.classroomSyncs) || !Array.isArray(candidate.classroomLinks)) return false;
  if (!Array.isArray(candidate.liveQuizzes) || !Array.isArray(candidate.attendance)) return false;
  if (!Array.isArray(candidate.anonQuestions) || !Array.isArray(candidate.messages)) return false;
  if (!Array.isArray(candidate.polls)) return false;
  if (!Array.isArray(candidate.attendanceSessions) || !Array.isArray(candidate.teacherPlans)) return false;
  if (!Array.isArray(candidate.confidentialMessages)) return false;
  if (!Array.isArray(candidate.assignments) || !Array.isArray(candidate.assignmentSubmissions)) return false;
  const qa = candidate.qa as Record<string, unknown> | undefined;
  return Boolean(qa && Array.isArray(qa.departments) && Array.isArray(qa.colleges));
}

/**
 * ترحيل القواعد القديمة دون فقد بياناتها:
 *  - المخطط 2 (قبل المصادقة) ← تُضاف حسابات العرض.
 *  - المخطط 3 (قبل المرحلة 6) ← تُضاف مصفوفات التنبيهات وسجل Classroom والروابط فارغة.
 *  - المخطط 4 (قبل الكويز المباشر والحضور) ← تُضاف مصفوفتا liveQuizzes وattendance فارغتين.
 *  - المخطط 5 (قبل الأسئلة المجهولة والرسائل) ← تُضاف مصفوفتا anonQuestions وmessages فارغتين.
 *  - المخطط 6 (قبل الاستطلاعات المباشرة) ← تُضاف مصفوفة polls فارغة.
 *  - المخطط 7 (قبل حضور QR وخطط المدرس وأرشفة المجموعات) ← تُضاف المصفوفتان فارغتين وتُحذف livePulses (نبض الفهم أُلغي).
 *  - المخطط 8 (قبل رئيس القسم والرسائل السرية) ← تُضاف مصفوفة confidentialMessages فارغة.
 * أي شكل آخر يرجع null (إعادة توليد من بيانات الانطلاق مع نسخة احتياطية للتالف).
 */
function hasCoreShape(value: unknown): value is Record<string, unknown> & { meta: Record<string, unknown> } {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  const meta = candidate.meta as Record<string, unknown> | undefined;
  if (!meta || typeof meta.revision !== "number") return false;
  for (const name of COLLECTION_NAMES) {
    if (!Array.isArray(candidate[name])) return false;
  }
  const qa = candidate.qa as Record<string, unknown> | undefined;
  return Boolean(qa && Array.isArray(qa.departments) && Array.isArray(qa.colleges));
}

export function migrateStored(value: unknown): EduMasterDatabase | null {
  if (!hasCoreShape(value)) return null;
  let version = value.meta.schemaVersion;
  if (version !== 2 && version !== 3 && version !== 4 && version !== 5 && version !== 6 && version !== 7 && version !== 8 && version !== 9 && version !== 10) return null;
  const migrated = { ...value } as Record<string, unknown>;
  migrated.meta = { ...value.meta };

  if (version === 2) {
    migrated.users = [];
    const interim = migrated as unknown as EduMasterDatabase;
    interim.users = createSeedUsers(interim, new Date(interim.meta.seededAt));
    version = 3;
  }
  if (version === 3) {
    if (!Array.isArray(migrated.users)) return null;
    migrated.notifications = [];
    migrated.classroomSyncs = [];
    migrated.classroomLinks = [];
    version = 4;
  }
  if (version === 4) {
    if (!Array.isArray(migrated.users) || !Array.isArray(migrated.notifications)) return null;
    migrated.liveQuizzes = [];
    migrated.attendance = [];
    version = 5;
  }
  if (version === 5) {
    if (!Array.isArray(migrated.users) || !Array.isArray(migrated.liveQuizzes) || !Array.isArray(migrated.attendance)) return null;
    migrated.anonQuestions = [];
    migrated.messages = [];
    version = 6;
  }
  if (version === 6) {
    /* المخطط 7: الاستطلاعات المباشرة. */
    if (!Array.isArray(migrated.anonQuestions) || !Array.isArray(migrated.messages)) return null;
    if (!Array.isArray(migrated.polls)) migrated.polls = [];
    version = 7;
  }
  if (version === 7) {
    /* المخطط 8: حضور QR وخطط المدرس؛ إلغاء نبض الفهم (يُحذف بالكامل ولا يُحتفظ به). */
    if (!Array.isArray(migrated.polls)) return null;
    if (!Array.isArray(migrated.attendanceSessions)) migrated.attendanceSessions = [];
    if (!Array.isArray(migrated.teacherPlans)) migrated.teacherPlans = [];
    delete migrated.livePulses;
    version = 8;
  }
  if (version === 8) {
    /* المخطط 9: دور رئيس القسم والرسائل السرية (مصفوفة فارغة؛ الحسابات الحالية لا تتغير أدوارها). */
    if (!Array.isArray(migrated.teacherPlans)) return null;
    if (!Array.isArray(migrated.confidentialMessages)) migrated.confidentialMessages = [];
    version = 9;
  }
  if (version === 9) {
    /* المخطط 10: إلغاء الإرسال المجهول في «اسأل بسرية». تُحذف الحقول isAnonymous وticketHash من كل رسالة؛ والرسائل القديمة
       المجهولة (بلا هوية أصلاً) تبقى في السجل الدائم باسم عام، ولا تعود هناك إيصالات متابعة. */
    if (!Array.isArray(migrated.confidentialMessages)) return null;
    migrated.confidentialMessages = (migrated.confidentialMessages as Array<Record<string, unknown>>).map((item) => {
      const { isAnonymous: _isAnonymous, ticketHash: _ticketHash, ...rest } = item;
      const studentName = typeof rest.studentName === "string" && rest.studentName.trim() ? rest.studentName : LEGACY_ANONYMOUS_NAME;
      return { ...rest, studentId: typeof rest.studentId === "string" ? rest.studentId : null, studentName, studentNumber: typeof rest.studentNumber === "string" ? rest.studentNumber : null };
    });
    version = 10;
  }
  if (version === 10) {
    /* المخطط 11: الواجبات وتسليماتها (مصفوفتان فارغتان؛ لا تتغير بيانات أخرى). */
    if (!Array.isArray(migrated.confidentialMessages)) return null;
    if (!Array.isArray(migrated.assignments)) migrated.assignments = [];
    if (!Array.isArray(migrated.assignmentSubmissions)) migrated.assignmentSubmissions = [];
    version = 11;
  }
  const result = migrated as unknown as EduMasterDatabase;
  result.meta = { ...result.meta, schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION };
  return result;
}

function serialize(database: EduMasterDatabase): string {
  return process.env.NODE_ENV === "production"
    ? JSON.stringify(database)
    : JSON.stringify(database, null, 2);
}

async function writeFileAtomic(database: EduMasterDatabase): Promise<void> {
  const file = getDataFilePath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(temporary, serialize(database), "utf8");
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  const stat = await fs.stat(file);
  cache = { database, mtimeMs: stat.mtimeMs };
}

/**
 * يحفظ القاعدة حيث أمكن: القرص أولاً، وإذا فشل (أي سبب) فالذاكرة.
 * لا يرمي أبداً بسبب فشل التخزين، حتى يعمل التطبيق في أي بيئة استضافة.
 */
const FILE_OP_TIMEOUT_MS = 8000;

/** يمنع تعليق التطبيق إذا علقت عملية قرص (نظام ملفات شبكي/غريب): تتحول إلى فشل فيرجع للذاكرة. */
function withTimeout<T>(task: Promise<T>, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`ETIMEDOUT: انتهت مهلة ${label}`)), FILE_OP_TIMEOUT_MS);
  });
  return Promise.race([task, timeout]).finally(() => clearTimeout(timer));
}

async function persist(database: EduMasterDatabase, previous?: EduMasterDatabase | null, options: { allowPurge?: boolean } = {}): Promise<void> {
  if (state.mode === "postgres") {
    /* لا رجوع صامت للذاكرة: فشل قاعدة البيانات يُعلَن خطأً بدل أن يبدو الحفظ ناجحاً. */
    await (await getPgStore()).save(database, previous ? previous.meta.revision : null, options);
    cache = null;
    return;
  }
  if (state.mode === "memory") {
    state.memory = database;
    return;
  }
  try {
    await withTimeout(writeFileAtomic(database), "كتابة القاعدة");
  } catch (error) {
    switchToMemory(describeError(error), database);
  }
}

async function backupBrokenFile(reason: string): Promise<void> {
  const file = getDataFilePath();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backup = path.join(getDataDir(), `db.${reason}.${stamp}.json`);
  try {
    await fs.rename(file, backup);
  } catch {
    /* الملف غير موجود أو لا يمكن نقله؛ يُستبدل ببساطة. */
  }
}

async function loadOrSeed(): Promise<EduMasterDatabase> {
  if (state.mode === "postgres") return loadFromPg();
  if (state.mode === "memory") {
    if (!state.memory) state.memory = createInitialDatabase();
    return state.memory;
  }

  const file = getDataFilePath();

  let stat;
  try {
    stat = await fs.stat(file);
  } catch {
    const seeded = createInitialDatabase();
    await persist(seeded);
    return seeded;
  }

  if (cache && cache.mtimeMs === stat.mtimeMs) return cache.database;

  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (isDatabaseShape(parsed)) {
      cache = { database: parsed, mtimeMs: stat.mtimeMs };
      return parsed;
    }
    const migrated = migrateStored(parsed);
    if (migrated) {
      await persist(migrated);
      return migrated;
    }
    await backupBrokenFile("schema-mismatch");
  } catch {
    await backupBrokenFile("corrupt");
  }

  const reseeded = createInitialDatabase();
  await persist(reseeded);
  return reseeded;
}

/* ════════════════════ الواجهة العامة ════════════════════ */

/**
 * تسخين خفيف: في وضع PostgreSQL ينفّذ SELECT 1 (يوقظ Neon ويجهّز اتصالاً في المجمّع)، وخارجه لا يفعل شيئاً.
 * لا يقرأ بيانات ولا يعيدها؛ تحميل لقطة القاعدة الكاملة يُترك للمستدعي (بعد الرد).
 */
export async function pingDatabase(): Promise<{ mode: StorageMode; ms: number }> {
  const started = Date.now();
  if (state.mode === "postgres") {
    const store = await getPgStore();
    await store.ping();
  }
  return { mode: state.mode, ms: Date.now() - started };
}

/** قراءة نسخة القاعدة (تُنشأ تلقائياً من بيانات الانطلاق عند أول تشغيل). */
export function getDatabase(): Promise<EduMasterDatabase> {
  return exclusive(loadOrSeed);
}

/**
 * تعديل القاعدة: تُمرَّر نسخة عميقة إلى `mutator` ويُرجع الجديدة أو يعدّل في مكانها.
 * إذا رمى `mutator` استثناءً لا يُكتب شيء.
 */
export interface UpdateOptions {
  /**
   * معرّفات الإشعارات المصرَّح بحذفها في هذا التعديل (يملؤها `mutator` نفسه): حذف الطالب لإشعاراته.
   * تُؤرشَف نسخة منها في سجل الأرشيف قبل الحذف، ويُسمح لها وحدها بتجاوز حارس «الإلحاق فقط».
   */
  removableNotificationIds?: Set<string>;
  /**
   * معرّفات رسائل المدرس الواردة التي يخفيها هذا التعديل من مركز إشعاراته (يملؤها `mutator` نفسه).
   * تُؤرشَف نسخة منها قبل الإخفاء؛ والرسائل تبقى في السجل المختوم (لا حذف فعلي).
   */
  archiveTeacherClearedIds?: Set<string>;
  /**
   * معرّفات الأسئلة المجهولة المصرَّح بحذفها نهائياً في هذا التعديل (يملؤها `mutator` نفسه): حذف المدرس لأسئلة مجموعاته.
   * تُؤرشَف نسخة منها قبل الحذف، ويُسمح لها وحدها بتجاوز حارس «الإلحاق فقط» وتريغر القاعدة.
   */
  removableAnonQuestionIds?: Set<string>;
  /** معرّفات الرسائل السرية المصرَّح بحذفها نهائياً (حذف رئيس القسم لوارده): تُؤرشَف قبل الحذف وتتجاوز الحارس وحدها. */
  removableConfidentialIds?: Set<string>;
  /**
   * نسخ أرشيفية عامة تُكتب قبل الحفظ (يملؤها `mutator` نفسه؛ المفتاح يمنع التكرار عند إعادة التنفيذ بعد تعارض كتابة):
   * مثل بيانات الواجب وتسليماته الوصفية قبل حذفه نهائياً. إن فشلت الأرشفة لا يُحفظ التعديل.
   */
  archivePayloads?: Map<string, ArchivePayload>;
}

export interface ArchivePayload {
  kind: string;
  reason: string;
  data: unknown;
}

export function updateDatabase(
  mutator: (draft: EduMasterDatabase) => EduMasterDatabase | void,
  options: UpdateOptions = {},
): Promise<EduMasterDatabase> {
  return exclusive(async () => {
    for (let attempt = 0; ; attempt += 1) {
      const current = await loadOrSeed();
      const draft = structuredClone(current);
      const result = mutator(draft) ?? draft;
      result.meta = {
        ...result.meta,
        schemaVersion: SCHEMA_VERSION,
        appVersion: APP_VERSION,
        revision: current.meta.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      const removable = options.removableNotificationIds ?? new Set<string>();
      const removableAnon = options.removableAnonQuestionIds ?? new Set<string>();
      const removableConfidential = options.removableConfidentialIds ?? new Set<string>();
      const violations = appendOnlyViolations(current, result, removable, { anonQuestions: removableAnon, confidentialMessages: removableConfidential });
      if (violations.length > 0) {
        throw new Error(`سجل الرسائل والأسئلة والإشعارات غير قابل للحذف أو التعديل: ${violations.slice(0, 3).join(" · ")}`);
      }
      const purged = current.notifications.filter((note) => removable.has(note.id));
      const purgedAnon = current.anonQuestions.filter((item) => removableAnon.has(item.id) && !result.anonQuestions.some((kept) => kept.id === item.id));
      const purgedConfidential = current.confidentialMessages.filter((item) => removableConfidential.has(item.id) && !result.confidentialMessages.some((kept) => kept.id === item.id));
      const clearedIds = options.archiveTeacherClearedIds ?? new Set<string>();
      const genericArchives = [...(options.archivePayloads?.entries() ?? [])];
      const teacherCleared = current.messages.filter((message) => clearedIds.has(message.id));
      try {
        if (purged.length > 0) await archiveRemovedNotifications(purged);
        if (teacherCleared.length > 0) await archiveTeacherClearedNotifications(teacherCleared);
        if (purgedAnon.length > 0) await archiveDeletedRecords("anon-question-delete", "teacher-deleted-anon-questions", "anonQuestions", purgedAnon, "deleted-anon-questions");
        if (purgedConfidential.length > 0) await archiveDeletedRecords("confidential-delete", "dept-head-deleted-confidential-messages", "confidentialMessages", purgedConfidential, "deleted-confidential-messages");
        for (const [key, payload] of genericArchives) await archiveGeneric(key, payload);
        await persist(result, current, purged.length + purgedAnon.length + purgedConfidential.length > 0 ? { allowPurge: true } : {});
      } catch (error) {
        /* نسخة أخرى كتبت قبلنا (PostgreSQL متعدد النسخ): أعد قراءة الأحدث ثم أعد تنفيذ التعديل عليها. */
        if (error instanceof PgConflictError && attempt < 6) {
          pgStore?.invalidate();
          continue;
        }
        throw error;
      }
      publishDiff(current, result);
      return result;
    }
  });
}

/** استبدال القاعدة كاملة بعد التحقق من الشكل والسلامة (يرمي خطأً إذا كان غير صالح). */
export function replaceDatabase(input: unknown): Promise<EduMasterDatabase> {
  return exclusive(async () => {
    const current = await loadOrSeed();
    // حسابات الدخول وروابط OAuth السرّية لا تُستبدل عبر الاستيراد: تبقى الحالية دائماً (والمُرسَل منها يُتجاهل).
    // التنبيهات وسجل المزامنة إن غابا من المُرسَل يبقيان كما هما.
    const candidate: unknown =
      typeof input === "object" && input !== null
        ? {
            classroomSyncs: current.classroomSyncs,
            liveQuizzes: current.liveQuizzes,
            attendance: current.attendance,
            polls: current.polls,
            attendanceSessions: current.attendanceSessions,
            teacherPlans: current.teacherPlans,
            assignments: current.assignments,
            assignmentSubmissions: current.assignmentSubmissions,
            ...(input as Record<string, unknown>),
            users: current.users,
            classroomLinks: current.classroomLinks,
            /* سجل الرسائل والأسئلة والإشعارات غير قابل للاستبدال: تبقى الحالية دائماً. */
            notifications: current.notifications,
            anonQuestions: current.anonQuestions,
            messages: current.messages,
            confidentialMessages: current.confidentialMessages,
          }
        : input;
    if (!isDatabaseShape(candidate)) {
      throw new Error("البيانات المرسلة لا تطابق بنية قاعدة EduMaster أو نسخة المخطط غير مدعومة");
    }
    const report = validateDatabase(candidate);
    if (!report.ok) {
      const first = report.issues.find((issue) => issue.severity === "error");
      throw new Error(
        `فشل فحص السلامة (${report.errors} خطأ)${first ? `: ${first.collection}/${first.id ?? "-"} — ${first.message}` : ""}`,
      );
    }
    const replacement: EduMasterDatabase = {
      ...candidate,
      meta: {
        ...candidate.meta,
        schemaVersion: SCHEMA_VERSION,
        appVersion: APP_VERSION,
        revision: current.meta.revision + 1,
        updatedAt: new Date().toISOString(),
      },
    };
    await persist(replacement, current);
    return replacement;
  });
}

/** نسخة أرشيفية من الإشعارات التي حذفها أصحابها (قبل حذفها فعلياً): ملف في `message-archive/` أو سجل في edumaster_archive. */
async function archiveRemovedNotifications(notes: StudentNotification[]): Promise<void> {
  const payload = { archivedAt: new Date().toISOString(), reason: "student-deleted-notifications", notifications: notes };
  if (state.mode === "postgres") {
    await (await getPgStore()).archive("notification-delete", payload);
    return;
  }
  if (state.mode !== "file") return;
  const dir = path.join(getDataDir(), "message-archive");
  await fs.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await fs.writeFile(path.join(dir, `deleted-notifications-${stamp}-${notes[0]?.id ?? "x"}.json`), JSON.stringify(payload, null, 2), { encoding: "utf8", flag: "wx" });
}

/**
 * نسخة أرشيفية من سجلات حُذفت نهائياً بتصريح صريح (أسئلة مجهولة / رسائل سرية) قبل حذفها: ملف في `message-archive/`
 * أو سجل في edumaster_archive. تُكتب قبل الحذف داخل التعديل نفسه، فإن فشلت الأرشفة لا يُحذف شيء.
 */
async function archiveDeletedRecords(kind: string, reason: string, field: "anonQuestions" | "confidentialMessages", records: Array<{ id: string }>, filePrefix: string): Promise<void> {
  const payload = { archivedAt: new Date().toISOString(), reason, [field]: records };
  if (state.mode === "postgres") {
    await (await getPgStore()).archive(kind, payload);
    return;
  }
  if (state.mode !== "file") return;
  const dir = path.join(getDataDir(), "message-archive");
  await fs.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await fs.writeFile(path.join(dir, `${filePrefix}-${stamp}-${records[0]?.id ?? "x"}.json`), JSON.stringify(payload, null, 2), { encoding: "utf8", flag: "wx" });
}

/** نسخة أرشيفية عامة (واجب محذوف مثلاً): سجل في edumaster_archive أو ملف في message-archive/ (وضع الذاكرة لا يحفظ شيئاً). */
async function archiveGeneric(key: string, entry: ArchivePayload): Promise<void> {
  const payload = { archivedAt: new Date().toISOString(), reason: entry.reason, data: entry.data };
  if (state.mode === "postgres") {
    await (await getPgStore()).archive(entry.kind, payload);
    return;
  }
  if (state.mode !== "file") return;
  const dir = path.join(getDataDir(), "message-archive");
  await fs.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const safeKey = key.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);
  await fs.writeFile(path.join(dir, `${entry.kind}-${stamp}-${safeKey}.json`), JSON.stringify(payload, null, 2), { encoding: "utf8", flag: "wx" });
}

/** نسخة أرشيفية من وارد المدرس الذي أخفاه من مركز الإشعارات (قبل الإخفاء): الأصل يبقى في السجل المختوم أيضاً. */
async function archiveTeacherClearedNotifications(messages: TeacherMessage[]): Promise<void> {
  const payload = { archivedAt: new Date().toISOString(), reason: "teacher-cleared-notifications", messages };
  if (state.mode === "postgres") {
    await (await getPgStore()).archive("teacher-notification-clear", payload);
    return;
  }
  if (state.mode !== "file") return;
  const dir = path.join(getDataDir(), "message-archive");
  await fs.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await fs.writeFile(path.join(dir, `teacher-cleared-notifications-${stamp}-${messages[0]?.id ?? "x"}.json`), JSON.stringify(payload, null, 2), { encoding: "utf8", flag: "wx" });
}

/** يكتب نسخة دائمة من الرسائل والأسئلة والإشعارات في `message-archive/` قبل أي إعادة تهيئة شاملة. */
async function archiveMessageLog(): Promise<void> {
  const current = await loadOrSeed();
  if (current.messages.length + current.anonQuestions.length + current.notifications.length + current.confidentialMessages.length === 0) return;
  const dir = path.join(getDataDir(), "message-archive");
  await fs.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await fs.writeFile(path.join(dir, `archive-${stamp}.json`), JSON.stringify({ archivedAt: new Date().toISOString(), messages: current.messages, anonQuestions: current.anonQuestions, notifications: current.notifications, confidentialMessages: current.confidentialMessages }, null, 2), { encoding: "utf8", flag: "wx" });
}

/** إعادة بيانات الانطلاق الأصلية (يُحتفظ برقم المراجعة تصاعدياً). */
export function resetDatabase(): Promise<EduMasterDatabase> {
  return exclusive(async () => {
    for (let attempt = 0; ; attempt += 1) {
      let current: EduMasterDatabase | null = null;
      try {
        current = await loadOrSeed();
      } catch {
        current = null;
      }
      const revision = current?.meta.revision ?? 0;
      /* إعادة التهيئة لا تُتلف السجل: يُحفظ أرشيف دائم بما فيه قبل المسح. */
      if (state.mode === "file") await archiveMessageLog().catch(() => undefined);
      const seeded = createInitialDatabase();
      seeded.meta.revision = revision + 1;
      try {
        if (state.mode === "postgres" && current) {
          const store = await getPgStore();
          if (current.messages.length + current.anonQuestions.length + current.notifications.length + current.confidentialMessages.length > 0) {
            await store.archive("message-log", { archivedAt: new Date().toISOString(), messages: current.messages, anonQuestions: current.anonQuestions, notifications: current.notifications, confidentialMessages: current.confidentialMessages });
          }
          await persist(seeded, current, { allowPurge: true });
        } else {
          await persist(seeded, current);
        }
      } catch (error) {
        if (error instanceof PgConflictError && attempt < 6) {
          pgStore?.invalidate();
          continue;
        }
        throw error;
      }
      return seeded;
    }
  });
}

/* ════════════════════ ملخص حالة النظام ════════════════════ */

export function countCollections(database: EduMasterDatabase): CollectionCount[] {
  const counts: CollectionCount[] = COLLECTION_NAMES.map((name) => ({
    name,
    count: database[name].length,
  }));
  counts.push({ name: "qa.departments", count: database.qa.departments.length });
  counts.push({ name: "qa.colleges", count: database.qa.colleges.length });
  return counts;
}

/** هل يمكن الكتابة فعلاً في مجلد البيانات؟ (يكشف القراءة فقط قبل أول كتابة). */
async function probeWritable(): Promise<string | null> {
  try {
    await fs.access(getDataDir(), fs.constants.W_OK);
    return null;
  } catch (error) {
    try {
      await fs.access(getDataDir());
      return describeError(error);
    } catch {
      /* المجلد غير موجود بعد؛ نتحقق من إمكانية إنشائه. */
      try {
        await fs.mkdir(getDataDir(), { recursive: true });
        return null;
      } catch (mkdirError) {
        return describeError(mkdirError);
      }
    }
  }
}

export async function buildSystemStatus(database: EduMasterDatabase): Promise<SystemStatus> {
  const integrity = validateDatabase(database);
  const graph = analyzeKnowledgeGraph(database.concepts);

  if (state.mode === "file") {
    const blocked = await withTimeout(probeWritable(), "فحص قابلية الكتابة").catch(describeError);
    if (blocked) switchToMemory(blocked, database);
  }

  let sizeBytes = 0;
  if (state.mode === "postgres") {
    sizeBytes = await (await getPgStore()).sizeBytes().catch(() => 0);
  } else if (state.mode === "file") {
    try {
      sizeBytes = (await fs.stat(getDataFilePath())).size;
    } catch {
      sizeBytes = 0;
    }
  } else {
    sizeBytes = Buffer.byteLength(JSON.stringify(database));
  }

  const info = getStorageInfo();
  return {
    app: "EduMaster AI",
    version: database.meta.appVersion,
    status: integrity.ok && graph.isAcyclic ? "ok" : "degraded",
    schemaVersion: database.meta.schemaVersion,
    revision: database.meta.revision,
    seededAt: database.meta.seededAt,
    updatedAt: database.meta.updatedAt,
    storage: {
      dataFile: info.mode === "postgres" ? "(PostgreSQL)" : info.mode === "file" ? path.relative(process.cwd(), getDataFilePath()) || DATA_FILE_NAME : "(الذاكرة)",
      sizeBytes,
      persistent: info.persistent,
      mode: info.mode,
      fallbackReason: info.fallbackReason,
    },
    counts: countCollections(database),
    knowledgeGraph: {
      concepts: graph.conceptCount,
      prerequisiteEdges: graph.edgeCount,
      isAcyclic: graph.isAcyclic,
    },
    integrity,
  };
}
