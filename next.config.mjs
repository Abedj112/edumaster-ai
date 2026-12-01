/** @type {import('next').NextConfig} */
const isProduction = process.env.NODE_ENV === "production";

/* سياسة محتوى صارمة: لا سكربتات إلا من نفس الأصل (مع inline لازم لتهيئة Next.js دون nonce، وwasm لـ pdf.js)،
 * ولا اتصالات إلا بنفس الأصل وواجهات Google/Groq، ولا إطارات/كائنات إلا من نفس الموقع وblob: (عارض PDF)،
 * ولا قاعدة base ولا نماذج تُرسَل خارج الموقع، ولا تضمين للصفحات في مواقع أخرى (frame-ancestors 'none').
 * في التطوير فقط: 'unsafe-eval' وws: لأجل HMR. */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${isProduction ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.googleusercontent.com",
  "font-src 'self' data:",
  `connect-src 'self' https://generativelanguage.googleapis.com https://api.groq.com https://*.googleapis.com${isProduction ? "" : " ws: wss:"}`,
  "worker-src 'self' blob:",
  "media-src 'self' blob: data:",
  "frame-src 'self' blob:",
  "object-src 'self' blob:",
  "manifest-src 'self'",
  "base-uri 'self'",
  "form-action 'self' https://accounts.google.com",
  "frame-ancestors 'none'",
  ...(isProduction ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

/* مسار الملف الأصلي للمحاضرة هو الوحيد المسموح بتضمينه داخل نفس الموقع (عارض PDF الأصلي للمتصفح): X-Frame-Options: SAMEORIGIN.
 * بقية الصفحات والمسارات تبقى DENY وتحمل CSP أعلاه (frame-ancestors 'none'). المسار نفسه يضبط CSP خاصاً به (default-src 'none'). */
const LECTURE_FILE_PATH = "/api/lectures/:id/file";
const NOT_LECTURE_FILE = "api/lectures/[^/]+/file";

/* حدّ الرفع (يُدرَج في الواجهة وقت البناء): 4MB على Vercel لأن الدوال ترفض الطلبات الأكبر من ~4.5MB، و15MB خلاف ذلك. */
const uploadMb = (() => {
  const explicit = Number(process.env.EDUMASTER_MAX_UPLOAD_MB);
  if (Number.isFinite(explicit) && explicit >= 1) return String(Math.min(Math.floor(explicit), 50));
  return process.env.VERCEL ? "4" : "15";
})();

const nextConfig = {
  reactStrictMode: true,
  env: { NEXT_PUBLIC_MAX_UPLOAD_MB: uploadMb },
  poweredByHeader: false,
  /* مشغّل PostgreSQL يُحمَّل كحزمة Node خارجية (لا يُجمَّع داخل حزمة Webpack). */
  serverExternalPackages: ["pg"],
  /* خطوط pdf.js وخرائط الترميز (cmaps) ملفات بيانات لا يلتقطها تتبّع الملفات تلقائياً؛ تُضمَّن في دالة الرفع كي لا تفشل قراءة PDF عربي على Vercel. */
  outputFileTracingIncludes: {
    "/api/lectures/upload": ["./node_modules/pdfjs-dist/standard_fonts/**/*", "./node_modules/pdfjs-dist/cmaps/**/*"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      {
        source: `/((?!${NOT_LECTURE_FILE}$).*)`,
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
        ],
      },
      {
        /* ترويستا الإطار للملف الأصلي تُضبطان أيضاً داخل المسار نفسه (route.ts)؛ هذا ما يمنع DENY العام من الوصول إليه. */
        source: LECTURE_FILE_PATH,
        headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }],
      },
      {
        /* صفحات التطبيق لا تُخزَّن (زر «رجوع» بعد الخروج لا يعرض بيانات)؛ الملفات الثابتة المُجزَّأة تحتفظ بتخزينها. */
        source: "/((?!_next/static|_next/image|icon.svg|pdfjs/).*)",
        headers: [{ key: "Cache-Control", value: "no-store, max-age=0" }],
      },
      {
        /* أصول pdf.js (خطوط وcmaps وwasm) ثابتة لكل إصدار: تُخزَّن يوماً مع إعادة تحقق في الخلفية فلا تُحمَّل مع كل صفحة. */
        source: "/pdfjs/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
      {
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
    ];
  },
};

export default nextConfig;
