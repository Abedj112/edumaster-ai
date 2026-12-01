"use client";

import { useEffect } from "react";

import { useSession } from "@/components/session/SessionProvider";
import { ASSIGNMENT_BADGE_REFRESH_EVENT, setAssignmentBadge } from "@/lib/assignmentBadgeStore";
import { isTeacherRole } from "@/lib/roles";

const POLL_MS = 60_000;

/** يجلب عدّاد شارة «الواجبات» للمدرس والطالب عند التنقل وكل دقيقة (والتبويب ظاهر) وعند أي تغيير في الواجبات. */
export function useAssignmentBadge(groupId: string | null): void {
  const { apiFetch, user } = useSession();
  const role = user?.role;
  const enabled = role === "student" || isTeacherRole(role);

  useEffect(() => {
    if (!enabled) {
      setAssignmentBadge(0);
      return undefined;
    }
    let alive = true;
    const load = async (): Promise<void> => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        const query = groupId ? `?sectionId=${encodeURIComponent(groupId)}` : "";
        const response = await apiFetch(`/api/assignments/summary${query}`);
        if (!response.ok) return;
        const body = (await response.json()) as { ok?: boolean; count?: number };
        if (alive && body.ok && typeof body.count === "number") setAssignmentBadge(body.count);
      } catch {
        /* الشارة اختيارية */
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    const onChange = (): void => void load();
    window.addEventListener(ASSIGNMENT_BADGE_REFRESH_EVENT, onChange);
    document.addEventListener("visibilitychange", onChange);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener(ASSIGNMENT_BADGE_REFRESH_EVENT, onChange);
      document.removeEventListener("visibilitychange", onChange);
    };
  }, [apiFetch, enabled, groupId]);
}
