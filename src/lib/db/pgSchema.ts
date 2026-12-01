/**
 * مخطط PostgreSQL (ترحيلات مرقَّمة تُطبَّق تلقائياً عند أول اتصال، وتُصدَّر أيضاً إلى db/postgres/001_init.sql
 * ليلصقها المسؤول في محرر SQL لدى Supabase إن فضّل).
 *
 * التصميم: سجل لكل صف (`edumaster_records`) مفتاحه (collection, id) وبياناته JSONB، مع أعمدة مولَّدة
 * (`section_id`, `student_id`, `teacher_id`) تُستعمل في سياسات عزل الصفوف RLS وفي الفهارس.
 *
 * الحماية على مستوى قاعدة البيانات:
 *  - RLS مفعّل وFORCE على الجدولين: لا وصول بلا سياسة صريحة (deny-by-default).
 *  - `edumaster_app`: دور الخادم (وصول كامل). `edumaster_reader`: دور NOLOGIN للقراءة المقيَّدة فقط؛ يُستعمل بعد
 *    `SET LOCAL ROLE edumaster_reader` مع تمرير هوية المستخدم عبر متغيرات app.* من خلفية موثوقة (نفس نمط Supabase/PostgREST).
 *  - أدوار Supabase العامة (anon / authenticated) لا تملك أي صلاحية ولا سياسة ⇒ PostgREST لا يرى شيئاً.
 *  - مشغّل يمنع DELETE على سجلات الرسائل والأسئلة المجهولة والإشعارات والرسائل السرية (إلحاق فقط) إلا في إعادة التهيئة الموثَّقة.
 *  - الرسائل السرية (confidentialMessages) لا تظهر في أي سياسة قراءة لـ edumaster_reader (طالب/مدرس/جودة): الخادم وحده يصل إليها،
 *    ويفرض دور dept_head في طبقة التطبيق؛ فهي محجوبة عن الأدوار المقيَّدة حتى لو أُسيء استعمال RLS.
 */

export const CONTEXT_PREFIX = "app.";

/** مجموعات تُقرأ بقيد الطالب (student_id = app.student_id). */
const STUDENT_OWNED = ["attempts", "mastery", "diagnoses", "remedialPlans", "verifications", "notifications", "sessions"] as const;
/** مجموعات مرجعية يقرؤها أي دور مقيَّد. */
const REFERENCE_ANY = ["courses", "concepts", "colleges", "departments"] as const;
/** مجموعات يقرؤها المدرس بقيد مجموعاته (section_id ∈ app.section_ids). */
const TEACHER_SECTION_SCOPED = ["sessions", "attempts", "diagnoses", "remedialPlans", "liveQuizzes", "polls", "attendance", "attendanceSessions", "anonQuestions", "messages", "teacherPlans", "notifications"] as const;
/** مجموعات يقرؤها المدرس بقيد طلبة مجموعاته (student_id ∈ app.student_ids). */
const TEACHER_STUDENT_SCOPED = ["mastery", "verifications"] as const;
/** مجموعات مواد المساق يقرؤها المدرس كلها. */
const TEACHER_REFERENCE = ["lectures", "chunks", "questions", "teachers"] as const;
/** مجموعات يقرؤها ضمان الجودة (تحليلية فقط؛ بلا رسائل ولا حسابات). */
const QA_READABLE = ["students", "sections", "teachers", "attempts", "mastery", "diagnoses", "remedialPlans", "verifications", "attendance", "lectures", "questions"] as const;

function list(values: readonly string[]): string {
  return values.map((value) => `'${value}'`).join(", ");
}

