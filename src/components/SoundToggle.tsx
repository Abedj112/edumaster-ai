"use client";

import { Volume2, VolumeX } from "lucide-react";
import { useSyncExternalStore } from "react";

import { isSoundEnabled, playMessageSound, setSoundEnabled, subscribeSound } from "@/lib/beep";

function useSoundOn(): boolean {
  return useSyncExternalStore(subscribeSound, isSoundEnabled, () => true);
}

/** زر كتم/تشغيل مضغوط يظهر دائماً في الشريط العلوي (نقرة واحدة، وتُسمع نغمة عند التشغيل). */
export function SoundButton() {
  const on = useSoundOn();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={on ? "كتم صوت التنبيهات" : "تشغيل صوت التنبيهات"}
      title={on ? "صوت التنبيهات: مفعّل (اضغط للكتم)" : "صوت التنبيهات: مكتوم (اضغط للتشغيل)"}
      onClick={() => {
        const next = !on;
        setSoundEnabled(next);
        if (next) playMessageSound();
      }}
      className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${on ? "border-brand-200 bg-brand-700 text-white hover:brightness-110" : "border-ink-200 bg-white text-ink-400 hover:bg-ink-50"}`}
      data-testid="sound-button"
    >
      {on ? <Volume2 className="h-5 w-5" aria-hidden /> : <VolumeX className="h-5 w-5" aria-hidden />}
    </button>
  );
}

/** نسخة كاملة بنص (داخل قائمة الحساب). */
export default function SoundToggle() {
  const on = useSoundOn();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => {
        const next = !on;
        setSoundEnabled(next);
        if (next) playMessageSound();
      }}
      className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-ink-200 bg-white px-2 py-2 text-xs font-bold text-ink-700 hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
      data-testid="sound-toggle"
    >
      {on ? <Volume2 className="h-4 w-4" aria-hidden /> : <VolumeX className="h-4 w-4" aria-hidden />}
      {on ? "نغمة التنبيهات: مفعّلة" : "نغمة التنبيهات: متوقفة"}
    </button>
  );
}
