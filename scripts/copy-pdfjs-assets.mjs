/**
 * ينسخ أصول pdf.js التي يحتاجها العارض المدمج من node_modules/pdfjs-dist إلى public/pdfjs:
 *   cmaps/          خرائط الترميز (cMapUrl) — أساسية للخطوط غير المضمّنة والترميزات المسمّاة (عربي/CJK).
 *   standard_fonts/ الخطوط القياسية (standardFontDataUrl) — بديل Helvetica/Times/Arial حين لا يضمّن الـPDF خطوطه.
 *   wasm/           openjpeg وqcms (wasmUrl) — صور JPEG2000 وملفات الألوان ICC.
 *   iccs/           ملفات ICC المعرّفة مسبقاً (iccUrl).
 * يعمل تلقائياً بعد npm install (postinstall) وقبل البناء (prebuild) وقبل التشغيل المحلي (predev)، فلا حاجة لرفع هذه
 * الملفات الثنائية إلى GitHub (المجلد مُدرَج في .gitignore). نسخٌ آمن للتكرار: يتخطى إن كانت الأصول مطابقة للإصدار.
 *
 * الاستخدام:  node scripts/copy-pdfjs-assets.mjs [--soft]
 *   --soft : لا يُفشِل الأمر عند تعذّر النسخ (يُستخدم في postinstall كي لا ينكسر npm install؛ prebuild يعيد المحاولة بصرامة).
 * متغيرات اختيارية (للاختبار): EDUMASTER_PDFJS_SRC (مجلد pdfjs-dist) و EDUMASTER_PDFJS_OUT (مجلد الهدف).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const soft = process.argv.includes("--soft");
const source = path.resolve(process.env.EDUMASTER_PDFJS_SRC ?? path.join(root, "node_modules", "pdfjs-dist"));
const target = path.resolve(process.env.EDUMASTER_PDFJS_OUT ?? path.join(root, "public", "pdfjs"));
const FOLDERS = ["cmaps", "standard_fonts", "wasm", "iccs"];
const STAMP = ".version";

function stop(message) {
  console.error(`[pdfjs-assets] ${message}`);
  process.exit(soft ? 0 : 1);
}

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join("/"))
    .sort();
}

if (!fs.existsSync(path.join(source, "package.json"))) {
  stop(`لم يُعثر على pdfjs-dist في ${source} — شغّل npm install أولاً.`);
}
const version = JSON.parse(fs.readFileSync(path.join(source, "package.json"), "utf8")).version ?? "unknown";
const missingSource = FOLDERS.filter((folder) => listFiles(path.join(source, folder)).length === 0);
if (missingSource.length > 0) {
  stop(`مجلدات ناقصة داخل pdfjs-dist ${version}: ${missingSource.join(", ")}`);
}

const upToDate =
  fs.existsSync(path.join(target, STAMP)) &&
  fs.readFileSync(path.join(target, STAMP), "utf8").trim() === version &&
  FOLDERS.every((folder) => {
    const wanted = listFiles(path.join(source, folder));
    const have = listFiles(path.join(target, folder));
    return wanted.length === have.length && wanted.every((file, index) => file === have[index]);
  });

if (upToDate) {
  console.log(`[pdfjs-assets] أصول pdf.js ${version} محدّثة في ${path.relative(root, target) || target} — بدون نسخ.`);
  process.exit(0);
}

try {
  fs.mkdirSync(target, { recursive: true });
  let total = 0;
  for (const folder of FOLDERS) {
    const destination = path.join(target, folder);
    fs.rmSync(destination, { recursive: true, force: true });
    fs.cpSync(path.join(source, folder), destination, { recursive: true });
    total += listFiles(destination).length;
  }
  fs.writeFileSync(path.join(target, STAMP), `${version}\n`, "utf8");
  console.log(`[pdfjs-assets] نُسخ ${total} ملفاً من pdfjs-dist ${version} إلى ${path.relative(root, target) || target}.`);
} catch (error) {
  stop(`تعذّر نسخ الأصول: ${error instanceof Error ? error.message : String(error)}`);
}
