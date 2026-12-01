/**
 * طبقة PostgreSQL: تخزين دائم ومشترك بين النسخ (instances) بدل ملف JSON، بنفس واجهة storage.ts.
 *
 * - الاتصال: DATABASE_URL (+ DATABASE_SSL=require|no-verify|disable، DATABASE_POOL_MAX).
 * - القراءة: لقطة متسقة (REPEATABLE READ) تُجمَّع في كائن EduMasterDatabase كما كان يُقرأ من الملف؛ وتُخزَّن مؤقتاً
 *   ويُفحص رقم المراجعة (استعلام واحد) في كل قراءة لتتزامن النسخ المتعددة.
 * - الكتابة: فرق على مستوى الصف (upsert للتغيير، DELETE للمحذوف) داخل معاملة واحدة مع قفل تفاؤلي على رقم المراجعة؛
 *   عند التعارض يُعاد تنفيذ التعديل على أحدث نسخة (PgConflictError ⇒ إعادة المحاولة في storage.ts).
 * - لا رجوع صامت إلى الذاكرة: فشل القاعدة يُظهر خطأ واضحاً بدل ضياع البيانات.
 */

import { MIGRATIONS, MIGRATIONS_TABLE_SQL } from "@/lib/db/pgSchema";
import { sanitizePostgresText, stringifyForPostgres } from "@/lib/postgresText";
import type { EduMasterDatabase } from "@/types/edumaster";

export interface SqlTx {
  query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<{ rows: T[]; rowCount: number }>;
  /** تنفيذ نص متعدد العبارات بلا معاملات (للترحيلات). */
  exec(text: string): Promise<void>;
}

export interface SqlClient {
  transaction<T>(fn: (tx: SqlTx) => Promise<T>, options?: { readOnly?: boolean; repeatableRead?: boolean }): Promise<T>;
  end(): Promise<void>;
}

export class PgConflictError extends Error {
  constructor() {
    super("تعارض كتابة: عدّلت نسخة أخرى القاعدة أثناء العملية");
    this.name = "PgConflictError";
  }
}

export class PgStoreError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "PgStoreError";
  }
}

/* ════════════════════ العميل (pg) ════════════════════ */

export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.DATABASE_URL?.trim();
  return value ? value : null;
}

export function isPostgresConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return databaseUrl(env) !== null && env.EDUMASTER_STORAGE?.trim().toLowerCase() !== "memory";
}

function sslOption(env: NodeJS.ProcessEnv): false | { rejectUnauthorized: boolean } | undefined {
  const mode = env.DATABASE_SSL?.trim().toLowerCase();
  if (mode === "disable" || mode === "false" || mode === "off") return false;
  if (mode === "no-verify") return { rejectUnauthorized: false };
  if (mode === "require" || mode === "true" || mode === "on") return { rejectUnauthorized: true };
  return undefined; /* الافتراضي: ما يقرره connection string (sslmode=…) */
}

