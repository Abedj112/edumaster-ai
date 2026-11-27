"use client";

/**
 * إدارة مجموعات المدرس كصفوف بسيطة: اسم المجموعة والمساق، عدد الطلبة، كود الانضمام، وأزرار الإدارة.
 * نهاية الفصل: «أرشفة» تحوّل المجموعة إلى قراءة فقط (تبقى بياناتها وملف Excel)، ثم «حذف نهائي» لا رجعة فيه
 * ولا يتم إلا لمجموعة مؤرشفة وبكتابة اسمها حرفياً. كل إجراء يعطي تغذية راجعة فورية.
 */

import { Archive, ArchiveRestore, BookOpen, Check, Copy, ImagePlus, Link2, Lock, LockOpen, Pencil, Plus, RefreshCw, Search, Share2, Trash2, TriangleAlert, UserMinus, Users, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import ActionMenu from "@/components/ActionMenu";
import Avatar from "@/components/Avatar";
import { EmptyState, SectionTitle, TONE_STYLES, TONES, type Tone } from "@/components/cards";
import IconTile from "@/components/IconTile";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { Button, Field, INPUT_CLASS, Modal, Spinner, useToast } from "@/components/ui";
import { invalidateGroups } from "@/components/useGroups";
import { fileToCoverDataUrl } from "@/lib/clientImage";
import type { GroupMember, GroupView } from "@/lib/groupViews";

interface GroupsResponse {
  groups: GroupView[];
  creatableCourses: Array<{ id: string; code: string; name: string }>;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }
}

/** رابط الدعوة يفتح تدفق انضمام الطالب: يسجّل دخوله ثم يُدخَل الكود تلقائياً في صفحته. */
function inviteLink(code: string): string {
  return `${window.location.origin}/student?code=${encodeURIComponent(code)}`;
}

function archivedOn(value: string | null): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("ar", { day: "numeric", month: "long", year: "numeric" }).format(new Date(value));
}

