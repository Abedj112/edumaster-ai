"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { readResult, useSession } from "@/components/session/SessionProvider";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import type { StudentQuizView } from "@/lib/liveQuiz";

export interface QuizzesState {
  live: StudentQuizView[];
  recent: StudentQuizView[];
}

/** استطلاع الكويزات: أسرع (3ث) أثناء وجود كويز مباشر أو عندما يكون القسم مفتوحاً. */
export function useStudentQuizzes(active: boolean): { state: QuizzesState | null; error: string | null; replace: (quiz: StudentQuizView) => void; reload: () => Promise<void> } {
  const { apiFetch, user } = useSession();
  const [state, setState] = useState<QuizzesState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const enabled = user?.role === "student";

  const reload = useCallback(async () => {
    if (!enabled) return;
    const mine = ++seq.current;
    try {
      const result = await readResult<QuizzesState>(await apiFetch("/api/live-quiz"));
      if (mine !== seq.current) return;
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الكويز");
      setState({ live: result.data.live, recent: result.data.recent });
      setError(null);
    } catch (reason) {
      if (mine === seq.current) setError(reason instanceof Error ? reason.message : "تعذّر تحميل الكويز");
    }
  }, [apiFetch, enabled]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useRealtimeRefresh(() => void reload(), ["notification"]);

  const hasLive = (state?.live.length ?? 0) > 0;
  useEffect(() => {
    if (!enabled) return undefined;
    const timer = window.setInterval(
      () => {
        if (document.visibilityState === "visible") void reload();
      },
      hasLive || active ? 3000 : 10_000,
    );
    return () => window.clearInterval(timer);
  }, [enabled, hasLive, active, reload]);

  const replace = useCallback((quiz: StudentQuizView) => {
    setState((current) => (current ? { ...current, live: current.live.map((item) => (item.id === quiz.id ? quiz : item)) } : current));
  }, []);

  return { state, error, replace, reload };
}

