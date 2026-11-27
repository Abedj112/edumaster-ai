"use client";

/**
 * مجموعات الطالب: يعرض المجموعات المنضم إليها، ويتيح الانضمام بكتابة كود الدكتور (أو من رابط الدعوة).
 * بلا مجموعة ⇒ بطاقة بارزة بخطوات واضحة؛ ومعها ⇒ شريط مضغوط وزر «انضم لمجموعة أخرى».
 */

import { KeyRound, Plus, Users } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import Avatar from "@/components/Avatar";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { invalidateGroups, useGroups } from "@/components/useGroups";
import { Button, INPUT_CLASS, Spinner, useToast } from "@/components/ui";
import type { GroupView } from "@/lib/groupViews";

export interface JoinNotice {
  joined: string | null;
  group: string | null;
  joinError: string | null;
}

const JOIN_ERRORS: Record<string, string> = {
  invalid_code: "كود الانضمام غير صحيح. تأكد منه مع الدكتور.",
  invite_closed: "الانضمام إلى هذه المجموعة متوقف حالياً. اطلب من الدكتور فتحه.",
  group_full: "المجموعة ممتلئة. تواصل مع الدكتور.",
  already_in_course: "أنت منضم بالفعل إلى مجموعة أخرى في هذا المساق.",
  join_failed: "تعذّر الانضمام إلى المجموعة. حاول مرة أخرى.",
};

export default function GroupsBar({ initialCode, notice, onJoined, hubMode = false }: { initialCode: string | null; notice: JoinNotice; onJoined: () => void; hubMode?: boolean }) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const [code, setCode] = useState(initialCode ?? "");
  const [open, setOpen] = useState(Boolean(initialCode));
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const noticeShown = useRef(false);

  const { groups, reload } = useGroups();

  /* رسالة نتيجة الانضمام القادمة من تسجيل الدخول (مرة واحدة ثم تُنظَّف الرابط). */
  useEffect(() => {
    if (noticeShown.current) return;
    if (!notice.joined && !notice.joinError && !initialCode) return;
    noticeShown.current = true;
    if (notice.joined) {
      toast.success(notice.joined === "already" ? `أنت منضم بالفعل إلى «${notice.group ?? "المجموعة"}»` : `تم انضمامك إلى «${notice.group ?? "المجموعة"}»`);
    } else if (notice.joinError) {
      toast.error(JOIN_ERRORS[notice.joinError] ?? JOIN_ERRORS.join_failed ?? "تعذّر الانضمام");
    }
    if (notice.joined || notice.joinError || initialCode) window.history.replaceState(null, "", "/student");
  }, [notice, initialCode, toast]);

  const join = async (event: FormEvent) => {
    event.preventDefault();
    const value = code.trim();
    if (!value) {
      setFormError("اكتب كود الانضمام الذي أعطاك إياه الدكتور");
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const response = await apiFetch("/api/groups/join", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: value }) });
      const result = await readResult<{ alreadyMember: boolean; group: GroupView | null }>(response);
      if (!result.ok || !result.data) {
        setFormError(result.error ?? "تعذّر الانضمام");
        return;
      }
      const name = result.data.group?.name ?? "المجموعة";
      toast.success(result.data.alreadyMember ? `أنت منضم بالفعل إلى «${name}»` : `تم انضمامك إلى «${name}» 🎉`);
      setCode("");
      setOpen(false);
      invalidateGroups();
      await reload();
      onJoined();
    } catch {
      setFormError("تعذّر الاتصال بالخادم");
    } finally {
      setBusy(false);
    }
  };

  const form = (
    <form onSubmit={(event) => void join(event)} className="flex flex-col gap-2 sm:flex-row sm:items-start" noValidate>
      <div className="min-w-0 flex-1">
        <input
          value={code}
          onChange={(event) => {
            setCode(event.target.value.toUpperCase());
            setFormError(null);
          }}
          className={`${INPUT_CLASS} ltr text-center font-mono tracking-widest`}
          placeholder="CS201-7K3P"
          aria-label="كود الانضمام إلى المجموعة"
          aria-invalid={formError ? true : undefined}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={40}
        />
        {formError ? (
          <p role="alert" className="mt-1.5 text-xs font-semibold text-red-700">
            {formError}
          </p>
        ) : null}
      </div>
      <Button type="submit" tone="primary" busy={busy} disabled={!code.trim()} className="sm:w-auto">
        انضمام
      </Button>
    </form>
  );

  if (groups === null) {
    return (
      <p className="card flex items-center gap-2 p-3 text-sm text-ink-500" role="status">
        <Spinner /> جارٍ تحميل مجموعاتك…
      </p>
    );
  }

  if (groups.length === 0) {
    return (
      <section className="card border-brand-300 border-s-4 border-s-brand-700 bg-white p-5" aria-labelledby="join-title" data-testid="join-group-card">
        <div className="flex items-start gap-3">
          <span className="rounded-2xl bg-brand-600 p-3 text-white shadow-card">
            <KeyRound className="h-6 w-6" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="join-title" className="text-lg font-extrabold text-ink-900">
              انضم إلى مجموعة دكتورك
            </h2>
            <p className="mt-1 text-sm leading-7 text-ink-600">اطلب من الدكتور كود المجموعة (مثل CS201-7K3P) واكتبه هنا، وستظهر لك محاضراته فوراً.</p>
            <div className="mt-3 max-w-md">{form}</div>
          </div>
        </div>
      </section>
    );
  }

  if (hubMode) {
    return (
      <section aria-label="الانضمام إلى مجموعة" data-testid="groups-bar">
        <Button tone="primary" onClick={() => setOpen((value) => !value)} aria-expanded={open} data-testid="join-toggle">
          <Plus className="h-4 w-4" aria-hidden />
          انضم إلى مجموعة بكود
        </Button>
        {open ? <div className="card mt-3 max-w-md p-4">{form}</div> : null}
      </section>
    );
  }

  return (
    <section className="card p-3" aria-label="مجموعاتي" data-testid="groups-bar">
      <div className="flex flex-wrap items-center gap-2">
        <Users className="h-4 w-4 text-brand-600" aria-hidden />
        <span className="text-sm font-bold text-ink-700">مجموعاتي:</span>
        {groups.map((group) => (
          <span key={group.id} className="chip bg-brand-700 text-white" title={`${group.courseCode} — ${group.courseName} · ${group.teacherName}`}>
            {group.teacherAvatarUrl ? <Avatar url={group.teacherAvatarUrl} name={group.teacherName} className="h-5 w-5" /> : null}
            {group.name} · <span className="ltr inline-block">{group.courseCode}</span>
            {group.courseName ? ` — ${group.courseName}` : ""}
          </span>
        ))}
        <Button small tone="ghost" className="ms-auto" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          <Plus className="h-3.5 w-3.5" aria-hidden />
          انضم لمجموعة أخرى
        </Button>
      </div>
      {open ? <div className="mt-3 max-w-md">{form}</div> : null}
    </section>
  );
}
