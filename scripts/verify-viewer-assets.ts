/**
 * فحص أصول عارض PDF (الحروف العربية المتصلة + الحدّة + التحميل):
 *  ① سكربت النسخ: ينسخ cmaps/standard_fonts/wasm/iccs من pdfjs-dist، آمن للتكرار، يصلح الملفات الناقصة، ويفشل بوضوح عند غياب المصدر (و--soft لا يُفشل).
 *  ② PdfCanvas: اتجاه LTR للـcanvas (سبب انفصال الحروف العربية)، ويمرّر cMapUrl + cMapPacked + standardFontDataUrl + wasmUrl، ويرسم بدقة devicePixelRatio بأبعاد مضبوطة وسقف للذاكرة.
 *  ③ DocumentViewer: زر «تحميل PDF» يشير إلى /api/lectures/:id/file بخاصية download.
 *  ④ package.json وnext.config وgitignore: postinstall/prebuild، تخزين مؤقت لـ/pdfjs، استثناؤه من no-store.
 * التشغيل: npm run verify:viewer
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(__dirname, "..");
const script = path.join(root, "scripts", "copy-pdfjs-assets.mjs");
const source = path.join(root, "node_modules", "pdfjs-dist");
const FOLDERS = ["cmaps", "standard_fonts", "wasm", "iccs"];

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail?: unknown): void {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.log(`  ✗ ${name}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 400)}`}`);
  }
}
function section(title: string): void {
  console.log(`\n${title}`);
}
function read(relative: string): string {
  return fs.readFileSync(path.join(root, relative), "utf8");
}
function count(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length;
}
function run(args: string[], env: Record<string, string>): { code: number | null; out: string } {
  const result = spawnSync(process.execPath, [script, ...args], { env: { ...process.env, ...env }, encoding: "utf8" });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

section("① سكربت نسخ أصول pdf.js");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-pdfjs-"));
const first = run([], { EDUMASTER_PDFJS_OUT: out });
check("النسخ الأول ينجح", first.code === 0, first.out);
for (const folder of FOLDERS) {
  const wanted = count(path.join(source, folder));
  check(`${folder}: ${wanted} ملفاً منسوخاً كاملاً`, wanted > 0 && count(path.join(out, folder)) === wanted, { wanted, have: count(path.join(out, folder)) });
}
check("ملف الإصدار مكتوب", fs.readFileSync(path.join(out, ".version"), "utf8").trim() === (JSON.parse(read("node_modules/pdfjs-dist/package.json")) as { version: string }).version);
check("cmaps تحوي ترميزات Identity والـUTF16", fs.existsSync(path.join(out, "cmaps", "UniJIS-UTF16-H.bcmap")));
check("الخطوط القياسية تحوي Liberation Sans", fs.existsSync(path.join(out, "standard_fonts", "LiberationSans-Regular.ttf")));
check("wasm يحوي openjpeg وqcms", fs.existsSync(path.join(out, "wasm", "openjpeg.wasm")) && fs.existsSync(path.join(out, "wasm", "qcms_bg.wasm")));

const probe = path.join(out, "cmaps", "UniJIS-UTF16-H.bcmap");
const stamp = fs.statSync(probe).mtimeMs;
const second = run([], { EDUMASTER_PDFJS_OUT: out });
check("التكرار يتخطى النسخ (بدون إعادة كتابة)", second.code === 0 && second.out.includes("بدون نسخ") && fs.statSync(probe).mtimeMs === stamp, second.out);

fs.rmSync(path.join(out, "standard_fonts", "LiberationSans-Regular.ttf"));
fs.writeFileSync(path.join(out, "cmaps", "stale-from-old-version.bcmap"), "x");
const third = run([], { EDUMASTER_PDFJS_OUT: out });
check("ملف ناقص أو زائد ⇒ يُعاد النسخ ويُصلَح", third.code === 0 && fs.existsSync(path.join(out, "standard_fonts", "LiberationSans-Regular.ttf")) && !fs.existsSync(path.join(out, "cmaps", "stale-from-old-version.bcmap")), third.out);

const missing = path.join(os.tmpdir(), "edumaster-no-pdfjs-here");
const strict = run([], { EDUMASTER_PDFJS_OUT: path.join(out, "x"), EDUMASTER_PDFJS_SRC: missing });
check("غياب pdfjs-dist ⇒ يفشل برمز 1 ورسالة عربية", strict.code === 1 && strict.out.includes("لم يُعثر على pdfjs-dist"), strict.out);
const soft = run(["--soft"], { EDUMASTER_PDFJS_OUT: path.join(out, "x"), EDUMASTER_PDFJS_SRC: missing });
check("--soft لا يكسر npm install", soft.code === 0 && soft.out.includes("لم يُعثر"), soft.out);

section("② PdfCanvas: الخطوط والدقة");
const canvas = read("src/components/viewer/PdfCanvas.tsx");
check("cMapUrl من /pdfjs/cmaps/ مع cMapPacked: true", canvas.includes("cMapUrl: `${ASSET_BASE}cmaps/`") && canvas.includes("cMapPacked: true") && canvas.includes('ASSET_BASE = "/pdfjs/"'));
check("standardFontDataUrl من /pdfjs/standard_fonts/", canvas.includes("standardFontDataUrl: `${ASSET_BASE}standard_fonts/`"));
check("wasmUrl وiccUrl", canvas.includes("wasmUrl: `${ASSET_BASE}wasm/`") && canvas.includes("iccUrl: `${ASSET_BASE}iccs/`"));
check("الدقة من window.devicePixelRatio وتتحدّث عند تغيّرها", canvas.includes("window.devicePixelRatio") && canvas.includes("(resolution: ${read()}dppx)") && canvas.includes("[ready, page, zoom, width, pixelRatio]"));
check("سقف مساحة الـcanvas", canvas.includes("MAX_CANVAS_PIXELS") && canvas.includes("MAX_CANVAS_SIDE"));
check("أبعاد الـcanvas مضبوطة (round) والعرض المنطقي = البكسلات ÷ المقياس", canvas.includes("Math.round(viewport.width * outputScale)") && canvas.includes("`${pixelWidth / outputScale}px`"));
check("اتجاه الـcanvas مثبَّت LTR (وإلا ورث RTL من الصفحة فتنفصل الحروف العربية)", canvas.includes('dir="ltr"') && canvas.includes('style={{ direction: "ltr" }}'));
check("تحذير في الـconsole إن غابت الأصول", canvas.includes("أصول pdf.js غير موجودة"));

section("③ زر التحميل");
const viewer = read("src/components/viewer/DocumentViewer.tsx");
check("زر «تحميل PDF» بـdownload ورابط /api/lectures/:id/file", viewer.includes('"تحميل PDF"') && viewer.includes("href={fileUrl}") && viewer.includes("download={lecture.fileName}") && viewer.includes("/file`"));
check("يظهر لكل من يملك الأصل (hasOriginal)", viewer.includes("{lecture.hasOriginal ? ("));

section("④ الإعداد");
const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
check("postinstall (soft) وprebuild وpredev تشغّل السكربت", pkg.scripts.postinstall === "node scripts/copy-pdfjs-assets.mjs --soft" && pkg.scripts.prebuild === "node scripts/copy-pdfjs-assets.mjs" && pkg.scripts.predev === "node scripts/copy-pdfjs-assets.mjs");
check("أمر يدوي pdfjs:assets", pkg.scripts["pdfjs:assets"] === "node scripts/copy-pdfjs-assets.mjs");
const config = read("next.config.mjs");
check("/pdfjs يُخزَّن مؤقتاً ومستثنى من no-store", config.includes('source: "/pdfjs/:path*"') && config.includes("public, max-age=86400") && config.includes("icon.svg|pdfjs/"));
check("المجلد المولَّد مُدرَج في .gitignore", read(".gitignore").split(/\r?\n/).includes("/public/pdfjs/"));

fs.rmSync(out, { recursive: true, force: true });
console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
process.exit(failed === 0 ? 0 : 1);