export default function GroupsPanel({ readOnly, onChanged }: { readOnly: boolean; onChanged: () => void | Promise<void> }) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const [data, setData] = useState<GroupsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** اسم المساق كما يكتبه المدرس (رقم المساق يُولَّد تلقائياً في الخادم: CRS-NNNN). */
  const [courseName, setCourseName] = useState("");
  const [name, setName] = useState("");
  const [capacity, setCapacity] = useState("100");
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRegen, setConfirmRegen] = useState<string | null>(null);
  const [justCreated, setJustCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editCourseName, setEditCourseName] = useState("");
  const [membersFor, setMembersFor] = useState<GroupView | null>(null);
  const [coverFor, setCoverFor] = useState<GroupView | null>(null);
  const [archiveFor, setArchiveFor] = useState<GroupView | null>(null);
  const [deleteFor, setDeleteFor] = useState<GroupView | null>(null);
  const [deleteStartFor, setDeleteStartFor] = useState<GroupView | null>(null);
  const formRef = useRef<HTMLElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await readResult<GroupsResponse>(await apiFetch("/api/groups"));
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل المجموعات");
      setData(result.data);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحميل المجموعات");
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const flashCopied = (key: string) => {
    setCopied(key);
    window.setTimeout(() => setCopied((current) => (current === key ? null : current)), 2000);
  };

  const create = async () => {
    setCreating(true);
    try {
      const response = await apiFetch("/api/groups", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ courseName: courseName.trim(), name: name.trim() || undefined, capacity: Number(capacity) || undefined }),
      });
      const result = await readResult<{ group: GroupView }>(response);
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر إنشاء المجموعة");
        return;
      }
      toast.success(`تم إنشاء المجموعة. رقم المساق ${result.data.group.courseCode} · كود الانضمام: ${result.data.group.inviteCode ?? ""}`);
      setJustCreated(result.data.group.id);
      setName("");
      setCourseName("");
      invalidateGroups();
      await load();
      await onChanged();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setCreating(false);
    }
  };

  const patch = async (group: GroupView, body: Record<string, unknown>, success: string): Promise<GroupView | null> => {
    setBusyId(group.id);
    try {
      const result = await readResult<{ group: GroupView; members: GroupMember[] }>(
        await apiFetch(`/api/groups/${encodeURIComponent(group.id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      );
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر تنفيذ الإجراء");
        return null;
      }
      toast.success(success);
      invalidateGroups();
      await load();
      return result.data.group ?? group;
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
      return null;
    } finally {
      setBusyId(null);
      setConfirmRegen(null);
    }
  };

  const copy = async (key: string, text: string, message: string) => {
    if (await copyText(text)) {
      flashCopied(key);
      toast.success(message);
    } else {
      toast.error("تعذّر النسخ تلقائياً؛ انسخ النص يدوياً");
    }
  };

  const share = async (group: GroupView) => {
    if (!group.inviteCode) return;
    const text = `انضم إلى مجموعة «${group.name}» (${group.courseName}) في EduMaster AI.\nالكود: ${group.inviteCode}\nأو افتح الرابط: ${inviteLink(group.inviteCode)}`;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: `دعوة إلى ${group.name}`, text });
        return;
      } catch (reason) {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
      }
    }
    await copy(`share:${group.id}`, text, "تم نسخ رسالة الدعوة، الصقها حيث تشاء");
  };

  const saveName = async (group: GroupView) => {
    const next = editName.trim();
    if (!next) {
      toast.error("اكتب اسماً للمجموعة");
      return;
    }
    const nextCourseName = editCourseName.trim();
    if (!nextCourseName) {
      toast.error("اسم المساق مطلوب");
      return;
    }
    if (next === group.name && nextCourseName === group.courseName) {
      setEditingId(null);
      return;
    }
    const updated = await patch(group, { action: "update", name: next, courseName: nextCourseName }, "تم حفظ تعديلات المجموعة");
    if (updated) setEditingId(null);
  };

  const focusCreate = () => {
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => nameRef.current?.focus(), 350);
  };

  const active = useMemo(() => (data?.groups ?? []).filter((group) => group.status !== "archived"), [data]);
  const archived = useMemo(() => (data?.groups ?? []).filter((group) => group.status === "archived"), [data]);

  if (error && !data) {
    return (
      <div className="card p-5 text-sm text-red-700" role="alert">
        {error}
        <Button className="ms-3" small onClick={() => void load()}>
          إعادة المحاولة
        </Button>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="card flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
        <Spinner className="h-5 w-5" /> جارٍ تحميل المجموعات…
      </div>
    );
  }

  const canCreate = !readOnly;

  return (
    <div className="space-y-8">
      {!readOnly ? (
        <section ref={formRef} className="card p-4 sm:p-5" aria-labelledby="create-group-title">
          <h2 id="create-group-title" className="flex items-center gap-2.5 text-base font-extrabold text-ink-900">
            <IconTile icon={Plus} tone="sky" size="sm" /> مجموعة جديدة
          </h2>
          <p className="mt-1 text-sm text-ink-600">اكتب اسم المساق، ثم أنشئ المجموعة وأرسل الكود لطلابك. رقم المساق يُولَّد تلقائياً، وينضم الطلاب بأنفسهم.</p>
          {canCreate ? (
            <form
              className="mt-4 grid gap-3 sm:grid-cols-2"
              onSubmit={(event) => {
                event.preventDefault();
                void create();
              }}
            >
              <Field label="اسم المساق">
                <input value={courseName} onChange={(event) => setCourseName(event.target.value)} className={INPUT_CLASS} placeholder="مثال: هياكل البيانات والخوارزميات" maxLength={80} required data-testid="course-name-input" />
              </Field>
              <p className="flex items-center gap-2 self-end rounded-xl border border-dashed border-ink-300 bg-ink-50 px-3 py-2.5 text-xs text-ink-600" data-testid="course-code-auto">
                <span className="font-semibold text-ink-700">رقم المساق</span>
                <span className="ltr rounded-md bg-white px-1.5 py-0.5 font-mono font-bold text-ink-500 ring-1 ring-ink-200">CRS-####</span>
                يُولَّد تلقائياً عند الإنشاء.
              </p>
              <Field label="اسم المجموعة (اختياري)">
                <input ref={nameRef} value={name} onChange={(event) => setName(event.target.value)} className={INPUT_CLASS} placeholder="مثال: شعبة الأحد صباحاً" maxLength={60} />
              </Field>
              <Field label="أقصى عدد للطلاب">
                <input type="number" min={1} max={500} value={capacity} onChange={(event) => setCapacity(event.target.value)} className={`${INPUT_CLASS} ltr`} />
              </Field>
              <div className="sm:col-span-2">
                <Button type="submit" tone="primary" busy={creating} disabled={!courseName.trim()}>
                  إنشاء المجموعة وتوليد الكود
                </Button>
              </div>
            </form>
          ) : (
            <p className="mt-3 rounded-lg bg-amber-700 p-3 text-sm text-white">لا توجد مساقات متاحة لقسمك لإنشاء مجموعات فيها. تواصل مع مسؤول النظام.</p>
          )}
        </section>
      ) : null}

      <section aria-labelledby="my-groups-title">
        <SectionTitle icon={Users} title={`${readOnly ? "المجموعات" : "مجموعاتي"} (${active.length})`} />
        {active.length === 0 ? (
          <EmptyState
            icon={Users}
            tone="violet"
            title={readOnly ? "لا توجد مجموعات" : "لا توجد مجموعات نشطة"}
            text={readOnly ? undefined : "أنشئ مجموعة لمساقك، وستحصل فوراً على كود تشاركه مع طلابك لينضموا."}
            actionLabel={readOnly || !canCreate ? undefined : "إنشاء مجموعة"}
            onAction={readOnly || !canCreate ? undefined : focusCreate}
          />
        ) : (
          <ul className="divide-y divide-ink-100 overflow-hidden rounded-2xl border border-ink-200 bg-white">
            {active.map((group) => {
              const busy = busyId === group.id;
              const editing = editingId === group.id;
              const tone = group.coverColor as Tone;
              return (
                <li key={group.id} className={`p-4 ${justCreated === group.id ? "bg-emerald-100" : ""}`} data-testid={`group-${group.id}`}>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                    {group.coverImage ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={group.coverImage} alt="" className="h-11 w-11 shrink-0 rounded-xl object-cover ring-1 ring-ink-200" />
                    ) : (
                      <IconTile icon={BookOpen} tone={tone} size="md" />
                    )}
                    <div className="min-w-0 flex-1 basis-56">
                      {editing ? (
                        <form
                          className="grid gap-1.5 sm:grid-cols-[1fr_1fr_8rem_auto]"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void saveName(group);
                          }}
                        >
                          <input value={editCourseName} onChange={(event) => setEditCourseName(event.target.value)} className={`${INPUT_CLASS} py-1.5`} maxLength={80} autoFocus aria-label="اسم المساق" placeholder="اسم المساق" onKeyDown={(event) => event.key === "Escape" && setEditingId(null)} />
                          <input value={editName} onChange={(event) => setEditName(event.target.value)} className={`${INPUT_CLASS} py-1.5`} maxLength={60} aria-label="اسم المجموعة" placeholder="اسم المجموعة" onKeyDown={(event) => event.key === "Escape" && setEditingId(null)} />
                          <span className="ltr flex items-center justify-center rounded-lg bg-ink-100 px-2 font-mono text-xs font-bold text-ink-600" title="رقم المساق يُولَّد تلقائياً ولا يُعدَّل" aria-label={`رقم المساق ${group.courseCode} (للقراءة فقط)`} data-testid="edit-course-code-readonly">
                            {group.courseCode}
                          </span>
                          <span className="flex gap-1.5">
                            <Button type="submit" small tone="success" busy={busy} aria-label="حفظ">
                              <Check className="h-4 w-4" aria-hidden />
                            </Button>
                            <Button small onClick={() => setEditingId(null)} aria-label="إلغاء">
                              <X className="h-4 w-4" aria-hidden />
                            </Button>
                          </span>
                        </form>
                      ) : (
                        <>
                          <h3 className="truncate text-base font-extrabold text-ink-900" data-testid="group-course-title">{group.courseName || group.courseCode}</h3>
                          <p className="truncate text-sm font-bold text-brand-800" data-testid="group-name-line">{group.name}</p>
                          <p className="truncate text-xs text-ink-500">
                            <span className="ltr inline-block font-semibold">{group.courseCode}</span>
                            {readOnly ? ` · ${group.teacherName}` : ""}
                          </p>
                        </>
                      )}
                    </div>

                    <p className="flex items-center gap-1.5 text-sm text-ink-700" title="عدد الطلبة / السعة">
                      <Users className="h-4 w-4 text-ink-400" aria-hidden />
                      <span className="ltr font-semibold">
                        {group.studentCount}/{group.capacity}
                      </span>
                    </p>

                    {group.inviteCode ? (
                      <div className="flex items-center gap-1 rounded-xl border border-dashed border-ink-300 bg-ink-50 ps-3">
                        <span className={`ltr select-all font-mono text-sm font-extrabold tracking-wider ${group.inviteEnabled ? "text-ink-900" : "text-ink-400 line-through"}`} data-testid={`invite-code-${group.id}`}>
                          {group.inviteCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => void copy(`code:${group.id}`, group.inviteCode ?? "", `تم نسخ الكود ${group.inviteCode ?? ""}`)}
                          className="rounded-lg p-2 text-ink-500 hover:bg-white hover:text-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
                          aria-label={`نسخ كود ${group.name}`}
                          data-testid={`copy-code-${group.id}`}
                        >
                          {copied === `code:${group.id}` ? <Check className="h-4 w-4 text-emerald-600" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
                        </button>
                      </div>
                    ) : null}

                    <div className="flex items-center gap-2">
                      <Button onClick={() => setMembersFor(group)} data-testid={`members-${group.id}`}>
                        <Users className="h-4 w-4" aria-hidden /> الطلاب
                      </Button>
                      {!readOnly ? (
                        <ActionMenu
                          label={`مزيد من خيارات ${group.name}`}
                          triggerTestId={`group-menu-${group.id}`}
                          items={[
                            { key: "edit", label: "تعديل الاسم والمساق", icon: Pencil, testId: `menu-edit-${group.id}`, onSelect: () => { setEditingId(group.id); setEditName(group.name); setEditCourseName(group.courseName); } },
                            ...(group.inviteCode
                              ? [
                                  { key: "copy-code", label: "نسخ كود الانضمام", icon: Copy, testId: `menu-copy-code-${group.id}`, onSelect: () => void copy(`code:${group.id}`, group.inviteCode ?? "", `تم نسخ الكود ${group.inviteCode ?? ""}`) },
                                  { key: "copy-link", label: "نسخ رابط الدعوة", icon: Link2, testId: `menu-copy-link-${group.id}`, onSelect: () => void copy(`link:${group.id}`, inviteLink(group.inviteCode ?? ""), "تم نسخ رابط الدعوة") },
                                  { key: "share", label: "إرسال الدعوة للطلاب", icon: Share2, testId: `menu-share-${group.id}`, onSelect: () => void share(group) },
                                ]
                              : []),
                            { key: "invite", label: group.inviteEnabled ? "إيقاف الانضمام" : "فتح الانضمام", icon: group.inviteEnabled ? Lock : LockOpen, testId: `menu-invite-${group.id}`, onSelect: () => void patch(group, { action: "set_invite", enabled: !group.inviteEnabled }, group.inviteEnabled ? "تم إيقاف الانضمام بالكود" : "تم فتح الانضمام بالكود") },
                            confirmRegen === group.id
                              ? { key: "regen", label: "تأكيد: الكود القديم سيتوقف", icon: RefreshCw, danger: true, testId: `menu-regen-confirm-${group.id}`, onSelect: () => void patch(group, { action: "regenerate_code" }, "تم توليد كود جديد؛ الكود القديم لم يعد يعمل") }
                              : { key: "regen", label: "كود جديد", icon: RefreshCw, keepOpen: true, testId: `menu-regen-${group.id}`, onSelect: () => { setConfirmRegen(group.id); window.setTimeout(() => setConfirmRegen((current) => (current === group.id ? null : current)), 5000); } },
                            { key: "cover", label: group.coverImage ? "تغيير الصورة" : "إضافة صورة", icon: ImagePlus, testId: `menu-cover-${group.id}`, onSelect: () => setCoverFor(group) },
                            { key: "archive", label: "أرشفة المجموعة (نهاية الفصل)", icon: Archive, separatorBefore: true, testId: `archive-${group.id}`, onSelect: () => setArchiveFor(group) },
                            { key: "delete", label: "حذف المجموعة…", icon: Trash2, danger: true, testId: `menu-delete-${group.id}`, onSelect: () => setDeleteStartFor(group) },
                          ]}
                        />
                      ) : null}
                    </div>
                  </div>
                  {!group.inviteEnabled && group.inviteCode ? <p className="mt-2 text-xs font-semibold text-amber-700">الانضمام بالكود متوقف حالياً.</p> : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {archived.length > 0 ? (
        <section aria-labelledby="archived-groups-title" data-testid="archived-groups">
          <SectionTitle icon={Archive} title={`المجموعات المؤرشفة (${archived.length})`} hint="للقراءة فقط. تبقى بياناتها وملف الحضور متاحَين، ويمكنك استعادتها أو حذفها نهائياً." />
          <ul className="divide-y divide-ink-100 overflow-hidden rounded-2xl border border-ink-200 bg-white">
            {archived.map((group) => (
              <li key={group.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4" data-testid={`archived-${group.id}`}>
                <IconTile icon={Archive} tone="slate" size="md" />
                <div className="min-w-0 flex-1 basis-56">
                  <h3 className="truncate text-base font-bold text-ink-800">{group.courseName || group.courseCode}</h3>
                  <p className="truncate text-sm font-semibold text-ink-700">{group.name}</p>
                  <p className="truncate text-xs text-ink-500">
                    <span className="ltr inline-block">{group.courseCode}</span> · أُرشفت {archivedOn(group.archivedAt)}
                  </p>
                </div>
                <p className="flex items-center gap-1.5 text-sm text-ink-600">
                  <Users className="h-4 w-4 text-ink-400" aria-hidden />
                  <span className="ltr">{group.studentCount}</span>
                </p>
                {!readOnly ? (
                  <div className="flex items-center gap-2">
                    <Button onClick={() => void patch(group, { action: "restore" }, "تمت استعادة المجموعة")} busy={busyId === group.id} data-testid={`restore-${group.id}`}>
                      <ArchiveRestore className="h-4 w-4" aria-hidden /> استعادة
                    </Button>
                    <Button tone="ghost" className="text-rose-700 hover:bg-rose-50" onClick={() => setDeleteFor(group)} data-testid={`delete-${group.id}`}>
                      <Trash2 className="h-4 w-4" aria-hidden /> حذف نهائي
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {membersFor ? (
        <MembersDialog
          group={membersFor}
          readOnly={readOnly || membersFor.status === "archived"}
          onClose={() => setMembersFor(null)}
          onCopyCode={() => void copy(`code:${membersFor.id}`, membersFor.inviteCode ?? "", `تم نسخ الكود ${membersFor.inviteCode ?? ""}`)}
          onChanged={async () => {
            await load();
            await onChanged();
          }}
        />
      ) : null}

      {coverFor ? (
        <CoverDialog
          group={coverFor}
          onClose={() => setCoverFor(null)}
          onSave={async (body) => {
            const updated = await patch(coverFor, { action: "set_cover", ...body }, "تم حفظ صورة المجموعة");
            if (updated) setCoverFor(null);
          }}
          busy={busyId === coverFor.id}
        />
      ) : null}

      {archiveFor ? (
        <Modal open onClose={() => setArchiveFor(null)} title={`أرشفة ${archiveFor.name}`}>
          <div className="space-y-4">
            <p className="text-sm leading-7 text-ink-700">عند الأرشفة تصبح المجموعة للقراءة فقط: تتوقف الاستطلاعات والكويزات وجلسات الحضور الجارية، ويُغلق الانضمام بالكود، وتبقى كل البيانات وملف Excel. يُخطَر الطلبة، ويجدونها في «الأرشيف» لديهم. يمكنك استعادتها لاحقاً.</p>
            <div className="flex justify-end gap-2 border-t border-ink-100 pt-3">
              <Button onClick={() => setArchiveFor(null)}>إلغاء</Button>
              <Button
                tone="primary"
                busy={busyId === archiveFor.id}
                onClick={() =>
                  void patch(archiveFor, { action: "archive" }, "أُرشفت المجموعة وأُخطر الطلبة").then((result) => {
                    if (result) setArchiveFor(null);
                  })
                }
                data-testid="archive-confirm"
              >
                <Archive className="h-4 w-4" aria-hidden /> أرشفة المجموعة
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}

      {deleteStartFor ? (
        <Modal open onClose={() => setDeleteStartFor(null)} title={`حذف ${deleteStartFor.name}`}>
          <div className="space-y-4">
            <p className="text-sm leading-7 text-ink-700">
              الحذف النهائي لا رجعة فيه، ولا يتم إلا لمجموعة <strong>مؤرشفة</strong> حمايةً لبيانات الطلبة وملف الحضور. سنؤرشف المجموعة أولاً (للقراءة فقط وبإخطار الطلبة)، ثم تنتقل مباشرة إلى تأكيد الحذف بكتابة اسمها. يمكنك التوقف بعد الأرشفة واستعادتها لاحقاً.
            </p>
            <div className="flex justify-end gap-2 border-t border-ink-100 pt-3">
              <Button onClick={() => setDeleteStartFor(null)}>إلغاء</Button>
              <Button
                tone="primary"
                busy={busyId === deleteStartFor.id}
                onClick={() =>
                  void patch(deleteStartFor, { action: "archive" }, "أُرشفت المجموعة وأُخطر الطلبة؛ أكمل الحذف النهائي").then((result) => {
                    if (result) {
                      setDeleteStartFor(null);
                      setDeleteFor(result);
                    }
                  })
                }
                data-testid="delete-start-confirm"
              >
                <Archive className="h-4 w-4" aria-hidden /> أرشفة ثم متابعة الحذف
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}

      {deleteFor ? (
        <DeleteDialog
          group={deleteFor}
          busy={busyId === deleteFor.id}
          onClose={() => setDeleteFor(null)}
          onConfirm={async (confirm) => {
            const result = await patch(deleteFor, { action: "delete", confirm }, "حُذفت المجموعة نهائياً");
            if (result) setDeleteFor(null);
          }}
        />
      ) : null}
    </div>
  );
}

/** حذف نهائي: لا يُفعَّل الزر إلا بعد كتابة اسم المجموعة حرفياً. */
function DeleteDialog({ group, busy, onClose, onConfirm }: { group: GroupView; busy: boolean; onClose: () => void; onConfirm: (confirm: string) => Promise<void> }) {
  const [typed, setTyped] = useState("");
  const matches = typed.trim().replace(/\s+/g, " ").toLowerCase() === group.name.trim().replace(/\s+/g, " ").toLowerCase();
  return (
    <Modal open onClose={onClose} title="حذف المجموعة نهائياً">
      <div className="space-y-4">
        <p className="flex items-start gap-2 rounded-xl bg-rose-700 p-3 text-sm leading-7 text-white">
          <TriangleAlert className="mt-1 h-4 w-4 shrink-0" aria-hidden />
          <span>
            سيُحذف كشف الحضور والكويزات والاستطلاعات والخطط العلاجية لمجموعة «{group.name}» وتُزال من قوائم طلبتها. لا يمكن التراجع. إن كنت تحتاج ملف Excel فنزّله قبل الحذف.
          </span>
        </p>
        <Field label={`اكتب اسم المجموعة للتأكيد: ${group.name}`}>
          <input value={typed} onChange={(event) => setTyped(event.target.value)} className={INPUT_CLASS} autoFocus autoComplete="off" data-testid="delete-confirm-input" />
        </Field>
        <div className="flex justify-end gap-2 border-t border-ink-100 pt-3">
          <Button onClick={onClose}>إلغاء</Button>
          <Button tone="danger" busy={busy} disabled={!matches} onClick={() => void onConfirm(typed)} data-testid="delete-confirm">
            <Trash2 className="h-4 w-4" aria-hidden /> حذف نهائي
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/* ───────────────────────── قائمة طلاب المجموعة ───────────────────────── */

function MembersDialog({
  group,
  readOnly,
  onClose,
  onCopyCode,
  onChanged,
}: {
  group: GroupView;
  readOnly: boolean;
  onClose: () => void;
  onCopyCode: () => void;
  onChanged: () => Promise<void>;
}) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const [members, setMembers] = useState<GroupMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await readResult<{ members: GroupMember[] }>(await apiFetch(`/api/groups/${encodeURIComponent(group.id)}`));
        if (cancelled) return;
        if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل قائمة الطلاب");
        setMembers(result.data.members);
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "تعذّر تحميل قائمة الطلاب");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiFetch, group.id]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!members) return [];
    if (!needle) return members;
    return members.filter((member) => `${member.name} ${member.studentNumber} ${member.email}`.toLowerCase().includes(needle));
  }, [members, query]);

  const remove = async (member: GroupMember) => {
    setRemovingId(member.id);
    try {
      const result = await readResult<{ members: GroupMember[] }>(
        await apiFetch(`/api/groups/${encodeURIComponent(group.id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "remove_student", studentId: member.id }),
        }),
      );
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر إخراج الطالب");
        return;
      }
      setMembers(result.data.members);
      setConfirmId(null);
      toast.success(`تم إخراج ${member.name} من المجموعة`);
      await onChanged();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <Modal open onClose={onClose} title={`طلاب ${group.name}`} wide>
      {error ? (
        <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
          {error}
        </p>
      ) : members === null ? (
        <p className="flex items-center justify-center gap-2 p-6 text-ink-500" role="status">
          <Spinner /> جارٍ تحميل الطلاب…
        </p>
      ) : members.length === 0 ? (
        <EmptyState
          icon={Users}
          title="لم ينضم أي طالب بعد"
          text="شارك كود المجموعة مع طلابك؛ سيظهرون هنا فور انضمامهم."
          actionLabel={group.inviteCode ? `نسخ الكود ${group.inviteCode}` : undefined}
          onAction={group.inviteCode ? onCopyCode : undefined}
        />
      ) : (
        <div className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden />
            <input value={query} onChange={(event) => setQuery(event.target.value)} className={`${INPUT_CLASS} ps-9`} placeholder="ابحث بالاسم أو الرقم الجامعي أو البريد" aria-label="بحث في الطلاب" />
          </div>
          <p className="text-xs text-ink-500" aria-live="polite">
            {visible.length} من {members.length} طالباً
          </p>
          <ul className="divide-y divide-ink-100 rounded-xl border border-ink-200">
            {visible.map((member) => (
              <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div className="flex min-w-0 items-center gap-2">
                  {member.avatarUrl ? <Avatar url={member.avatarUrl} name={member.name} className="h-9 w-9" /> : null}
                  <div className="min-w-0">
                  <p className="truncate font-bold text-ink-900">{member.name}</p>
                  <p className="ltr truncate text-xs text-ink-500">{member.studentNumber || member.email}</p>
                  </div>
                </div>
                {readOnly ? null : confirmId === member.id ? (
                  <span className="flex items-center gap-1.5">
                    <Button small tone="danger" busy={removingId === member.id} onClick={() => void remove(member)}>
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      تأكيد الإخراج
                    </Button>
                    <Button small onClick={() => setConfirmId(null)}>
                      إلغاء
                    </Button>
                  </span>
                ) : (
                  <Button small tone="ghost" onClick={() => setConfirmId(member.id)} aria-label={`إخراج ${member.name}`}>
                    <UserMinus className="h-3.5 w-3.5" aria-hidden />
                    إخراج
                  </Button>
                )}
              </li>
            ))}
            {visible.length === 0 ? <li className="p-4 text-center text-sm text-ink-500">لا نتائج مطابقة لبحثك.</li> : null}
          </ul>
          {readOnly ? null : <p className="text-xs text-ink-500">إخراج الطالب لا يحذف سجلّه التعليمي؛ يستطيع الانضمام مجدداً بالكود.</p>}
        </div>
      )}
    </Modal>
  );
}

