/**
 * يولّد بيانات الانطلاق في الذاكرة ويفحص سلامتها وإحصاءاتها الأساسية.
 * التشغيل: npm run verify:seed
 */

import { createSeedDatabase } from "../src/data/seedData";
import { validateDatabase } from "../src/lib/integrity";
import { countCollections } from "../src/lib/db/storage";

const started = Date.now();
const db = createSeedDatabase(new Date());
const report = validateDatabase(db);

console.log("EduMaster AI — فحص بيانات الانطلاق");
console.log("─".repeat(48));
for (const { name, count } of countCollections(db)) {
  console.log(`${name.padEnd(18)} ${String(count).padStart(6)}`);
}
console.log("─".repeat(48));

const byStatus = new Map<string, number>();
for (const record of db.mastery) byStatus.set(record.status, (byStatus.get(record.status) ?? 0) + 1);
console.log("الإتقان:", Object.fromEntries(byStatus));

const planStatus = new Map<string, number>();
for (const plan of db.remedialPlans) planStatus.set(plan.status, (planStatus.get(plan.status) ?? 0) + 1);
console.log("الخطط العلاجية:", Object.fromEntries(planStatus));

const gapKinds = new Map<string, number>();
for (const diagnosis of db.diagnoses) gapKinds.set(diagnosis.primaryGap, (gapKinds.get(diagnosis.primaryGap) ?? 0) + 1);
console.log("أنواع الفجوات:", Object.fromEntries(gapKinds));

for (const department of db.qa.departments) {
  const risk = department.departmentRisk;
  console.log(
    `خطر القسم ${department.departmentId}: ${risk.riskScore} [${risk.confidenceInterval.lower}–${risk.confidenceInterval.upper}]`,
  );
}

const anchors = [
  ["ver-stu-layan-ds-bigo", true],
  ["ver-stu-ahmad-db-keys", false],
  ["ver-stu-dana-ml-bias", true],
] as const;
for (const [id, expected] of anchors) {
  const verification = db.verifications.find((item) => item.id === id);
  const ok = verification !== undefined && verification.passed === expected;
  console.log(`${ok ? "✓" : "✗"} ${id}: قبل ${verification?.before.score} → بعد ${verification?.after.score}`);
  if (!ok) report.issues.push({ severity: "error", collection: "verifications", id, message: "نتيجة الحالة المرجعية غير مطابقة" });
}

console.log("─".repeat(48));
for (const issue of report.issues.slice(0, 60)) {
  console.log(`[${issue.severity}] ${issue.collection}${issue.id ? `/${issue.id}` : ""}: ${issue.message}`);
}
const errors = report.issues.filter((issue) => issue.severity === "error").length;
console.log(`الأخطاء: ${errors} | التحذيرات: ${report.issues.length - errors} | ${Date.now() - started}ms`);
process.exit(errors === 0 ? 0 : 1);
