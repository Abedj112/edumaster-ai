/** فحص الأسرار النموذجية (بلا اعتماديات، حتى يستوردها أي ملف دون دوائر استيراد). */

/**
 * أسرار نموذجية منسوخة من الوثائق (مثل قيمة .env.example) معروفة للجميع: قبولها يتيح تزوير الجلسات.
 * تُرفض ويُولَّد سر عشوائي بدلاً منها.
 */
export function isPlaceholderSecret(value: string): boolean {
  return /change[-_ ]?me|your[-_ ]?secret|replace[-_ ]?(me|this)|placeholder|^(secret|password|12345|test|example)/i.test(value) || /^(.)\1+$/.test(value);
}