const RLS_POLICIES = `
DO $policies$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edumaster_app') OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edumaster_reader') THEN
    RAISE NOTICE 'edumaster: لم تُنشأ أدوار edumaster_app/edumaster_reader (صلاحيات غير كافية)؛ سياسات RLS لم تُطبَّق. أنشئ الأدوار يدوياً ثم أعد التشغيل.';
    RETURN;
  END IF;

  EXECUTE 'DROP POLICY IF EXISTS app_all ON edumaster_records';
  EXECUTE 'CREATE POLICY app_all ON edumaster_records FOR ALL TO edumaster_app USING (true) WITH CHECK (true)';
  EXECUTE 'DROP POLICY IF EXISTS app_all ON edumaster_state';
  EXECUTE 'CREATE POLICY app_all ON edumaster_state FOR ALL TO edumaster_app USING (true) WITH CHECK (true)';
  EXECUTE 'DROP POLICY IF EXISTS app_all ON edumaster_archive';
  EXECUTE 'CREATE POLICY app_all ON edumaster_archive FOR ALL TO edumaster_app USING (true) WITH CHECK (true)';

  -- الطالب
  EXECUTE 'DROP POLICY IF EXISTS reader_student ON edumaster_records';
  EXECUTE $p$CREATE POLICY reader_student ON edumaster_records FOR SELECT TO edumaster_reader USING (
    edumaster_ctx('scope') = 'student' AND (
      (collection IN (${list(STUDENT_OWNED)}) AND student_id = edumaster_ctx('student_id'))
      OR (collection = 'students' AND id = edumaster_ctx('student_id'))
      OR (collection = 'users' AND id = edumaster_ctx('user_id'))
      OR (collection = 'sections' AND id = ANY (edumaster_list('section_ids')))
      OR collection IN (${list(REFERENCE_ANY)})
    )
  )$p$;

  -- المدرس
  EXECUTE 'DROP POLICY IF EXISTS reader_teacher ON edumaster_records';
  EXECUTE $p$CREATE POLICY reader_teacher ON edumaster_records FOR SELECT TO edumaster_reader USING (
    edumaster_ctx('scope') = 'teacher' AND (
      (collection IN (${list(TEACHER_SECTION_SCOPED)}) AND section_id = ANY (edumaster_list('section_ids')))
      OR (collection IN (${list(TEACHER_STUDENT_SCOPED)}) AND student_id = ANY (edumaster_list('student_ids')))
      OR (collection = 'sections' AND id = ANY (edumaster_list('section_ids')))
      OR (collection = 'students' AND id = ANY (edumaster_list('student_ids')))
      OR (collection = 'users' AND id = edumaster_ctx('user_id'))
      OR collection IN (${list(REFERENCE_ANY)})
      OR collection IN (${list(TEACHER_REFERENCE)})
    )
  )$p$;

  -- ضمان الجودة
  EXECUTE 'DROP POLICY IF EXISTS reader_qa ON edumaster_records';
  EXECUTE $p$CREATE POLICY reader_qa ON edumaster_records FOR SELECT TO edumaster_reader USING (
    edumaster_ctx('scope') = 'qa' AND (collection IN (${list(QA_READABLE)}) OR collection IN (${list(REFERENCE_ANY)}))
  )$p$;
END
$policies$;
`;

