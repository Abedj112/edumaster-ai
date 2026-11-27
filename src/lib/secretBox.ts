/**
 * تشفير الأسرار المخزَّنة (رموز OAuth) بـ AES-256-GCM بمفتاح مشتق من سر الجلسة.
 * الصيغة: iv.tag.cipher (base64url). أي تلاعب أو تغيير للسر يُرجع null عند الفك.
 */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { deriveSecret } from "@/lib/auth";

const PURPOSE = "classroom-token-box";

export function sealSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveSecret(PURPOSE), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map((part) => part.toString("base64url")).join(".");
}

export function openSecret(sealed: string): string | null {
  const parts = sealed.split(".");
  if (parts.length !== 3) return null;
  try {
    const [iv, tag, encrypted] = parts.map((part) => Buffer.from(part, "base64url")) as [Buffer, Buffer, Buffer];
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = createDecipheriv("aes-256-gcm", deriveSecret(PURPOSE), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
