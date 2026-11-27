/**
 * فحص جاهزية الدخول عبر Google قبل التشغيل الفعلي.
 *   npm run check:google [-- https://your-domain.example]
 *
 * يتحقق من: وجود GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET وشكلهما، وسر الجلسة، وقوائم المدرسين والنطاقات،
 * وعنوان العودة (redirect URI) الذي يجب تسجيله حرفياً في Google Cloud Console، ثم (إن توفرت الشبكة) يتصل بـ Google
 * بشفرة وهمية: الرد invalid_grant يعني أن المعرّف والسر مقبولان؛ invalid_client يعني أن أحدهما خاطئ.
 * يخرج بالرمز 1 عند وجود خلل يمنع الدخول.
 */

import fs from "node:fs";
import path from "node:path";

function loadEnvFile(): void {
  for (const name of [".env.local", ".env"]) {
    const file = path.resolve(process.cwd(), name);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!match || line.trim().startsWith("#")) continue;
      const key = match[1] as string;
      const value = (match[2] as string).replace(/^["']|["']$/g, "");
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}

let problems = 0;
function ok(message: string): void {
  console.log(`  ✓ ${message}`);
}
function bad(message: string): void {
  problems += 1;
  console.log(`  ✗ ${message}`);
}
function note(message: string): void {
  console.log(`  • ${message}`);
}

async function main(): Promise<void> {
  loadEnvFile();
  const origin = (process.argv[2] ?? process.env.EDUMASTER_PUBLIC_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  const id = process.env.GOOGLE_CLIENT_ID?.trim() ?? "";
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "";

  console.log("\n1) بيانات اعتماد Google");
  if (!id) bad("GOOGLE_CLIENT_ID غير مضبوط");
  else if (!/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/i.test(id)) bad("GOOGLE_CLIENT_ID لا يشبه معرّف Google (يجب أن ينتهي بـ .apps.googleusercontent.com)");
  else ok("GOOGLE_CLIENT_ID موجود وشكله سليم");
  if (!secret) bad("GOOGLE_CLIENT_SECRET غير مضبوط");
  else if (secret.length < 20) bad("GOOGLE_CLIENT_SECRET قصير بشكل مريب (نسخة ناقصة؟)");
  else ok("GOOGLE_CLIENT_SECRET موجود");

  console.log("\n2) الجلسة والأمان");
  const session = process.env.EDUMASTER_SESSION_SECRET?.trim() ?? "";
  if (session && /change[-_ ]?me|your[-_ ]?secret|replace[-_ ]?(me|this)|placeholder/i.test(session)) bad("EDUMASTER_SESSION_SECRET قيمة نموذجية معروفة (تُرفض تلقائياً وتتولد جلسات مؤقتة) — ولّد سراً حقيقياً");
  else if (session.length < 32) bad("EDUMASTER_SESSION_SECRET مطلوب في الإنتاج (32 حرفاً عشوائياً على الأقل؛ مثال: openssl rand -hex 32)");
  else ok("EDUMASTER_SESSION_SECRET طويل بما يكفي");
  if ((process.env.EDUMASTER_SEED ?? "").toLowerCase() === "demo") note("EDUMASTER_SEED=demo: بيانات تجريبية مفعّلة (للتطوير فقط، احذفه في الاستخدام الفعلي)");
  else ok("وضع البيانات الفعلية (قاعدة فارغة بلا بيانات وهمية)");

  console.log("\n3) من يصبح مدرساً؟");
  const instructors = (process.env.EDUMASTER_INSTRUCTOR_EMAILS ?? "").trim();
  if (!instructors) note("EDUMASTER_INSTRUCTOR_EMAILS فارغ: كل من يدخل سيُنشأ له حساب «طالب». أضف بريد المدرس (أو @نطاق-الكلية) ليُنشأ مدرساً عند أول دخول.");
  else ok(`قائمة المدرسين: ${instructors}`);
  const domains = (process.env.EDUMASTER_ALLOWED_EMAIL_DOMAINS ?? "").trim();
  if (domains) ok(`الدخول مقصور على: ${domains}`);
  else note("EDUMASTER_ALLOWED_EMAIL_DOMAINS غير مضبوط: يُسمح بأي حساب Google (اضبطه لقصر الدخول على بريد الجامعة).");

  console.log("\n4) عنوان العودة (Authorized redirect URI)");
  const redirect = process.env.GOOGLE_AUTH_REDIRECT_URI?.trim() || `${origin}/api/auth/google/callback`;
  console.log(`     سجّل هذا العنوان حرفياً في Google Cloud Console ← Credentials ← OAuth client:\n       ${redirect}`);
  if (/^http:\/\//.test(redirect) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(redirect)) bad("Google يرفض http خارج localhost: استخدم https في الإنتاج");
  else ok("البروتوكول مقبول");

  console.log("\n5) اتصال حقيقي بـ Google");
  if (!id || !secret) {
    note("تخطّي الاتصال: بيانات الاعتماد ناقصة");
  } else {
    try {
      const response = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code: "edumaster-config-check", client_id: id, client_secret: secret, redirect_uri: redirect, grant_type: "authorization_code" }).toString(),
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; error_description?: string };
      if (body.error === "invalid_grant") ok("Google قبل المعرّف والسر (رفض الشفرة التجريبية كما هو متوقع)");
      else if (body.error === "invalid_client") bad("Google رفض بيانات الاعتماد (invalid_client): تأكد من المعرّف والسر ونوع العميل Web application");
      else if (body.error === "redirect_uri_mismatch") bad("redirect_uri_mismatch: عنوان العودة غير مسجّل في Google Cloud");
      else note(`ردّ غير متوقع من Google: ${body.error ?? response.status} ${body.error_description ?? ""}`);
    } catch (error) {
      note(`تعذّر الاتصال بـ Google (${error instanceof Error ? error.message : "خطأ"}). تحقق من الشبكة/البروكسي ثم أعد الفحص من الخادم نفسه.`);
    }
  }

  console.log(problems === 0 ? "\nالنتيجة: لا مشاكل تمنع الدخول عبر Google.\n" : `\nالنتيجة: ${problems} مشكلة تمنع الدخول، أصلحها ثم أعد التشغيل.\n`);
  process.exit(problems === 0 ? 0 : 1);
}

void main();
