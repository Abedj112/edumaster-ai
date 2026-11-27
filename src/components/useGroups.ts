"use client";

/**
 * مخزن مجموعات مشترك على مستوى الصفحة: مركز المجموعات ورأس المساحة وقوائم الاختيار في اللوحات كلها تقرأ من نسخة واحدة
 * بدل أن يطلب كل مكوّن `/api/groups` بنفسه (أقل طلبات وأقل إعادة رسم). الطلب المتزامن يُدمج في وعد واحد، والنسخة تُعتبر
 * طازجة لثوانٍ قليلة، و`invalidateGroups()` تُجبر التحديث بعد أي تعديل (إنشاء/انضمام/تغيير غلاف).
 */

import { useCallback, useEffect, useSyncExternalStore } from "react";

import { readResult, useSession } from "@/components/session/SessionProvider";
import type { GroupView } from "@/lib/groupViews";

interface Snapshot {
  groups: GroupView[] | null;
  error: string | null;
  at: number;
}

const FRESH_MS = 8000;
let snapshot: Snapshot = { groups: null, error: null, at: 0 };
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(next: Snapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = (): Snapshot => snapshot;
const getServerSnapshot = (): Snapshot => ({ groups: null, error: null, at: 0 });

/** يفرض أن يُجلب التحديث التالي من الخادم. */
export function invalidateGroups(): void {
  snapshot = { ...snapshot, at: 0 };
}

/** يمسح النسخة (عند تبديل الحساب/تسجيل الخروج) حتى لا تظهر مجموعات مستخدم سابق. */
export function resetGroups(): void {
  emit({ groups: null, error: null, at: 0 });
}

export function useGroups(): { groups: GroupView[] | null; error: string | null; reload: () => Promise<void> } {
  const { apiFetch, user } = useSession();
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const userId = user?.id ?? null;

  const reload = useCallback(
    async (force = true): Promise<void> => {
      if (!force && snapshot.groups && Date.now() - snapshot.at < FRESH_MS) return;
      if (inflight) return inflight;
      inflight = (async () => {
        try {
          const result = await readResult<{ groups: GroupView[] }>(await apiFetch("/api/groups"));
          if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل المجموعات");
          emit({ groups: result.data.groups, error: null, at: Date.now() });
        } catch (reason) {
          emit({ groups: snapshot.groups, error: reason instanceof Error ? reason.message : "تعذّر تحميل المجموعات", at: 0 });
        } finally {
          inflight = null;
        }
      })();
      return inflight;
    },
    [apiFetch],
  );

  useEffect(() => {
    if (userId) void reload(false);
  }, [userId, reload]);

  return { groups: state.groups, error: state.error, reload: useCallback(() => reload(true), [reload]) };
}
