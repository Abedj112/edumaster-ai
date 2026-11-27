/**
 * فحص حذف الإشعارات (DELETE /api/notifications و /api/notifications/:id) ومركز الإشعارات، على PostgreSQL حقيقي (PGlite):
 *  ① القراءة: إشعارات الطالب الأحدث أولاً بعنوان ونص ومساق ووقت، وعدّاد غير المقروء، وعزل كل طالب عن غيره.
 *  ② حذف إشعار واحد: يحذفه وحده من edumaster_records ويؤرشف نسخة في edumaster_archive، ويعيد العدّاد المحدَّث.
 *  ③ حذف الكل: كل إشعارات الطالب فقط؛ إشعارات الآخرين باقية؛ تكرار الحذف آمن.
 *  ④ الصلاحيات: بلا جلسة 401، إشعار طالب آخر 404، مدرس/جودة 403، معرّف غريب 404.
 *  ⑤ المدرس: وارد الطلبة للقراءة والتعليم فقط (لا حذف) والسجل الدائم سليم.
 *  ⑥ الحماية الأساسية باقية: حذف بلا تصريح يُرفض في الكود وفي تريغر PostgreSQL، وسلامة البيانات لا تتدهور.
 * التشغيل: npm run verify:notifications
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.EDUMASTER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-notif-"));
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "7c3e9a1b5d2f4a6c8e0b2d4f6a8c0e1b3d5f7a9c1e3b5d7f9a1c3e5b7d9f0a2d";
for (const key of ["EDUMASTER_STORAGE", "DATABASE_URL", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "VERCEL"]) delete process.env[key];

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 500)}`}`);
  }
}
function section(title: string): void {
  console.log(`\n${title}`);
}

interface Item {
  id: string;
  title: string;
  message: string;
  courseName: string;
  createdAt: string;
  readAt: string | null;
  deletable: boolean;
  messageId?: string | null;
}
interface Feed {
  notifications: Item[];
  unread: number;
  role?: string;
}

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const { validateDatabase } = await import("../src/lib/integrity");
  const { createPgliteClient } = await import("./pglite-client");
  const listRoute = await import("../src/app/api/notifications/route");
  const oneRoute = await import("../src/app/api/notifications/[id]/route");
  const messagesRoute = await import("../src/app/api/messages/route");
  const directRoute = await import("../src/app/api/messages/direct/route");

  const client = await createPgliteClient();
  await storage.useSqlClientForTests(client);
  const db0 = await storage.getDatabase();
  const sami = db0.users.find((user) => user.id === "usr-demo-sami")!;
  const layan = db0.users.find((user) => user.id === "usr-demo-layan")!;
  const sara = db0.users.find((user) => user.id === "usr-demo-sara")!;
  const qa = db0.users.find((user) => user.role === "qa_admin")!;
  const grp = db0.sections.find((item) => item.teacherId === sami.teacherId && item.studentIds.includes(layan.studentId ?? "") && item.studentIds.includes(sara.studentId ?? ""))!;
  check("جهّزنا مدرساً وطالبين في مجموعة واحدة وضمان جودة", !!sami && !!layan && !!sara && !!qa && !!grp);

  const headersFor = (user: typeof sami, ip: string) => ({ host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", cookie: `${auth.SESSION_COOKIE}=${auth.createSessionToken(user).token}`, "x-forwarded-for": ip });
  const H = { teacher: headersFor(sami, "10.80.0.1"), layan: headersFor(layan, "10.80.0.2"), sara: headersFor(sara, "10.80.0.3"), qa: headersFor(qa, "10.80.0.4") };
  const url = "http://localhost:3000/api/notifications";
  const getFeed = async (headers: Record<string, string>): Promise<{ status: number; body: Feed }> => {
    const response = await listRoute.GET(new NextRequest(url, { headers }));
    return { status: response.status, body: (await response.json()) as Feed };
  };
  const delOne = (id: string, headers: Record<string, string> | null) => oneRoute.DELETE(new NextRequest(`${url}/${id}`, { method: "DELETE", headers: headers ?? { host: "localhost:3000" } }), { params: Promise.resolve({ id }) });
  const delAll = (headers: Record<string, string> | null) => listRoute.DELETE(new NextRequest(url, { method: "DELETE", headers: headers ?? { host: "localhost:3000" } }));
  const markAll = (headers: Record<string, string>) => listRoute.POST(new NextRequest(url, { method: "POST", headers, body: JSON.stringify({ all: true }) }));
  const sendFromTeacher = async (title: string, body: string): Promise<void> => {
    const response = await messagesRoute.POST(new NextRequest("http://localhost:3000/api/messages", { method: "POST", headers: H.teacher, body: JSON.stringify({ sectionId: grp.id, title, body }) }));
    if (response.status !== 201) throw new Error(`فشل إرسال الرسالة: ${response.status}`);
  };
  const count = async (sql: string, params: unknown[] = []): Promise<number> => (await client.raw.query<{ n: number }>(sql, params)).rows[0]!.n;
  const errors = async (): Promise<number> => validateDatabase(await storage.getDatabase()).errors;

  section("① القراءة والعزل");
  const baseline = (await getFeed(H.layan)).body.notifications.length;
  await sendFromTeacher("الرسالة الأولى", "نص الرسالة الأولى");
  await new Promise((resolve) => setTimeout(resolve, 15));
  await sendFromTeacher("الرسالة الثانية", "نص الرسالة الثانية");
  await new Promise((resolve) => setTimeout(resolve, 15));
  await sendFromTeacher("الرسالة الثالثة", "نص الرسالة الثالثة");
  const feed = await getFeed(H.layan);
  check("الطالب يرى إشعاراته (200)", feed.status === 200 && feed.body.notifications.length === baseline + 3, feed.body.notifications.length);
  const ordered = feed.body.notifications.every((item, index, list) => index === 0 || list[index - 1]!.createdAt >= item.createdAt);
  check("مرتّبة من الأحدث إلى الأقدم", ordered && feed.body.notifications[0]!.title === "الرسالة الثالثة", feed.body.notifications.map((item) => item.title));
  const first = feed.body.notifications[0]!;
  check("كل إشعار بعنوان ونص ومساق ووقت وعلم قابلية الحذف", !!first.title && !!first.message && first.courseName.length > 0 && !Number.isNaN(Date.parse(first.createdAt)) && first.deletable === true, first);
  check("الحقول القديمة باقية (messageId) لواجهة الرسائل", feed.body.notifications.every((item) => item.messageId !== undefined));
  check("عدّاد غير المقروء صحيح", feed.body.unread === feed.body.notifications.filter((item) => item.readAt === null).length && feed.body.unread >= 3, feed.body.unread);
  const saraFeed = await getFeed(H.sara);
  const saraBefore = saraFeed.body.notifications.length;
  check("كل طالب يرى إشعاراته فقط (لا تسريب بين طالبين)", !saraFeed.body.notifications.some((item) => feed.body.notifications.some((mine) => mine.id === item.id)));
  const read = await markAll(H.layan);
  check("تحديد الكل كمقروء ⇒ العدّاد 0", read.status === 200 && (await getFeed(H.layan)).body.unread === 0);

  section("② حذف إشعار واحد");
  const target = feed.body.notifications[1]!;
  const archiveBefore = await count("SELECT count(*)::int AS n FROM edumaster_archive WHERE kind = 'notification-delete'");
  const errorsBefore = await errors();
  const one = await delOne(target.id, H.layan);
  const oneBody = (await one.json()) as { ok?: boolean; deleted?: number; unread?: number; error?: string };
  check("DELETE /api/notifications/:id ⇒ 200 وdeleted=1 مع عدّاد محدَّث", one.status === 200 && oneBody.ok === true && oneBody.deleted === 1 && typeof oneBody.unread === "number", oneBody);
  const afterOne = await getFeed(H.layan);
  check("حُذف هو وحده (الباقي كما هو)", afterOne.body.notifications.length === baseline + 2 && !afterOne.body.notifications.some((item) => item.id === target.id));
  check("حُذف فعلاً من جدول Neon (edumaster_records)", (await count("SELECT count(*)::int AS n FROM edumaster_records WHERE collection = 'notifications' AND id = $1", [target.id])) === 0);
  check("وأُرشفت نسخة منه قبل الحذف في edumaster_archive", (await count("SELECT count(*)::int AS n FROM edumaster_archive WHERE kind = 'notification-delete'")) === archiveBefore + 1 && (await count("SELECT count(*)::int AS n FROM edumaster_archive WHERE kind = 'notification-delete' AND data::text LIKE $1", [`%${target.id}%`])) === 1);
  check("إشعارات الطالب الآخر لم تتأثر", (await getFeed(H.sara)).body.notifications.length === saraBefore);
  check("سلامة البيانات لم تتدهور", (await errors()) <= errorsBefore);
  check("حذفه مرة ثانية ⇒ 404", (await delOne(target.id, H.layan)).status === 404);

  section("④ الصلاحيات");
  const others = (await getFeed(H.sara)).body.notifications[0]!;
  check("بلا جلسة ⇒ 401 (حذف واحد وحذف الكل)", (await delOne(others.id, null)).status === 401 && (await delAll(null)).status === 401);
  check("حذف إشعار طالب آخر ⇒ 404 ولا يُحذف", (await delOne(others.id, H.layan)).status === 404 && (await getFeed(H.sara)).body.notifications.some((item) => item.id === others.id));
  check("معرّف غير موجود ⇒ 404", (await delOne("ntf-does-not-exist", H.layan)).status === 404);
  check("معرّف غير صالح ⇒ 404", (await delOne("a b/../c", H.layan)).status === 404);
  check("مدرس ⇒ 403 (حذف واحد وحذف الكل)", (await delOne(others.id, H.teacher)).status === 403 && (await delAll(H.teacher)).status === 403);
  check("ضمان الجودة ⇒ 403", (await delOne(others.id, H.qa)).status === 403 && (await delAll(H.qa)).status === 403);
  check("طلب من أصل غريب (CSRF) ⇒ 403", (await oneRoute.DELETE(new NextRequest(`${url}/${others.id}`, { method: "DELETE", headers: { ...H.sara, origin: "https://evil.example" } }), { params: Promise.resolve({ id: others.id }) })).status === 403);
  check("لم يُحذف شيء بعد المحاولات المرفوضة", (await getFeed(H.sara)).body.notifications.length === saraBefore);

  section("③ حذف الكل");
  const mine = (await getFeed(H.layan)).body.notifications.length;
  const all = await delAll(H.layan);
  const allBody = (await all.json()) as { ok?: boolean; deleted?: number; unread?: number };
  check("DELETE /api/notifications ⇒ 200 وdeleted = عدد إشعارات الطالب", all.status === 200 && allBody.ok === true && allBody.deleted === mine && allBody.unread === 0, allBody);
  const emptied = await getFeed(H.layan);
  check("قائمة الطالب فارغة والعدّاد 0", emptied.body.notifications.length === 0 && emptied.body.unread === 0);
  check("لا إشعار له في جدول Neon", (await count("SELECT count(*)::int AS n FROM edumaster_records WHERE collection = 'notifications' AND data->>'studentId' = $1", [layan.studentId])) === 0);
  check("إشعارات الطالب الآخر باقية كاملة", (await getFeed(H.sara)).body.notifications.length === saraBefore);
  check("أُرشفت نسخ المحذوفات", (await count("SELECT count(*)::int AS n FROM edumaster_archive WHERE kind = 'notification-delete'")) >= archiveBefore + 2);
  const again = await delAll(H.layan);
  check("حذف الكل مرة ثانية آمن (deleted=0)", again.status === 200 && ((await again.json()) as { deleted: number }).deleted === 0);
  check("سلامة البيانات لم تتدهور", (await errors()) <= errorsBefore);
  await sendFromTeacher("رسالة بعد الحذف", "تصل بشكل طبيعي");
  const fresh = await getFeed(H.layan);
  check("إشعار جديد بعد الحذف الكامل يصل ويُحتسب", fresh.body.notifications.length === 1 && fresh.body.unread === 1, fresh.body);

  section("⑤ المدرس: وارد للقراءة والتعليم فقط");
  const direct = await directRoute.POST(new NextRequest("http://localhost:3000/api/messages/direct", { method: "POST", headers: H.layan, body: JSON.stringify({ sectionId: grp.id, title: "سؤال من الطالبة", text: "هل يوجد موعد للمراجعة؟" }) }));
  check("الطالب يرسل رسالة للمدرس", direct.status === 201, direct.status);
  const inbox = await getFeed(H.teacher);
  const inboxItem = inbox.body.notifications.find((item) => item.title === "سؤال من الطالبة");
  check("المدرس يرى وارد الطلبة في مركز الإشعارات (غير قابل للحذف)", inbox.status === 200 && !!inboxItem && inboxItem.deletable === false && inbox.body.unread >= 1 && inbox.body.role === "instructor", inbox.body);
  const teacherMark = await markAll(H.teacher);
  check("تحديد الكل كمقروء للمدرس ⇒ العدّاد 0", teacherMark.status === 200 && (await getFeed(H.teacher)).body.unread === 0);
  check("رسالة الطالب ما زالت في السجل الدائم", (await storage.getDatabase()).messages.some((message) => message.title === "سؤال من الطالبة"));
  check("الطالب لا يرى وارد المدرس ولا يُحدّث غير إشعاراته (POST بمعرّف غريب 404)", (await listRoute.POST(new NextRequest(url, { method: "POST", headers: H.layan, body: JSON.stringify({ id: "ntf-not-mine" }) }))).status === 404);

  section("⑥ الحماية الأساسية باقية");
  const noPermit = await storage.updateDatabase((draft) => {
    draft.notifications = draft.notifications.filter((note) => note.studentId !== sara.studentId);
  }).then(() => null, (error: unknown) => (error instanceof Error ? error.message : String(error)));
  check("حذف إشعار بلا تصريح من الكود ⇒ مرفوض (الإلحاق فقط)", !!noPermit && /غير قابل للحذف/.test(noPermit), noPermit);
  check("وإشعارات الطالب الآخر ما زالت موجودة (ومعها رسالة ما بعد الحذف)", (await getFeed(H.sara)).body.notifications.length === saraBefore + 1);
  const sqlBlock = await client.raw.query("DELETE FROM edumaster_records WHERE collection = 'notifications'").then(() => null, (error: unknown) => (error instanceof Error ? error.message : String(error)));
  check("DELETE مباشر على القاعدة ⇒ يرفضه تريغر PostgreSQL", !!sqlBlock && /للإلحاق فقط|append|integrity/i.test(sqlBlock), sqlBlock);
  const wrongSet = await storage.updateDatabase((draft) => {
    draft.notifications = draft.notifications.filter((note) => note.studentId !== sara.studentId);
  }, { removableNotificationIds: new Set(["ntf-something-else"]) }).then(() => null, (error: unknown) => (error instanceof Error ? error.message : String(error)));
  check("التصريح بمعرّفات أخرى لا يفتح حذف غيرها", !!wrongSet && /غير قابل للحذف/.test(wrongSet), wrongSet);
  const tamper = await storage.updateDatabase((draft) => {
    const note = draft.notifications.find((item) => item.studentId === layan.studentId);
    if (note) note.message = "تم التلاعب";
  }).then(() => null, (error: unknown) => (error instanceof Error ? error.message : String(error)));
  check("تعديل نص إشعار ما زال مرفوضاً", !!tamper && /غير قابل للحذف أو التعديل/.test(tamper), tamper);
  check("سلامة البيانات النهائية", (await errors()) <= errorsBefore, validateDatabase(await storage.getDatabase()).issues.filter((issue) => issue.severity === "error").slice(0, 3));

  await client.end();
  console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
  fs.rmSync(process.env.EDUMASTER_DATA_DIR!, { recursive: true, force: true });
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
