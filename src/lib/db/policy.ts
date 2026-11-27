/**
 * سياسة التخزين في الإنتاج: PostgreSQL (DATABASE_URL) هو المسار الوحيد الموصى به للنشر.
 * الملف المحلي (.data/db.json) والذاكرة للتطوير المحلي فقط؛ إن شُغِّل الإنتاج بهما يظهر تحذير صريح للمسؤول
 * (لا يُمنع التشغيل حتى لا تتعطل منصات تملك قرصاً دائماً مثل Docker/Railway بمجلد مُركَّب).
 */

export type StorageModeName = "file" | "memory" | "postgres";

export function storageWarning(mode: StorageModeName, env: NodeJS.ProcessEnv = process.env): string | null {
  if (mode === "postgres" || env.NODE_ENV !== "production") return null;
  if (mode === "memory") {
    return "الإنتاج يعمل بتخزين الذاكرة: ستضيع كل البيانات عند إعادة تشغيل الخادم. اضبط DATABASE_URL (Neon أو Supabase) ثم أعد النشر.";
  }
  return "الإنتاج يعتمد قرصاً محلياً بدل PostgreSQL. تأكد أن مجلد EDUMASTER_DATA_DIR دائم (Volume)، أو اضبط DATABASE_URL (يُنصح به).";
}
