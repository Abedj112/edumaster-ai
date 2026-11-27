/**
 * يغيّر اسم المساعد الظاهر للمستخدمين في كل المشروع دفعة واحدة.
 *
 *   npm run rename:assistant -- --to "الاسم الجديد"
 *
 * الاسم الحالي يُقرأ من src/lib/brand.ts. يُستبدل الاسم كلمةً كاملة فقط (مع بادئات الحروف الشائعة
 * ل/و/ف/ب/ك و«ـ»)، فلا تتأثر كلمات أخرى تحوي الأحرف نفسها. لا يمسّ المعرّفات البرمجية (nour*).
 * بعد التنفيذ شغّل `npm run typecheck` ثم `npm run db:reset` لتحديث بيانات الانطلاق المخزّنة.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const brandFile = path.join(root, "src/lib/brand.ts");

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const next = (argValue("--to") ?? "").trim();
if (!next || next.startsWith("--")) {
  console.error('✗ استخدم: npm run rename:assistant -- --to "الاسم الجديد"');
  process.exit(1);
}
if (next.length > 30 || /[\r\n<>{}`$\\]/.test(next)) {
  console.error("✗ الاسم غير صالح (حد أقصى 30 حرفاً وبلا رموز برمجية).");
  process.exit(1);
}

const brandSource = fs.readFileSync(brandFile, "utf8");
const match = brandSource.match(/ASSISTANT_NAME\s*=\s*"([^"]+)"/);
if (!match) {
  console.error("✗ لم أجد ASSISTANT_NAME في src/lib/brand.ts");
  process.exit(1);
}
const current = match[1];
if (current === next) {
  console.log(`الاسم الحالي هو «${next}» بالفعل.`);
  process.exit(0);
}

const TEXT_EXTENSIONS = new Set([".ts", ".tsx", ".md", ".mjs", ".css", ".json", ".example"]);
const TARGETS = ["src", "README.md", "CLAUDE.md", ".env.example", "scripts/mock-gemini.ts", "scripts/verify-rag.ts"];

function* walk(entry) {
  const full = path.join(root, entry);
  if (!fs.existsSync(full)) return;
  const stat = fs.statSync(full);
  if (stat.isDirectory()) {
    for (const child of fs.readdirSync(full)) yield* walk(path.join(entry, child));
  } else if (TEXT_EXTENSIONS.has(path.extname(full)) || path.basename(full) === ".env.example") {
    yield full;
  }
}

const escaped = current.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/* كلمة كاملة: لا يسبقها حرف إلا بادئة شائعة، ولا يليها حرف. */
const pattern = new RegExp(`(?<![\\p{L}\\p{M}])((?:[لوفبك]ـ?)?)${escaped}(?![\\p{L}\\p{M}])`, "gu");

let files = 0;
let replacements = 0;
for (const target of TARGETS) {
  for (const file of walk(target)) {
    if (file === brandFile) continue;
    const before = fs.readFileSync(file, "utf8");
    let count = 0;
    const after = before.replace(pattern, (_all, prefix) => {
      count += 1;
      return `${prefix}${next}`;
    });
    if (count > 0) {
      fs.writeFileSync(file, after, "utf8");
      files += 1;
      replacements += count;
    }
  }
}

fs.writeFileSync(brandFile, brandSource.replace(match[0], `ASSISTANT_NAME = "${next}"`), "utf8");
console.log(`✓ «${current}» ← «${next}»: ${replacements} موضعاً في ${files} ملفاً.`);
console.log("  شغّل: npm run typecheck  ثم  npm run db:reset  لتحديث بيانات الانطلاق المخزّنة.");