const MIGRATION_1 = `
CREATE TABLE IF NOT EXISTS edumaster_records (
  seq         bigserial,
  collection  text        NOT NULL,
  id          text        NOT NULL,
  data        jsonb       NOT NULL,
  section_id  text GENERATED ALWAYS AS (data->>'sectionId') STORED,
  student_id  text GENERATED ALWAYS AS (data->>'studentId') STORED,
  teacher_id  text GENERATED ALWAYS AS (data->>'teacherId') STORED,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection, id)
);
CREATE INDEX IF NOT EXISTS edumaster_records_section_idx ON edumaster_records (section_id) WHERE section_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS edumaster_records_student_idx ON edumaster_records (student_id) WHERE student_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS edumaster_records_teacher_idx ON edumaster_records (teacher_id) WHERE teacher_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS edumaster_records_seq_idx ON edumaster_records (collection, seq);

CREATE TABLE IF NOT EXISTS edumaster_state (
  key        text PRIMARY KEY,
  data       jsonb  NOT NULL,
  revision   bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS edumaster_archive (
  id          bigserial PRIMARY KEY,
  archived_at timestamptz NOT NULL DEFAULT now(),
  kind        text  NOT NULL,
  data        jsonb NOT NULL
);

-- سياق الطلب الموثوق (تضبطه الخلفية بعد التحقق من الجلسة): app.scope / user_id / student_id / section_ids / student_ids
CREATE OR REPLACE FUNCTION edumaster_ctx(name text) RETURNS text LANGUAGE sql STABLE AS
  $f$ SELECT NULLIF(current_setting('app.' || name, true), '') $f$;
CREATE OR REPLACE FUNCTION edumaster_list(name text) RETURNS text[] LANGUAGE sql STABLE AS
  $f$ SELECT COALESCE(string_to_array(NULLIF(current_setting('app.' || name, true), ''), ','), ARRAY[]::text[]) $f$;

-- إلحاق فقط: لا حذف للرسائل والأسئلة المجهولة والإشعارات (إلا بإعادة تهيئة موثَّقة تضبط app.allow_purge)
CREATE OR REPLACE FUNCTION edumaster_block_log_delete() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF OLD.collection IN ('messages', 'anonQuestions', 'notifications') AND COALESCE(current_setting('app.allow_purge', true), '') <> 'on' THEN
    RAISE EXCEPTION 'edumaster: سجل % للإلحاق فقط ولا يُحذف', OLD.collection USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END
$f$;
DROP TRIGGER IF EXISTS edumaster_log_append_only ON edumaster_records;
CREATE TRIGGER edumaster_log_append_only BEFORE DELETE ON edumaster_records FOR EACH ROW EXECUTE FUNCTION edumaster_block_log_delete();

-- الأدوار
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edumaster_app') THEN CREATE ROLE edumaster_app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edumaster_reader') THEN CREATE ROLE edumaster_reader NOLOGIN; END IF;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'edumaster: لا صلاحية لإنشاء الأدوار؛ أنشئ edumaster_app وedumaster_reader يدوياً.';
END
$roles$;

-- RLS: deny-by-default على كل الجداول، ويسري حتى على مالك الجدول (FORCE)
ALTER TABLE edumaster_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE edumaster_records FORCE ROW LEVEL SECURITY;
ALTER TABLE edumaster_state   ENABLE ROW LEVEL SECURITY;
ALTER TABLE edumaster_state   FORCE ROW LEVEL SECURITY;
ALTER TABLE edumaster_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE edumaster_archive FORCE ROW LEVEL SECURITY;

REVOKE ALL ON edumaster_records, edumaster_state, edumaster_archive FROM PUBLIC;
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edumaster_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON edumaster_records, edumaster_state, edumaster_archive TO edumaster_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO edumaster_app;
    GRANT EXECUTE ON FUNCTION edumaster_ctx(text), edumaster_list(text) TO edumaster_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edumaster_reader') THEN
    GRANT SELECT ON edumaster_records TO edumaster_reader;
    GRANT EXECUTE ON FUNCTION edumaster_ctx(text), edumaster_list(text) TO edumaster_reader;
  END IF;
  -- Supabase: أدوار الواجهة العامة بلا أي صلاحية على هذه الجداول
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON edumaster_records, edumaster_state, edumaster_archive FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON edumaster_records, edumaster_state, edumaster_archive FROM authenticated; END IF;
END
$grants$;
${RLS_POLICIES}
`;

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/**
 * الترحيل 2 (إصدار 3.0.0): فهارس جزئية بتعبيرات على مجموعات المسارات الساخنة، وتوسيع مشغّل الإلحاق فقط
 * ليشمل الرسائل السرية. كل الجمل IF NOT EXISTS / OR REPLACE فتُعاد بأمان.
 * الفهارس: users (البريد، googleSub)، groups=sections (المدرس، المساق)، lectures (المساق)، questions (المفهوم، المساق)،
 * sessions (الطالب، الشعبة)، diagnoses (الطالب، المفهوم)، attendance (الشعبة+التاريخ)، confidential_messages (الحالة، الإنشاء).
 */
