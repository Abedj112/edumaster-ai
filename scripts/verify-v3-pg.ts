/** يشغّل فحوص verify-v3 نفسها على PostgreSQL (PGlite). مغلّف يتجنب صيغة متغيرات البيئة غير المتوافقة مع ويندوز. */
process.env.EDUMASTER_TEST_DB = "pglite";
void import("./verify-v3");