export async function createPgClient(env: NodeJS.ProcessEnv = process.env): Promise<SqlClient> {
  const url = databaseUrl(env);
  if (!url) throw new PgStoreError("DATABASE_URL غير مضبوط");
  const { Pool } = await import("pg");
  const max = Math.min(Math.max(Number(env.DATABASE_POOL_MAX) || 5, 1), 50);
  const pool = new Pool({ connectionString: url, max, ssl: sslOption(env), connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000, statement_timeout: 30_000 });
  pool.on("error", (error: Error) => console.warn(`[edumaster] خطأ اتصال خامل بـ PostgreSQL: ${error.message}`));
  return {
    async transaction(fn, options) {
      const client = await pool.connect();
      try {
        await client.query(`BEGIN${options?.repeatableRead ? " ISOLATION LEVEL REPEATABLE READ" : ""}${options?.readOnly ? " READ ONLY" : ""}`);
        const tx: SqlTx = {
          query: async (text, params) => {
            const result = await client.query(text, params ? [...params] : undefined);
            return { rows: result.rows, rowCount: result.rowCount ?? 0 };
          },
          exec: async (text) => {
            await client.query(text);
          },
        };
        const value = await fn(tx);
        await client.query("COMMIT");
        return value;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    end: () => pool.end(),
  };
}

/* ════════════════════ التحويل بين الكائن والصفوف ════════════════════ */

const SEP = "\u0000";

interface RowSnapshot {
  hashes: Map<string, string>;
  state: Map<string, string>;
  revision: number;
}

function rowKey(collection: string, id: string): string {
  return `${collection}${SEP}${id}`;
}

/** مفتاح حالة داخلي: أسماء المجموعات (حتى الفارغة) ليعاد بناء الكائن بكل مصفوفاته. */
const COLLECTIONS_KEY = "_collections";

function splitDatabase(database: EduMasterDatabase): { rows: Map<string, { collection: string; id: string; json: string }>; state: Map<string, string> } {
  const rows = new Map<string, { collection: string; id: string; json: string }>();
  const state = new Map<string, string>();
  const names: string[] = [];
  for (const [name, value] of Object.entries(database as unknown as Record<string, unknown>)) {
    if (Array.isArray(value)) {
      names.push(name);
      for (const item of value) {
        const rawId = (item as { id?: unknown } | null)?.id;
        if (typeof rawId !== "string" || rawId.length === 0) throw new PgStoreError(`سجل بلا معرّف نصي في المجموعة ${name}`);
        /* كل نص يدخل PostgreSQL يمر من هنا: المحرف الصفري وأنصاف أزواج Unicode المنفردة تُزال قبل أي INSERT/UPDATE. */
        const id = sanitizePostgresText(rawId);
        if (id.length === 0) throw new PgStoreError(`معرّف سجل غير صالح في المجموعة ${name}`);
        rows.set(rowKey(name, id), { collection: name, id, json: stringifyForPostgres(item) });
      }
    } else if (name !== "meta") {
      state.set(name, stringifyForPostgres(value));
    }
  }
  state.set(COLLECTIONS_KEY, stringifyForPostgres(names.sort()));
  return { rows, state };
}

/* ════════════════════ المخزن ════════════════════ */

export class PgStore {
  private snapshot: RowSnapshot | null = null;
  private cached: EduMasterDatabase | null = null;
  private ready: Promise<void> | null = null;

  constructor(private readonly client: SqlClient) {}

  /** يطبّق الترحيلات المعلّقة (مرة واحدة لكل عملية) تحت قفل استشاري لمنع تسابق النسخ عند الإقلاع. */
  ensureSchema(): Promise<void> {
    if (!this.ready) {
      this.ready = this.client
        .transaction(async (tx) => {
          await tx.query("SELECT pg_advisory_xact_lock(727274)");
          await tx.exec(MIGRATIONS_TABLE_SQL);
          const applied = new Set((await tx.query<{ version: number }>("SELECT version FROM edumaster_migrations")).rows.map((row) => Number(row.version)));
          for (const migration of MIGRATIONS) {
            if (applied.has(migration.version)) continue;
            await tx.exec(migration.sql);
            await tx.query("INSERT INTO edumaster_migrations (version, name) VALUES ($1, $2)", [migration.version, migration.name]);
          }
        })
        .catch((error: unknown) => {
          this.ready = null;
          throw new PgStoreError(`تعذّر تجهيز مخطط PostgreSQL: ${error instanceof Error ? error.message : String(error)}`, error);
        });
    }
    return this.ready;
  }

  /** استعلام خفيف جداً (SELECT 1) يوقظ حساب Neon ويُنشئ اتصالاً في المجمّع قبل أول طلب فعلي. */
  async ping(): Promise<void> {
    await this.client.transaction((tx) => tx.query("SELECT 1"), { readOnly: true });
  }

  /** هل القاعدة مُهيَّأة (فيها صف meta)؟ */
  async isEmpty(): Promise<boolean> {
    await this.ensureSchema();
    const result = await this.client.transaction((tx) => tx.query("SELECT 1 FROM edumaster_state WHERE key = 'meta'"), { readOnly: true });
    return result.rows.length === 0;
  }

  /** رقم المراجعة الحالي في القاعدة (أو null إن كانت فارغة). */
  private async currentRevision(): Promise<number | null> {
    const result = await this.client.transaction((tx) => tx.query<{ revision: string | number }>("SELECT revision FROM edumaster_state WHERE key = 'meta'"), { readOnly: true });
    const row = result.rows[0];
    return row ? Number(row.revision) : null;
  }

  /** قراءة القاعدة كاملة؛ تعيد النسخة المخزنة مؤقتاً إن لم يتغير رقم المراجعة. */
  async load(): Promise<EduMasterDatabase | null> {
    await this.ensureSchema();
    const revision = await this.currentRevision();
    if (revision === null) return null;
    if (this.cached && this.snapshot && this.snapshot.revision === revision) return this.cached;

    const { stateRows, records } = await this.client.transaction(
      async (tx) => ({
        stateRows: (await tx.query<{ key: string; data: unknown; revision: string | number }>("SELECT key, data, revision FROM edumaster_state")).rows,
        records: (await tx.query<{ collection: string; id: string; data: unknown }>("SELECT collection, id, data FROM edumaster_records ORDER BY collection, seq")).rows,
      }),
      { readOnly: true, repeatableRead: true },
    );
    const meta = stateRows.find((row) => row.key === "meta");
    if (!meta) return null;
    const database: Record<string, unknown> = { meta: meta.data };
    const state = new Map<string, string>();
    for (const row of stateRows) {
      if (row.key === "meta") continue;
      state.set(row.key, JSON.stringify(row.data));
      if (row.key === COLLECTIONS_KEY) {
        for (const name of row.data as string[]) database[name] = [];
        continue;
      }
      database[row.key] = row.data;
    }
    const hashes = new Map<string, string>();
    for (const row of records) {
      const list = (database[row.collection] ??= []) as unknown[];
      list.push(row.data);
      hashes.set(rowKey(row.collection, row.id), JSON.stringify(row.data));
    }
    const loaded = database as unknown as EduMasterDatabase;
    this.cached = loaded;
    this.snapshot = { hashes, state, revision: Number(loaded.meta.revision) };
    return loaded;
  }

  /**
   * يكتب `next` بدل النسخة المقروءة سابقاً (`expectedRevision`). يرمي PgConflictError عند تعارض.
   * `allowPurge` لإعادة التهيئة فقط (يسمح بحذف سجلات الإلحاق بعد أرشفتها داخل نفس المعاملة).
   */
  async save(next: EduMasterDatabase, expectedRevision: number | null, options: { allowPurge?: boolean } = {}): Promise<void> {
    await this.ensureSchema();
    const { rows, state } = splitDatabase(next);
    const previous = expectedRevision === null ? null : this.snapshot;
    const known = previous && previous.revision === expectedRevision ? previous : null;
    /* لا لقطة مطابقة لما نبني عليه الفرق ⇒ لا نحذف ولا نكتب بالتخمين: أعد التحميل ثم أعد التعديل. */
    if (expectedRevision !== null && !known) throw new PgConflictError();

    const upserts: Array<{ collection: string; id: string; json: string }> = [];
    const deletes: Array<{ collection: string; id: string }> = [];
    if (known) {
      for (const [key, row] of rows) if (known.hashes.get(key) !== row.json) upserts.push(row);
      for (const key of known.hashes.keys()) {
        if (!rows.has(key)) {
          const [collection, id] = key.split(SEP) as [string, string];
          deletes.push({ collection, id });
        }
      }
    } else {
      upserts.push(...rows.values());
    }
    const changedState = [...state].filter(([key, json]) => !known || known.state.get(key) !== json);
    const metaJson = stringifyForPostgres(next.meta);
    const nextRevision = Number(next.meta.revision);

    await this.client.transaction(async (tx) => {
      if (options.allowPurge) await tx.query("SELECT set_config('app.allow_purge', 'on', true)");
      if (expectedRevision === null) {
        const inserted = await tx.query("INSERT INTO edumaster_state (key, data, revision) VALUES ('meta', $1::jsonb, $2) ON CONFLICT (key) DO NOTHING", [metaJson, nextRevision]);
        if (inserted.rowCount === 0) throw new PgConflictError();
      } else {
        const updated = await tx.query("UPDATE edumaster_state SET data = $1::jsonb, revision = $2, updated_at = now() WHERE key = 'meta' AND revision = $3", [metaJson, nextRevision, expectedRevision]);
        if (updated.rowCount === 0) throw new PgConflictError();
      }
      for (const [key, json] of changedState) {
        await tx.query("INSERT INTO edumaster_state (key, data, revision) VALUES ($1, $2::jsonb, $3) ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, revision = EXCLUDED.revision, updated_at = now()", [key, json, nextRevision]);
      }
      if (expectedRevision === null) {
        /* تهيئة أولى بلا سابق: لا حذف. */
      } else {
        for (let offset = 0; offset < deletes.length; offset += 500) {
          const chunk = deletes.slice(offset, offset + 500);
          await tx.query("DELETE FROM edumaster_records WHERE (collection, id) IN (SELECT * FROM unnest($1::text[], $2::text[]))", [chunk.map((item) => item.collection), chunk.map((item) => item.id)]);
        }
      }
      for (let offset = 0; offset < upserts.length; offset += 400) {
        const chunk = upserts.slice(offset, offset + 400);
        await tx.query(
          "INSERT INTO edumaster_records (collection, id, data) SELECT c, i, d::jsonb FROM unnest($1::text[], $2::text[], $3::text[]) AS t(c, i, d) ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()",
          [chunk.map((item) => item.collection), chunk.map((item) => item.id), chunk.map((item) => item.json)],
        );
      }
    });

    const hashes = new Map<string, string>();
    for (const [key, row] of rows) hashes.set(key, row.json);
    this.cached = next;
    this.snapshot = { hashes, state, revision: nextRevision };
  }

  /* ───── الملفات الأصلية للمحاضرات (BYTEA) ───── */

  /** يحفظ (أو يستبدل) الملف الأصلي للمحاضرة بايتات خاماً في Neon. يرمي عند الفشل ليقرر المستدعي. */
  async putLectureFile(lectureId: string, mime: string, bytes: Uint8Array): Promise<void> {
    await this.ensureSchema();
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    await this.client.transaction((tx) =>
      tx.query(
        "INSERT INTO edumaster_lecture_files (lecture_id, mime, size_bytes, data) VALUES ($1, $2, $3, $4) ON CONFLICT (lecture_id) DO UPDATE SET mime = EXCLUDED.mime, size_bytes = EXCLUDED.size_bytes, data = EXCLUDED.data, created_at = now()",
        [lectureId, mime, data.length, data],
      ),
    );
  }

  /** الملف الأصلي للمحاضرة أو null إن لم يُحفظ. */
  async getLectureFile(lectureId: string): Promise<{ mime: string; bytes: Buffer } | null> {
    await this.ensureSchema();
    const result = await this.client.transaction(
      (tx) => tx.query<{ mime: string; data: Uint8Array }>("SELECT mime, data FROM edumaster_lecture_files WHERE lecture_id = $1", [lectureId]),
      { readOnly: true },
    );
    const row = result.rows[0];
    if (!row) return null;
    return { mime: row.mime, bytes: Buffer.from(row.data.buffer, row.data.byteOffset, row.data.byteLength) };
  }

  async deleteLectureFile(lectureId: string): Promise<void> {
    await this.ensureSchema();
    await this.client.transaction((tx) => tx.query("DELETE FROM edumaster_lecture_files WHERE lecture_id = $1", [lectureId]));
  }

  /* ───── الرفع المجزَّأ (أجزاء مؤقتة) وملفات الواجبات (BYTEA) ───── */

  async putUploadChunk(chunk: { uploadId: string; index: number; userId: string; purpose: string; fileName: string; mime: string; totalSize: number; chunkCount: number; bytes: Uint8Array }): Promise<void> {
    await this.ensureSchema();
    const data = Buffer.from(chunk.bytes.buffer, chunk.bytes.byteOffset, chunk.bytes.byteLength);
    await this.client.transaction(async (tx) => {
      await tx.query("DELETE FROM edumaster_upload_chunks WHERE created_at < now() - interval '6 hours'");
      await tx.query(
        "INSERT INTO edumaster_upload_chunks (upload_id, idx, user_id, purpose, file_name, mime, total_size, chunk_count, data) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (upload_id, idx) DO UPDATE SET user_id = EXCLUDED.user_id, purpose = EXCLUDED.purpose, file_name = EXCLUDED.file_name, mime = EXCLUDED.mime, total_size = EXCLUDED.total_size, chunk_count = EXCLUDED.chunk_count, data = EXCLUDED.data, created_at = now()",
        [chunk.uploadId, chunk.index, chunk.userId, chunk.purpose, chunk.fileName, chunk.mime, chunk.totalSize, chunk.chunkCount, data],
      );
    });
  }

  /** بيانات الأجزاء الوصفية (بلا بايتات) مرتَّبة بالفهرس. */
  async listUploadChunks(uploadId: string): Promise<Array<{ index: number; userId: string; purpose: string; fileName: string; mime: string; totalSize: number; chunkCount: number; size: number }>> {
    await this.ensureSchema();
    const result = await this.client.transaction(
      (tx) =>
        tx.query<{ idx: number; user_id: string; purpose: string; file_name: string; mime: string; total_size: string | number; chunk_count: number; size: number }>(
          "SELECT idx, user_id, purpose, file_name, mime, total_size, chunk_count, octet_length(data) AS size FROM edumaster_upload_chunks WHERE upload_id = $1 ORDER BY idx",
          [uploadId],
        ),
      { readOnly: true },
    );
    return result.rows.map((row) => ({ index: Number(row.idx), userId: row.user_id, purpose: row.purpose, fileName: row.file_name, mime: row.mime, totalSize: Number(row.total_size), chunkCount: Number(row.chunk_count), size: Number(row.size) }));
  }

  /** بايتات الأجزاء مرتَّبة (تُجمَّع في المستدعي). */
  async readUploadChunks(uploadId: string): Promise<Buffer[]> {
    await this.ensureSchema();
    const result = await this.client.transaction((tx) => tx.query<{ data: Uint8Array }>("SELECT data FROM edumaster_upload_chunks WHERE upload_id = $1 ORDER BY idx", [uploadId]), { readOnly: true });
    return result.rows.map((row) => Buffer.from(row.data.buffer, row.data.byteOffset, row.data.byteLength));
  }

  async deleteUploadChunks(uploadId: string): Promise<void> {
    await this.ensureSchema();
    await this.client.transaction((tx) => tx.query("DELETE FROM edumaster_upload_chunks WHERE upload_id = $1", [uploadId]));
  }

  async putAssignmentFile(fileId: string, assignmentId: string, mime: string, bytes: Uint8Array): Promise<void> {
    await this.ensureSchema();
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    await this.client.transaction((tx) =>
      tx.query(
        "INSERT INTO edumaster_assignment_files (file_id, assignment_id, mime, size_bytes, data) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (file_id) DO UPDATE SET assignment_id = EXCLUDED.assignment_id, mime = EXCLUDED.mime, size_bytes = EXCLUDED.size_bytes, data = EXCLUDED.data, created_at = now()",
        [fileId, assignmentId, mime, data.length, data],
      ),
    );
  }

  async getAssignmentFile(fileId: string): Promise<{ mime: string; bytes: Buffer } | null> {
    await this.ensureSchema();
    const result = await this.client.transaction((tx) => tx.query<{ mime: string; data: Uint8Array }>("SELECT mime, data FROM edumaster_assignment_files WHERE file_id = $1", [fileId]), { readOnly: true });
    const row = result.rows[0];
    if (!row) return null;
    return { mime: row.mime, bytes: Buffer.from(row.data.buffer, row.data.byteOffset, row.data.byteLength) };
  }

  async deleteAssignmentFile(fileId: string): Promise<void> {
    await this.ensureSchema();
    await this.client.transaction((tx) => tx.query("DELETE FROM edumaster_assignment_files WHERE file_id = $1", [fileId]));
  }

  /** يحذف كل ملفات واجب (للحذف النهائي). */
  async deleteAssignmentFiles(assignmentId: string): Promise<void> {
    await this.ensureSchema();
    await this.client.transaction((tx) => tx.query("DELETE FROM edumaster_assignment_files WHERE assignment_id = $1", [assignmentId]));
  }

  /** يحفظ نسخة أرشيف دائمة (مثلاً سجل الرسائل قبل إعادة التهيئة). */
  async archive(kind: string, data: unknown): Promise<void> {
    await this.ensureSchema();
    await this.client.transaction((tx) => tx.query("INSERT INTO edumaster_archive (kind, data) VALUES ($1, $2::jsonb)", [kind, stringifyForPostgres(data)]));
  }

  invalidate(): void {
    this.cached = null;
    this.snapshot = null;
  }

  async sizeBytes(): Promise<number> {
    await this.ensureSchema();
    const result = await this.client.transaction((tx) => tx.query<{ size: string | number }>("SELECT pg_total_relation_size('edumaster_records') AS size"), { readOnly: true });
    return Number(result.rows[0]?.size ?? 0);
  }

  /**
   * ينفّذ دالة قراءة بصلاحيات الدور المقيَّد edumaster_reader وسياق مستخدم محدد (RLS).
   * مخصَّص للمسارات المستقبلية/الأدوات التي تقرأ مباشرة من القاعدة بدل الكائن المخزَّن، وللفحص الآلي لعزل الصفوف.
   */
  async withReader<T>(context: ReaderContext, fn: (tx: SqlTx) => Promise<T>): Promise<T> {
    await this.ensureSchema();
    return this.client.transaction(
      async (tx) => {
        await tx.query("SET LOCAL ROLE edumaster_reader");
        const entries: Array<[string, string]> = [
          ["scope", context.scope],
          ["user_id", context.userId],
          ["student_id", context.studentId ?? ""],
          ["section_ids", (context.sectionIds ?? []).join(",")],
          ["student_ids", (context.studentIds ?? []).join(",")],
        ];
        for (const [name, value] of entries) await tx.query("SELECT set_config($1, $2, true)", [`app.${name}`, value]);
        return fn(tx);
      },
      { readOnly: true },
    );
  }

  async close(): Promise<void> {
    await this.client.end();
  }
}

export interface ReaderContext {
  scope: "student" | "teacher" | "qa";
  userId: string;
  studentId?: string | null;
  sectionIds?: readonly string[];
  studentIds?: readonly string[];
}

