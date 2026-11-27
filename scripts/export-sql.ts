/** يكتب db/postgres/001_init.sql من مصدر الحقيقة src/lib/db/pgSchema.ts (للصقه في Supabase SQL Editor). التشغيل: npm run db:sql */
import fs from "node:fs";
import path from "node:path";

import { fullSqlScript } from "../src/lib/db/pgSchema";

const target = path.join(process.cwd(), "db/postgres/001_init.sql");
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, fullSqlScript(), "utf8");
console.log(`كُتب ${path.relative(process.cwd(), target)}`);
