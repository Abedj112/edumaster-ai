import { UserRound } from "lucide-react";

/** صورة المستخدم الدائرية؛ تعود لأيقونة المستخدم القديمة (نفس ألوانها) إن لم توجد صورة. */
export default function Avatar({ url, name, className = "h-9 w-9" }: { url?: string | null; name: string; className?: string }) {
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt={name} className={`${className} shrink-0 rounded-full border border-ink-200 bg-white object-cover`} loading="lazy" />
    );
  }
  return (
    <span className={`${className} flex shrink-0 items-center justify-center rounded-full bg-sky-700 text-white`} aria-hidden>
      <UserRound className="h-1/2 w-1/2" />
    </span>
  );
}
