/**
 * فحص طبقة PostgreSQL: تهيئة المخطط، التخزين والاسترجاع المتطابق، فرق الصفوف، القفل التفاؤلي، الإلحاق فقط على مستوى القاعدة،
 * وعزل الصفوف RLS لكل دور (طالب/مدرس/جودة/دور بلا سياسة). يعمل على PGlite (PostgreSQL حقيقي داخل العملية).
 * التشغيل: npm run verify:pg
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.EDUMASTER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-pg-"));
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "9f2c4b7a1e8d3f6a0b5c9d2e7f1a4b8c3d6e9f0a2b5c8d1e4f7a0b3c6d9e2f5a";
for (const key of ["EDUMASTER_STORAGE", "DATABASE_URL", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) delete process.env[key];

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 400)}`}`);
  }
}
function section(title: string): void {
  console.log(`\n${title}`);
}
/** JSONB لا يحفظ ترتيب المفاتيح؛ المقارنة الدلالية بترتيب ثابت. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item) => (item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : item));
}
async function rejects(task: Promise<unknown>): Promise<string | null> {
  try {
    await task;
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function main(): Promise<void> {
  const storage = await import("../src/lib/db/storage");
  const { PgStore, PgConflictError } = await import("../src/lib/db/pgStore");
  const { fullSqlScript } = await import("../src/lib/db/pgSchema");
  const { createPgliteClient } = await import("./pglite-client");
  const { createInitialDatabase } = await import("../src/data/initialDatabase");

  /* قاعدة JSON قديمة (المخطط 7 مع livePulses) تُستورد عند أول تشغيل على قاعدة فارغة */
  const legacy: any = structuredClone(createInitialDatabase());
  legacy.meta.schemaVersion = 7;
  legacy.livePulses = [{ id: "pulse-old", sectionId: "x", status: "open" }];
  delete legacy.attendanceSessions;
  delete legacy.teacherPlans;
  fs.writeFileSync(path.join(process.env.EDUMASTER_DATA_DIR!, "db.json"), JSON.stringify(legacy));

  const client = await createPgliteClient();
  await storage.useSqlClientForTests(client);

  section("1) التهيئة والاستيراد الأول");
  const db1 = await storage.getDatabase();
  const store = storage.currentPgStore()!;
  check("الوضع postgres ودائم", storage.getStorageInfo().mode === "postgres" && storage.getStorageInfo().persistent);
  check("استُورد ملف db.json القديم ورُحِّل إلى المخطط 9 بلا livePulses", db1.meta.schemaVersion === 9 && !("livePulses" in db1) && Array.isArray(db1.teacherPlans) && db1.students.length > 50, db1.meta);
  const counts = await client.raw.query<{ collection: string; n: number }>("SELECT collection, count(*)::int AS n FROM edumaster_records GROUP BY collection");
  check("لا صفوف لمجموعة livePulses في القاعدة", !counts.rows.some((row) => row.collection === "livePulses"));
  check("عدد صفوف الطلبة والمحاولات مطابق للكائن", counts.rows.find((row) => row.collection === "students")?.n === db1.students.length && counts.rows.find((row) => row.collection === "attempts")?.n === db1.attempts.length);
  const migrations = await client.raw.query<{ version: number }>("SELECT version FROM edumaster_migrations");
  check("الترحيلات مسجّلة", migrations.rows.length === 3 && migrations.rows.map((row) => row.version).sort().join(",") === "1,2,3");
  const flags = await client.raw.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>("SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('edumaster_records','edumaster_state','edumaster_archive')");
  check("RLS مفعّل وFORCE على الجداول الثلاثة", flags.rows.length === 3 && flags.rows.every((row) => row.relrowsecurity && row.relforcerowsecurity), flags.rows);
  check("ملف SQL الجاهز للصق يطابق الترحيلات", fs.existsSync(path.join(process.cwd(), "db/postgres/001_init.sql")) && fs.readFileSync(path.join(process.cwd(), "db/postgres/001_init.sql"), "utf8") === fullSqlScript(), "شغّل npm run db:sql");

  section("2) الاسترجاع المتطابق وفرق الصفوف");
  const second = new PgStore(client);
  const reloaded = await second.load();
  check("إعادة التحميل من الصفر تطابق النسخة الأصلية تماماً (الترتيب والمحتوى)", canonical(reloaded) === canonical(db1));
  const target = db1.students[0]!;
  const before = await client.raw.query<{ updated_at: string }>("SELECT updated_at::text FROM edumaster_records WHERE collection='students' AND id=$1", [target.id]);
  const untouched = await client.raw.query<{ updated_at: string }>("SELECT updated_at::text FROM edumaster_records WHERE collection='students' AND id=$1", [db1.students[1]!.id]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await storage.updateDatabase((draft) => {
    draft.students[0]!.name = "اسم معدّل للاختبار";
  });
  const after = await client.raw.query<{ updated_at: string; data: any }>("SELECT updated_at::text, data FROM edumaster_records WHERE collection='students' AND id=$1", [target.id]);
  const untouchedAfter = await client.raw.query<{ updated_at: string }>("SELECT updated_at::text FROM edumaster_records WHERE collection='students' AND id=$1", [db1.students[1]!.id]);
  check("تعديل سجل واحد يغيّر صفه فقط", after.rows[0]!.data.name === "اسم معدّل للاختبار" && after.rows[0]!.updated_at !== before.rows[0]!.updated_at && untouchedAfter.rows[0]!.updated_at === untouched.rows[0]!.updated_at);
  const meta = await client.raw.query<{ revision: string }>("SELECT revision::text FROM edumaster_state WHERE key='meta'");
  check("رقم المراجعة يزيد بواحد", Number(meta.rows[0]!.revision) === db1.meta.revision + 1, meta.rows);
  const added = await storage.updateDatabase((draft) => {
    draft.polls.push({ id: "poll-pg-1" } as never);
  });
  const removed = await storage.updateDatabase((draft) => {
    draft.polls = draft.polls.filter((item) => item.id !== "poll-pg-1");
  });
  const gone = await client.raw.query("SELECT 1 FROM edumaster_records WHERE collection='polls' AND id='poll-pg-1'");
  check("الإضافة والحذف يُنعكسان على الصفوف", added.polls.length === 1 && removed.polls.length === 0 && gone.rows.length === 0);
  const thrown = await rejects(storage.updateDatabase((draft) => {
    draft.students[0]!.name = "لن يُكتب";
    throw new Error("فشل داخل التعديل");
  }));
  const unchanged = await client.raw.query<{ data: any }>("SELECT data FROM edumaster_records WHERE collection='students' AND id=$1", [target.id]);
  check("خطأ داخل التعديل لا يكتب شيئاً", thrown !== null && unchanged.rows[0]!.data.name === "اسم معدّل للاختبار");

  section("3) القفل التفاؤلي بين نسختين");
  const a = new PgStore(client);
  const b = new PgStore(client);
  const baseA = (await a.load())!;
  const baseB = (await b.load())!;
  const nextB = structuredClone(baseB);
  nextB.meta.revision = baseB.meta.revision + 1;
  nextB.students[2]!.name = "كتبتها النسخة B";
  await b.save(nextB, baseB.meta.revision);
  const nextA = structuredClone(baseA);
  nextA.meta.revision = baseA.meta.revision + 1;
  nextA.students[3]!.name = "كتبتها النسخة A";
  const conflict = await rejects(a.save(nextA, baseA.meta.revision));
  check("كتابة على نسخة قديمة ⇒ PgConflictError ولا شيء يُكتب", conflict !== null && conflict.includes("تعارض") && (await client.raw.query<{ data: any }>("SELECT data FROM edumaster_records WHERE collection='students' AND id=$1", [baseA.students[3]!.id])).rows[0]!.data.name !== "كتبتها النسخة A");
  void PgConflictError;
  /* النسخة الرئيسية (storage) ترى كتابة نسخة أخرى فوراً ثم تكتب فوقها بلا ضياع */
  const seen = await storage.getDatabase();
  check("النسخة الرئيسية ترى تعديل النسخة الأخرى", seen.students[2]!.name === "كتبتها النسخة B");
  await storage.updateDatabase((draft) => {
    draft.students[3]!.name = "كتبتها الرئيسية";
  });
  const finalDb = await storage.getDatabase();
  check("التعديلان معاً موجودان (لا كتابة ضائعة)", finalDb.students[2]!.name === "كتبتها النسخة B" && finalDb.students[3]!.name === "كتبتها الرئيسية");

  section("4) الإلحاق فقط على مستوى القاعدة");
  await storage.updateDatabase((draft) => {
    draft.messages.push({ id: "msg-pg-1", sectionId: draft.sections[0]!.id, teacherId: draft.sections[0]!.teacherId, studentIds: [], title: "t", body: "b", parentId: null, createdAt: new Date().toISOString(), readByTeacherAt: null } as never);
  });
  const codeGuard = await rejects(storage.updateDatabase((draft) => {
    draft.messages = [];
  }));
  check("حذف رسالة عبر التطبيق مرفوض (حارس الكود)", codeGuard !== null && codeGuard.includes("غير قابل للحذف"), codeGuard);
  const sqlDelete = await rejects(client.raw.query("DELETE FROM edumaster_records WHERE collection='messages' AND id='msg-pg-1'"));
  check("حذف الرسالة بـ SQL مباشر مرفوض (مشغّل القاعدة)", sqlDelete !== null && sqlDelete.includes("للإلحاق فقط"), sqlDelete);
  const sqlUpdateOk = await rejects(client.raw.query("UPDATE edumaster_records SET data = jsonb_set(data,'{readByTeacherAt}','\"2026-01-01T00:00:00Z\"') WHERE collection='messages' AND id='msg-pg-1'"));
  check("تحديث الحقول التشغيلية ممكن (الحذف وحده ممنوع)", sqlUpdateOk === null);

  await storage.updateDatabase((draft) => {
    const stamp = new Date().toISOString();
    draft.confidentialMessages.push({ id: "cfm-aaaaaaaaaaaa", isAnonymous: true, studentId: null, studentName: null, studentNumber: null, ticketHash: "h".repeat(43), subject: "عنوان سري", text: "نص سري طويل بما يكفي للاختبار", status: "new", replies: [], createdAt: stamp, updatedAt: stamp });
  });
  const confDelete = await rejects(client.raw.query("DELETE FROM edumaster_records WHERE collection='confidentialMessages' AND id='cfm-aaaaaaaaaaaa'"));
  check("حذف رسالة سرية بـ SQL مباشر مرفوض (مشغّل القاعدة)", confDelete !== null && confDelete.includes("للإلحاق فقط"), confDelete);
  const indexRows = await client.raw.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE tablename='edumaster_records'");
  const indexNames = indexRows.rows.map((row) => row.indexname);
  check("فهارس الإنتاج موجودة (users/groups/lectures/questions/sessions/diagnoses/attendance/confidential)", ["edumaster_users_email_idx", "edumaster_groups_teacher_idx", "edumaster_lectures_course_idx", "edumaster_questions_concept_idx", "edumaster_sessions_student_idx", "edumaster_diagnoses_student_idx", "edumaster_attendance_section_idx", "edumaster_confidential_status_idx"].every((name) => indexNames.includes(name)), indexNames);

  section("5) عزل الصفوف RLS لكل دور");
  const sectionRow = db1.sections.find((item) => item.studentIds.length > 0)!;
  const teacherUser = db1.users.find((user) => user.teacherId === sectionRow.teacherId)!;
  const studentUser = db1.users.find((user) => user.role === "student" && user.studentId && sectionRow.studentIds.includes(user.studentId))!;
  const otherStudent = sectionRow.studentIds.find((id) => id !== studentUser.studentId)!;
  const otherSection = db1.sections.find((item) => item.id !== sectionRow.id && item.teacherId !== sectionRow.teacherId) ?? db1.sections.find((item) => item.id !== sectionRow.id)!;
  const q = (tx: any, text: string, params?: unknown[]) => tx.query(text, params).then((r: any) => r.rows);

  const studentSees = await store.withReader({ scope: "student", userId: studentUser.id, studentId: studentUser.studentId!, sectionIds: [sectionRow.id] }, async (tx) => ({
    attempts: await q(tx, "SELECT DISTINCT student_id FROM edumaster_records WHERE collection='attempts'"),
    students: await q(tx, "SELECT id FROM edumaster_records WHERE collection='students'"),
    users: await q(tx, "SELECT id FROM edumaster_records WHERE collection='users'"),
    sections: await q(tx, "SELECT id FROM edumaster_records WHERE collection='sections'"),
    messages: await q(tx, "SELECT id FROM edumaster_records WHERE collection='messages'"),
    questions: await q(tx, "SELECT id FROM edumaster_records WHERE collection='questions'"),
    courses: await q(tx, "SELECT id FROM edumaster_records WHERE collection='courses'"),
  }));
  check("الطالب يرى محاولاته فقط", studentSees.attempts.length === 1 && studentSees.attempts[0].student_id === studentUser.studentId, studentSees.attempts);
  check("الطالب يرى صفه فقط في students وحسابه فقط في users", studentSees.students.length === 1 && studentSees.users.length === 1 && studentSees.users[0].id === studentUser.id);
  check("الطالب يرى مجموعته فقط ولا يرى الرسائل ولا بنك الأسئلة", studentSees.sections.length === 1 && studentSees.sections[0].id === sectionRow.id && studentSees.messages.length === 0 && studentSees.questions.length === 0);
  check("المراجع العامة (المساقات) متاحة للقراءة", studentSees.courses.length > 0);

  const teacherSees = await store.withReader({ scope: "teacher", userId: teacherUser.id, sectionIds: [sectionRow.id], studentIds: sectionRow.studentIds }, async (tx) => ({
    attempts: await q(tx, "SELECT DISTINCT section_id FROM edumaster_records WHERE collection='attempts'"),
    users: await q(tx, "SELECT id FROM edumaster_records WHERE collection='users'"),
    messages: await q(tx, "SELECT id FROM edumaster_records WHERE collection='messages'"),
    students: await q(tx, "SELECT id FROM edumaster_records WHERE collection='students'"),
    sections: await q(tx, "SELECT id FROM edumaster_records WHERE collection='sections'"),
    mastery: await q(tx, "SELECT DISTINCT student_id FROM edumaster_records WHERE collection='mastery'"),
  }));
  check("المدرس يرى محاولات مجموعته فقط", teacherSees.attempts.length === 1 && teacherSees.attempts[0].section_id === sectionRow.id, teacherSees.attempts);
  check("المدرس لا يرى حسابات غيره ويرى رسائل مجموعته", teacherSees.users.length === 1 && teacherSees.users[0].id === teacherUser.id && teacherSees.messages.length >= 1);
  check("المدرس يرى طلبة مجموعته وتقدّمهم فقط", teacherSees.students.length === sectionRow.studentIds.length && teacherSees.mastery.every((row: any) => sectionRow.studentIds.includes(row.student_id)) && teacherSees.sections.length === 1);

  const qaSees = await store.withReader({ scope: "qa", userId: "usr-qa" }, async (tx) => ({
    users: await q(tx, "SELECT id FROM edumaster_records WHERE collection='users'"),
    messages: await q(tx, "SELECT id FROM edumaster_records WHERE collection='messages'"),
    attempts: await q(tx, "SELECT 1 FROM edumaster_records WHERE collection='attempts' LIMIT 1"),
  }));
  check("ضمان الجودة يقرأ التحليلات لا الحسابات ولا الرسائل", qaSees.attempts.length === 1 && qaSees.users.length === 0 && qaSees.messages.length === 0);

  const confReaders = [
    await store.withReader({ scope: "student", userId: studentUser.id, studentId: studentUser.studentId!, sectionIds: [sectionRow.id] }, async (tx) => q(tx, "SELECT id FROM edumaster_records WHERE collection='confidentialMessages'")),
    await store.withReader({ scope: "teacher", userId: teacherUser.id, sectionIds: [sectionRow.id], studentIds: sectionRow.studentIds }, async (tx) => q(tx, "SELECT id FROM edumaster_records WHERE collection='confidentialMessages'")),
    await store.withReader({ scope: "qa", userId: "usr-qa" }, async (tx) => q(tx, "SELECT id FROM edumaster_records WHERE collection='confidentialMessages'")),
  ];
  check("الرسائل السرية محجوبة عن أدوار القراءة المقيَّدة (طالب/مدرس/جودة)", confReaders.every((rows) => rows.length === 0));

  const noScope = await store.withReader({ scope: "student", userId: "", studentId: null }, async (tx) => ({ attempts: await q(tx, "SELECT 1 FROM edumaster_records WHERE collection='attempts' LIMIT 1"), users: await q(tx, "SELECT 1 FROM edumaster_records WHERE collection IN ('users','messages') LIMIT 1") }));
  check("سياق بلا هوية ⇒ لا صفوف شخصية", noScope.attempts.length === 0 && noScope.users.length === 0);
  const forged = await store.withReader({ scope: "student", userId: studentUser.id, studentId: otherStudent, sectionIds: [otherSection.id] }, async (tx) => q(tx, "SELECT DISTINCT student_id FROM edumaster_records WHERE collection='attempts'"));
  check("الهوية المُمرَّرة هي ما يحدد الرؤية (الخلفية الموثوقة مسؤولة عن صدقها)", forged.length === 1 && forged[0].student_id === otherStudent);
  const writeAttempt = await rejects(store.withReader({ scope: "teacher", userId: teacherUser.id, sectionIds: [sectionRow.id], studentIds: [] }, async (tx) => tx.query("UPDATE edumaster_records SET data = '{}'::jsonb WHERE collection='sections'")));
  const readerTx = await rejects(client.transaction(async (tx) => {
    await tx.query("SET LOCAL ROLE edumaster_reader");
    await tx.query("DELETE FROM edumaster_records");
  }));
  check("الدور المقيَّد لا يكتب ولا يحذف (UPDATE/DELETE مرفوضان)", writeAttempt !== null && readerTx !== null, [writeAttempt, readerTx]);

  const appRole = await client.transaction(async (tx) => {
    await tx.query("SET LOCAL ROLE edumaster_app");
    const rows = await tx.query("SELECT count(*)::int AS n FROM edumaster_records WHERE collection='students'");
    return rows.rows[0] as { n: number };
  });
  check("دور الخادم edumaster_app يقرأ كل شيء رغم FORCE RLS", appRole.n === db1.students.length);
  await client.raw.exec("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='intruder') THEN CREATE ROLE intruder NOLOGIN; END IF; END $$; GRANT SELECT ON edumaster_records TO intruder;");
  const intruderRows = await client.transaction(async (tx) => {
    await tx.query("SET LOCAL ROLE intruder");
    return (await tx.query("SELECT 1 FROM edumaster_records LIMIT 1")).rows;
  });
  check("دور بلا سياسة (مثل anon) لا يرى أي صف حتى لو مُنح SELECT", intruderRows.length === 0);

  section("6) إعادة التهيئة تؤرشف السجل قبل المسح");
  await storage.resetDatabase();
  const archived = await client.raw.query<{ kind: string; data: any }>("SELECT kind, data FROM edumaster_archive");
  check("أرشيف دائم بالرسالة قبل المسح", archived.rows.length === 1 && archived.rows[0]!.data.messages.some((item: any) => item.id === "msg-pg-1"));
  const afterReset = await storage.getDatabase();
  check("القاعدة عادت لبيانات الانطلاق ورقم المراجعة تصاعدي", afterReset.messages.length === 0 && afterReset.meta.revision > finalDb.meta.revision);
  const statusDb = await storage.getDatabase();
  const status = await storage.buildSystemStatus(statusDb);
  check("حالة النظام تُظهر PostgreSQL", status.storage.mode === "postgres" && status.storage.persistent && status.storage.sizeBytes > 0, status.storage);

  await storage.useSqlClientForTests(null);
  console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
