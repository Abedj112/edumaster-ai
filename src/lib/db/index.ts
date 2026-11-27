/**
 * واجهة طبقة البيانات الموحَّدة — كل كود التطبيق يستورد من هنا (أو من الملفات المجاورة) ولا يعرف أي خلفية يعمل عليها:
 *   • PostgreSQL عبر DATABASE_URL (Neon / Supabase / Vercel Postgres / أي خادم) — الترحيلات تلقائية، فهارس وRLS وإلحاق فقط (pgSchema.ts).
 *   • ملف JSON محلي (.data/db.json) أو الذاكرة — للتطوير المحلي فقط عند غياب DATABASE_URL (policy.ts تحذّر في الإنتاج).
 * المشغّل: pg (حزمة node-postgres). خوادم Neon وSupabase تعمل بها عبر سلسلة الاتصال المجمَّعة (pooler) دون مشغّل إضافي.
 */

export {
  currentPgStore,
  getDataDir,
  getDataFilePath,
  getDatabase,
  getStorageInfo,
  replaceDatabase,
  resetDatabase,
  updateDatabase,
} from "@/lib/db/storage";
export { PgConflictError, PgStore, PgStoreError, createPgClient, databaseUrl, isPostgresConfigured, type SqlClient, type SqlTx } from "@/lib/db/pgStore";
export { MIGRATIONS, fullSqlScript } from "@/lib/db/pgSchema";
export { storageWarning, type StorageModeName } from "@/lib/db/policy";
