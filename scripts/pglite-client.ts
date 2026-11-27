/**
 * عميل SQL فوق PGlite (PostgreSQL حقيقي يعمل داخل العملية) لاختبار طبقة PostgreSQL وسياسات RLS بلا خادم خارجي.
 * للاختبارات فقط (devDependency)؛ الإنتاج يستعمل pg عبر DATABASE_URL.
 */
import { PGlite } from "@electric-sql/pglite";

import type { SqlClient, SqlTx } from "../src/lib/db/pgStore";

export async function createPgliteClient(): Promise<SqlClient & { raw: PGlite }> {
  const db = new PGlite();
  await db.waitReady;
  return {
    raw: db,
    async transaction(fn, options) {
      return db.transaction(async (tx) => {
        if (options?.readOnly) await tx.query("SET TRANSACTION READ ONLY");
        const wrapper: SqlTx = {
          query: async <T,>(text: string, params?: readonly unknown[]) => {
            const result = await tx.query<T>(text, params ? [...params] : undefined);
            return { rows: result.rows as T[], rowCount: result.affectedRows ?? result.rows.length };
          },
          exec: async (text) => {
            await tx.exec(text);
          },
        };
        return fn(wrapper);
      });
    },
    end: () => db.close(),
  };
}
