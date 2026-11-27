/**
 * يعيد توليد `.data/db.json` من بيانات الانطلاق.
 * التشغيل: npm run db:reset
 */

import { getDataFilePath, resetDatabase } from "../src/lib/db/storage";

resetDatabase()
  .then((database) => {
    console.log(`تمت إعادة التهيئة: ${getDataFilePath()} (المراجعة ${database.meta.revision})`);
  })
  .catch((error: unknown) => {
    console.error("فشلت إعادة التهيئة:", error);
    process.exit(1);
  });
