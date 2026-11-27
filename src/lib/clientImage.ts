/** تحويل صورة يختارها المدرس إلى غلاف مضغوط (JPEG ≈ 720×360) قبل إرسالها، كي لا تتضخم القاعدة. */

const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const TARGET_CHARS = 150_000;

export async function fileToCoverDataUrl(file: File): Promise<string> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("اختر صورة بصيغة JPG أو PNG أو WebP");
  if (file.size > MAX_SOURCE_BYTES) throw new Error("الصورة كبيرة جداً (الحد 10 ميغابايت)");
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("تعذّر قراءة الصورة"));
      element.src = url;
    });
    let width = 720;
    let quality = 0.82;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const height = Math.round(width / 2);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("المتصفح لا يدعم معالجة الصور");
      /* قصّ من الوسط بنسبة 2:1 (cover). */
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const drawWidth = image.naturalWidth * scale;
      const drawHeight = image.naturalHeight * scale;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      if (dataUrl.length <= TARGET_CHARS) return dataUrl;
      quality = Math.max(0.5, quality - 0.1);
      width = Math.max(360, Math.round(width * 0.85));
    }
    throw new Error("تعذّر ضغط الصورة بالحجم المطلوب، جرّب صورة أبسط");
  } finally {
    URL.revokeObjectURL(url);
  }
}

const AVATAR_TARGET_CHARS = 100_000;

/** صورة بروفايل: قصّ مربع من الوسط وتصغير إلى 256×256 JPEG مضغوط قبل الإرسال. */
export async function fileToAvatarDataUrl(file: File): Promise<string> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("اختر صورة بصيغة JPG أو PNG أو WebP");
  if (file.size > MAX_SOURCE_BYTES) throw new Error("الصورة كبيرة جداً (الحد 10 ميغابايت)");
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("تعذّر قراءة الصورة"));
      element.src = url;
    });
    let size = 256;
    let quality = 0.86;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("المتصفح لا يدعم معالجة الصور");
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, size, size);
      context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, size, size);
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      if (dataUrl.length <= AVATAR_TARGET_CHARS) return dataUrl;
      quality = Math.max(0.5, quality - 0.1);
      size = Math.max(128, Math.round(size * 0.85));
    }
    throw new Error("تعذّر ضغط الصورة بالحجم المطلوب، جرّب صورة أبسط");
  } finally {
    URL.revokeObjectURL(url);
  }
}