const MIGRATION_2 = `
CREATE INDEX IF NOT EXISTS edumaster_users_email_idx ON edumaster_records ((lower(data->>'email'))) WHERE collection = 'users';
CREATE INDEX IF NOT EXISTS edumaster_users_google_idx ON edumaster_records ((data->>'googleSub')) WHERE collection = 'users' AND data->>'googleSub' IS NOT NULL;
CREATE INDEX IF NOT EXISTS edumaster_groups_teacher_idx ON edumaster_records ((data->>'teacherId')) WHERE collection = 'sections';
CREATE INDEX IF NOT EXISTS edumaster_groups_course_idx ON edumaster_records ((data->>'courseId')) WHERE collection = 'sections';
CREATE INDEX IF NOT EXISTS edumaster_lectures_course_idx ON edumaster_records ((data->>'courseId')) WHERE collection = 'lectures';
CREATE INDEX IF NOT EXISTS edumaster_questions_concept_idx ON edumaster_records ((data->>'conceptId')) WHERE collection = 'questions';
CREATE INDEX IF NOT EXISTS edumaster_questions_course_idx ON edumaster_records ((data->>'courseId')) WHERE collection = 'questions';
CREATE INDEX IF NOT EXISTS edumaster_sessions_student_idx ON edumaster_records ((data->>'studentId'), (data->>'sectionId')) WHERE collection = 'sessions';
CREATE INDEX IF NOT EXISTS edumaster_diagnoses_student_idx ON edumaster_records ((data->>'studentId'), (data->>'conceptId')) WHERE collection = 'diagnoses';
CREATE INDEX IF NOT EXISTS edumaster_attendance_section_idx ON edumaster_records ((data->>'sectionId'), (data->>'date')) WHERE collection = 'attendance';
CREATE INDEX IF NOT EXISTS edumaster_confidential_status_idx ON edumaster_records ((data->>'status'), (data->>'createdAt')) WHERE collection = 'confidentialMessages';

CREATE OR REPLACE FUNCTION edumaster_block_log_delete() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF OLD.collection IN ('messages', 'anonQuestions', 'notifications', 'confidentialMessages') AND COALESCE(current_setting('app.allow_purge', true), '') <> 'on' THEN
    RAISE EXCEPTION 'edumaster: سجل % للإلحاق فقط ولا يُحذف', OLD.collection USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END
$f$;
`;

/**
 * الترحيل 3: الملفات الأصلية للمحاضرات (PDF/PPTX/DOCX/TXT/MD) كبيانات ثنائية BYTEA في Neon، لأن قرص Vercel للقراءة فقط.
 * جدول مستقل (لا يدخل في edumaster_records) كي لا تُحمَّل البايتات مع قراءة القاعدة كاملة؛ تُقرأ عند الطلب فقط عبر
 * GET /api/lectures/:id/file بعد التحقق من الصلاحية. RLS مفعّل وFORCE: دور الخادم وحده، وأدوار القراءة المقيّدة لا ترى شيئاً.
 */
const MIGRATION_3 = `
CREATE TABLE IF NOT EXISTS edumaster_lecture_files (
  lecture_id text PRIMARY KEY,
  mime       text        NOT NULL,
  size_bytes integer     NOT NULL,
  data       bytea       NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE edumaster_lecture_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE edumaster_lecture_files FORCE ROW LEVEL SECURITY;
REVOKE ALL ON edumaster_lecture_files FROM PUBLIC;
DO $files$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edumaster_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON edumaster_lecture_files TO edumaster_app;
    EXECUTE 'DROP POLICY IF EXISTS app_all ON edumaster_lecture_files';
    EXECUTE 'CREATE POLICY app_all ON edumaster_lecture_files FOR ALL TO edumaster_app USING (true) WITH CHECK (true)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON edumaster_lecture_files FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON edumaster_lecture_files FROM authenticated; END IF;
END
$files$;
`;

