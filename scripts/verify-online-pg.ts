/** يشغّل فحوص verify-online نفسها على PostgreSQL (PGlite). */
process.env.EDUMASTER_TEST_DB = "pglite";
void import("./verify-online");
