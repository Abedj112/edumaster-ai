/** @type {import('next').NextConfig} */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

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
