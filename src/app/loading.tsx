import { Loader2 } from "lucide-react";

export default function Loading() {
  return (
    <div className="mx-auto flex max-w-7xl items-center justify-center gap-2 px-4 py-20 text-sm text-ink-500" role="status">
      <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> جارٍ التحميل…
    </div>
  );
}
