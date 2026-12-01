-- EduMaster AI — مخطط PostgreSQL (يُطبَّق تلقائياً عند أول تشغيل مع DATABASE_URL)
CREATE TABLE IF NOT EXISTS edumaster_migrations (version int PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());

-- ترحيل 1: init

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
      (collection IN ('attempts', 'mastery', 'diagnoses', 'remedialPlans', 'verifications', 'notifications', 'sessions') AND student_id = edumaster_ctx('student_id'))
      OR (collection = 'students' AND id = edumaster_ctx('student_id'))
      OR (collection = 'users' AND id = edumaster_ctx('user_id'))
      OR (collection = 'sections' AND id = ANY (edumaster_list('section_ids')))
      OR collection IN ('courses', 'concepts', 'colleges', 'departments')
    )
  )$p$;

  -- المدرس
  EXECUTE 'DROP POLICY IF EXISTS reader_teacher ON edumaster_records';
  EXECUTE $p$CREATE POLICY reader_teacher ON edumaster_records FOR SELECT TO edumaster_reader USING (
    edumaster_ctx('scope') = 'teacher' AND (
      (collection IN ('sessions', 'attempts', 'diagnoses', 'remedialPlans', 'liveQuizzes', 'polls', 'attendance', 'attendanceSessions', 'anonQuestions', 'messages', 'teacherPlans', 'notifications') AND section_id = ANY (edumaster_list('section_ids')))
      OR (collection IN ('mastery', 'verifications') AND student_id = ANY (edumaster_list('student_ids')))
      OR (collection = 'sections' AND id = ANY (edumaster_list('section_ids')))
      OR (collection = 'students' AND id = ANY (edumaster_list('student_ids')))
      OR (collection = 'users' AND id = edumaster_ctx('user_id'))
      OR collection IN ('courses', 'concepts', 'colleges', 'departments')
      OR collection IN ('lectures', 'chunks', 'questions', 'teachers')
    )
  )$p$;

  -- ضمان الجودة
  EXECUTE 'DROP POLICY IF EXISTS reader_qa ON edumaster_records';
  EXECUTE $p$CREATE POLICY reader_qa ON edumaster_records FOR SELECT TO edumaster_reader USING (
    edumaster_ctx('scope') = 'qa' AND (collection IN ('students', 'sections', 'teachers', 'attempts', 'mastery', 'diagnoses', 'remedialPlans', 'verifications', 'attendance', 'lectures', 'questions') OR collection IN ('courses', 'concepts', 'colleges', 'departments'))
  )$p$;
END
$policies$;


INSERT INTO edumaster_migrations (version, name) VALUES (1, 'init') ON CONFLICT DO NOTHING;

-- ترحيل 2: indexes_confidential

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

INSERT INTO edumaster_migrations (version, name) VALUES (2, 'indexes_confidential') ON CONFLICT DO NOTHING;

-- ترحيل 3: lecture_files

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

INSERT INTO edumaster_migrations (version, name) VALUES (3, 'lecture_files') ON CONFLICT DO NOTHING;

-- ترحيل 4: assignments_uploads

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

ALTER TABLE edumaster_upload_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE edumaster_upload_chunks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON edumaster_upload_chunks FROM PUBLIC;
DO $guard_edumaster_upload_chunks$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edumaster_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON edumaster_upload_chunks TO edumaster_app;
    EXECUTE 'DROP POLICY IF EXISTS app_all ON edumaster_upload_chunks';
    EXECUTE 'CREATE POLICY app_all ON edumaster_upload_chunks FOR ALL TO edumaster_app USING (true) WITH CHECK (true)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON edumaster_upload_chunks FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON edumaster_upload_chunks FROM authenticated; END IF;
END
$guard_edumaster_upload_chunks$;

CREATE TABLE IF NOT EXISTS edumaster_assignment_files (
  file_id       text        PRIMARY KEY,
  assignment_id text        NOT NULL,
  mime          text        NOT NULL,
  size_bytes    integer     NOT NULL,
  data          bytea       NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS edumaster_assignment_files_assignment_idx ON edumaster_assignment_files (assignment_id);

ALTER TABLE edumaster_assignment_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE edumaster_assignment_files FORCE ROW LEVEL SECURITY;
REVOKE ALL ON edumaster_assignment_files FROM PUBLIC;
DO $guard_edumaster_assignment_files$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edumaster_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON edumaster_assignment_files TO edumaster_app;
    EXECUTE 'DROP POLICY IF EXISTS app_all ON edumaster_assignment_files';
    EXECUTE 'CREATE POLICY app_all ON edumaster_assignment_files FOR ALL TO edumaster_app USING (true) WITH CHECK (true)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON edumaster_assignment_files FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON edumaster_assignment_files FROM authenticated; END IF;
END
$guard_edumaster_assignment_files$;


INSERT INTO edumaster_migrations (version, name) VALUES (4, 'assignments_uploads') ON CONFLICT DO NOTHING;
