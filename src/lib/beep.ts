/**
 * أصوات التنبيه (Web Audio) بلا ملفات صوتية: نغمة «رسالة» ناعمة، ونغمة «تنبيه» أوضح.
 * تُحترم تفضيلات المستخدم (كتم/تشغيل يُحفظ في المتصفح، ويُبلَّغ عنه فوراً لتتحدّث الأزرار)،
 * وسياسة المتصفح التي تمنع الصوت قبل أي تفاعل: يُفتح السياق عند أول نقرة/لمسة/مفتاح.
 */

const KEY = "edumaster-sound";
const EVENT = "edumaster:sound-changed";

export function isSoundEnabled(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSoundEnabled(value: boolean): void {
  try {
    window.localStorage.setItem(KEY, value ? "on" : "off");
  } catch {
    /* التخزين غير متاح */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

/** اشتراك لحالة الكتم (يعمل مع useSyncExternalStore وبين التبويبات عبر حدث storage). */
export function subscribeSound(notify: () => void): () => void {
  window.addEventListener(EVENT, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(EVENT, notify);
    window.removeEventListener("storage", notify);
  };
}

let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  context ??= new Ctor();
  if (context.state === "suspended") void context.resume().catch(() => undefined);
  return context;
}

/** يفتح سياق الصوت عند أول تفاعل من المستخدم (سياسة التشغيل التلقائي في المتصفحات). */
export function installAudioUnlock(): () => void {
  if (typeof window === "undefined") return () => undefined;
  const unlock = (): void => {
    try {
      audio();
    } catch {
      /* لا بأس */
    }
    for (const name of ["pointerdown", "keydown", "touchstart"]) window.removeEventListener(name, unlock);
  };
  for (const name of ["pointerdown", "keydown", "touchstart"]) window.addEventListener(name, unlock, { passive: true });
  return () => {
    for (const name of ["pointerdown", "keydown", "touchstart"]) window.removeEventListener(name, unlock);
  };
}

type Note = readonly [offsetSeconds: number, hz: number, durationSeconds: number, peak: number];

function play(notes: readonly Note[], type: OscillatorType): void {
  if (!isSoundEnabled()) return;
  try {
    const ctx = audio();
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const [offset, hz, duration, peak] of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(peak, now + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + duration);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + duration + 0.03);
    }
  } catch {
    /* المتصفح منع الصوت قبل أي تفاعل: لا بأس */
  }
}

/** تنبيه عام (سؤال مجهول، إشعار نشاط): نغمتان صاعدتان واضحتان. */
export function playAlertSound(): void {
  play(
    [
      [0, 880, 0.18, 0.07],
      [0.14, 1175, 0.2, 0.07],
    ],
    "sine",
  );
}

/** رسالة جديدة: «تِنغ» ناعم بثلاث نغمات قصيرة مريحة. */
export function playMessageSound(): void {
  play(
    [
      [0, 659, 0.16, 0.06],
      [0.11, 880, 0.16, 0.06],
      [0.24, 1318, 0.3, 0.05],
    ],
    "triangle",
  );
}
