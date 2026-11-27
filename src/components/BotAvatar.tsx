/**
 * شخصية «مرشد»: روبوت ودود برأس مستدير وهوائي على شكل شرارة فكرة، بألوان هوية EduMaster (الأزرق + لمسة كهرمانية).
 * رسم SVG أصلي بلا صور خارجية؛ يُستخدم في المحادثة والتنبيهات. mood: idle | thinking | alert.
 */

export type BotMood = "idle" | "thinking" | "alert";

export default function BotAvatar({ className = "h-8 w-8", mood = "idle", title }: { className?: string; mood?: BotMood; title?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={`shrink-0 ${className}`} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title} data-testid="bot-avatar" data-mood={mood}>
      {title ? <title>{title}</title> : null}
      {/* هوائي الفكرة */}
      <path d="M32 17v-4" stroke="#1d4ed8" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M32 2.5l1.9 3.6 3.9.6-2.8 2.8.7 3.9-3.7-1.9-3.7 1.9.7-3.9-2.8-2.8 3.9-.6z" fill="#fbbf24" stroke="#f59e0b" strokeWidth=".8" strokeLinejoin="round" />
      {/* مسامير الأذنين */}
      <rect x="5" y="29" width="6" height="12" rx="3" fill="#1d4ed8" />
      <rect x="53" y="29" width="6" height="12" rx="3" fill="#1d4ed8" />
      {/* الرأس */}
      <rect x="9" y="17" width="46" height="39" rx="17" fill="#2563eb" />
      <rect x="9" y="17" width="46" height="14" rx="14" fill="#3b82f6" opacity=".55" />
      {/* لوحة الوجه */}
      <rect x="14.5" y="23.5" width="35" height="25.5" rx="12.5" fill="#eff6ff" />
      {/* العينان */}
      {mood === "thinking" ? (
        <>
          <circle cx="25" cy="34" r="4.2" fill="#1e3a8a" />
          <circle cx="39" cy="34" r="4.2" fill="#1e3a8a" />
          <circle cx="26.6" cy="32.4" r="1.5" fill="#fff" />
          <circle cx="40.6" cy="32.4" r="1.5" fill="#fff" />
          <path d="M20.5 27.5q4.5-2.6 9 0M34.5 27.5q4.5-2.6 9 0" stroke="#1e3a8a" strokeWidth="1.8" strokeLinecap="round" fill="none" />
          <circle cx="32" cy="42.5" r="2" fill="#1e3a8a" />
        </>
      ) : mood === "alert" ? (
        <>
          <circle cx="25" cy="34" r="4.8" fill="#1e3a8a" />
          <circle cx="39" cy="34" r="4.8" fill="#1e3a8a" />
          <circle cx="26.4" cy="32.6" r="1.7" fill="#fff" />
          <circle cx="40.4" cy="32.6" r="1.7" fill="#fff" />
          <path d="M20 27l8 2M44 27l-8 2" stroke="#1e3a8a" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M27 42h10" stroke="#1e3a8a" strokeWidth="2.2" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx="25" cy="34" r="4.2" fill="#1e3a8a" />
          <circle cx="39" cy="34" r="4.2" fill="#1e3a8a" />
          <circle cx="26.5" cy="32.5" r="1.5" fill="#fff" />
          <circle cx="40.5" cy="32.5" r="1.5" fill="#fff" />
          <path d="M26 41q6 5.5 12 0" stroke="#1e3a8a" strokeWidth="2.2" strokeLinecap="round" fill="none" />
        </>
      )}
      {/* الخدان */}
      <circle cx="20" cy="41" r="2.4" fill="#fbcfe8" opacity=".85" />
      <circle cx="44" cy="41" r="2.4" fill="#fbcfe8" opacity=".85" />
      {mood === "alert" ? (
        <g>
          <circle cx="52" cy="14" r="8" fill="#f59e0b" stroke="#fff" strokeWidth="2" />
          <path d="M52 9.5v5.5" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="52" cy="18.3" r="1.3" fill="#fff" />
        </g>
      ) : null}
    </svg>
  );
}