/**
 * الترحيل 4: الواجبات والرفع المجزَّأ. جدولان مستقلان بالبايتات (لا يدخلان في edumaster_records):
 *  - edumaster_upload_chunks: أجزاء الرفع المؤقتة (≤ 3MB للجزء) حتى يستهلكها المسار المستقبِل فيجمّعها ثم تُحذف؛ التنظيف تلقائي بعد ساعات.
 *  - edumaster_assignment_files: ملفات الواجبات (مرجع المدرس وتسليمات الطلبة) تُقرأ عند الطلب فقط بعد التحقق من الصلاحية.
 * مجموعتا السجلات assignments وassignmentSubmissions تُخزَّنان في edumaster_records كغيرهما، ولا تظهران في أي سياسة قراءة لـ
 * edumaster_reader (الخادم وحده يصل إليهما ويفرض الملكية والعضوية في طبقة التطبيق) — الرفض الافتراضي.
 */
function serverOnlyTable(table: string): string {
  return `
ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ${table} FROM PUBLIC;
DO $guard_${table}$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edumaster_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ${table} TO edumaster_app;
    EXECUTE 'DROP POLICY IF EXISTS app_all ON ${table}';
    EXECUTE 'CREATE POLICY app_all ON ${table} FOR ALL TO edumaster_app USING (true) WITH CHECK (true)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON ${table} FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON ${table} FROM authenticated; END IF;
END
$guard_${table}$;
`;
}

const MIGRATION_4 = `
CREATE TABLE IF NOT EXISTS edumaster_upload_chunks (
  upload_id   text        NOT NULL,
  idx         integer     NOT NULL,
  user_id     text        NOT NULL,
  purpose     text        NOT NULL,
  file_name   text        NOT NULL,
  mime        text        NOT NULL,
  total_size  bigint      NOT NULL,
  chunk_count integer     NOT NULL,
  data        bytea       NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (upload_id, idx)
);
CREATE INDEX IF NOT EXISTS edumaster_upload_chunks_created_idx ON edumaster_upload_chunks (created_at);
${serverOnlyTable("edumaster_upload_chunks")}
CREATE TABLE IF NOT EXISTS edumaster_assignment_files (
  file_id       text        PRIMARY KEY,
  assignment_id text        NOT NULL,
  mime          text        NOT NULL,
  size_bytes    integer     NOT NULL,
  data          bytea       NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS edumaster_assignment_files_assignment_idx ON edumaster_assignment_files (assignment_id);
${serverOnlyTable("edumaster_assignment_files")}
`;

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: "init", sql: MIGRATION_1 },
  { version: 2, name: "indexes_confidential", sql: MIGRATION_2 },
  { version: 3, name: "lecture_files", sql: MIGRATION_3 },
  { version: 4, name: "assignments_uploads", sql: MIGRATION_4 },
];

export const MIGRATIONS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS edumaster_migrations (version int PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());`;

/** نص ملف SQL الكامل (للصقه يدوياً في Supabase SQL Editor). */
export function fullSqlScript(): string {
  return `-- EduMaster AI — مخطط PostgreSQL (يُطبَّق تلقائياً عند أول تشغيل مع DATABASE_URL)\n${MIGRATIONS_TABLE_SQL}\n\n${MIGRATIONS.map((migration) => `-- ترحيل ${migration.version}: ${migration.name}\n${migration.sql}\nINSERT INTO edumaster_migrations (version, name) VALUES (${migration.version}, '${migration.name}') ON CONFLICT DO NOTHING;`).join("\n\n")}\n`;
}
