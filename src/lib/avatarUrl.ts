import type { UserAccount } from "@/types/edumaster";

/** رابط صورة البروفايل (مع رقم نسخة لكسر الكاش) أو null. وحدة نقية بلا اعتماديات كي يستوردها lib/auth بلا دورات. */
export function avatarUrlFor(user: Pick<UserAccount, "id" | "avatar" | "avatarUpdatedAt">): string | null {
  if (!user.avatar) return null;
  const version = user.avatarUpdatedAt ? Date.parse(user.avatarUpdatedAt) || 0 : 0;
  return `/api/profile/avatar/${encodeURIComponent(user.id)}?v=${version}`;
}
