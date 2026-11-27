"use client";

/**
 * الملف الشخصي (طالب / مدرس / ضمان جودة): البيانات الأساسية + تغيير صورة البروفايل أو إزالتها.
 * الصورة تُضغط في المتصفح (256×256) ثم تُحفظ في حسابه وتظهر في الشريط الجانبي وعند التفاعل مع المدرس/الطلبة.
 */

import { Camera, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import Avatar from "@/components/Avatar";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { Button, Modal, Spinner, useToast } from "@/components/ui";
import { fileToAvatarDataUrl } from "@/lib/clientImage";
import type { ProfileView } from "@/lib/profile";

export default function ProfileDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { apiFetch, refresh } = useSession();
  const toast = useToast();
  const [profile, setProfile] = useState<ProfileView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await readResult<{ profile: ProfileView }>(await apiFetch("/api/profile"));
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الملف الشخصي");
      setProfile(result.data.profile);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحميل الملف الشخصي");
    }
  }, [apiFetch]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const save = async (avatar: string | null) => {
    setBusy(true);
    try {
      const result = await readResult<{ profile: ProfileView }>(
        await apiFetch("/api/profile", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ avatar }) }),
      );
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر حفظ الصورة");
        return;
      }
      setProfile(result.data.profile);
      toast.success(avatar === null ? "تمت إزالة الصورة" : "تم حفظ صورتك الشخصية");
      await refresh();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setBusy(false);
    }
  };

  const onPick = async (file: File | undefined) => {
    if (!file) return;
    try {
      setBusy(true);
      const dataUrl = await fileToAvatarDataUrl(file);
      await save(dataUrl);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "تعذّر قراءة الصورة");
      setBusy(false);
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="الملف الشخصي">
      {error && !profile ? (
        <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
          {error}
        </p>
      ) : !profile ? (
        <p className="flex items-center justify-center gap-2 p-6 text-ink-500" role="status">
          <Spinner /> جارٍ التحميل…
        </p>
      ) : (
        <div className="space-y-4" data-testid="profile-dialog">
          <div className="flex flex-col items-center gap-3 text-center">
            <Avatar url={profile.avatarUrl} name={profile.displayName} className="h-24 w-24" />
            <div>
              <p className="text-lg font-extrabold text-ink-900">{profile.displayName}</p>
              <p className="ltr break-all text-xs text-ink-500">{profile.email}</p>
              <span className="chip mt-1 bg-sky-700 text-white">{profile.roleLabel}</span>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => void onPick(event.target.files?.[0])} data-testid="avatar-input" aria-label="اختر صورة شخصية" />
              <Button tone="primary" busy={busy} onClick={() => fileRef.current?.click()}>
                <Camera className="h-4 w-4" aria-hidden />
                {profile.avatarUrl ? "تغيير الصورة" : "إضافة صورة"}
              </Button>
              {profile.avatarUrl ? (
                <Button tone="ghost" disabled={busy} onClick={() => void save(null)}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                  إزالة
                </Button>
              ) : null}
            </div>
            <p className="text-xs text-ink-500">JPG أو PNG أو WebP؛ تُقصّ الصورة مربعة وتُضغط تلقائياً.</p>
          </div>

          <dl className="divide-y divide-ink-100 rounded-xl border border-ink-200 bg-white text-sm">
            {profile.details.map((item) => (
              <div key={item.label} className="flex items-start justify-between gap-3 px-3 py-2">
                <dt className="shrink-0 font-semibold text-ink-600">{item.label}</dt>
                <dd className="min-w-0 text-end font-bold text-ink-900">{item.value}</dd>
              </div>
            ))}
            <div className="flex items-start justify-between gap-3 px-3 py-2">
              <dt className="shrink-0 font-semibold text-ink-600">آخر دخول</dt>
              <dd className="text-end text-ink-800">{profile.lastLoginAt ? new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short" }).format(new Date(profile.lastLoginAt)) : "—"}</dd>
            </div>
          </dl>
        </div>
      )}
    </Modal>
  );
}