/* ───────────────────────── غلاف المجموعة ───────────────────────── */

function CoverDialog({ group, onClose, onSave, busy }: { group: GroupView; onClose: () => void; onSave: (body: { color?: string; image?: string | null }) => Promise<void>; busy: boolean }) {
  const toast = useToast();
  const [color, setColor] = useState<Tone>(group.coverColor as Tone);
  const [image, setImage] = useState<string | null>(group.coverImage);
  const [processing, setProcessing] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const style = TONE_STYLES[color];

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setProcessing(true);
    try {
      setImage(await fileToCoverDataUrl(file));
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "تعذّر تجهيز الصورة");
    } finally {
      setProcessing(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <Modal open onClose={onClose} title={`غلاف ${group.name}`}>
      <div className="space-y-4">
        <div className={`relative h-36 overflow-hidden rounded-2xl bg-gradient-to-br ${style.gradient}`}>
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={image} alt="معاينة الغلاف" className="h-full w-full object-cover" />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center text-white/70">
              <BookOpen className="h-14 w-14" aria-hidden />
            </span>
          )}
        </div>

        <div>
          <p className="mb-2 text-sm font-bold text-ink-700">لون البطاقة</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="لون البطاقة">
            {TONES.map((item) => (
              <button
                key={item}
                type="button"
                role="radio"
                aria-checked={color === item}
                onClick={() => setColor(item)}
                className={`h-10 w-10 rounded-full border-2 transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${TONE_STYLES[item].swatch} ${color === item ? "scale-110 border-ink-800" : "border-white"}`}
                aria-label={item}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" id={`cover-file-${group.id}`} onChange={(event) => void pick(event.target.files?.[0])} />
          <Button busy={processing} onClick={() => fileRef.current?.click()}>
            <ImagePlus className="h-4 w-4" aria-hidden />
            {image ? "اختيار صورة أخرى" : "رفع صورة غلاف"}
          </Button>
          {image ? (
            <Button tone="ghost" onClick={() => setImage(null)}>
              <Trash2 className="h-4 w-4" aria-hidden />
              إزالة الصورة
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-ink-500">تُقصّ الصورة وتُضغط تلقائياً. الأفضل صورة عريضة (JPG أو PNG).</p>

        <div className="flex justify-end gap-2 border-t border-ink-100 pt-3">
          <Button onClick={onClose}>إلغاء</Button>
          <Button tone="primary" busy={busy} disabled={processing} onClick={() => void onSave({ color, image })}>
            حفظ الغلاف
          </Button>
        </div>
      </div>
    </Modal>
  );
}
