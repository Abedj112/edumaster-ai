"use client";

/**
 * هيكل التطبيق: شريط جانبي (Sidebar) قابل للطيّ على الشاشات الواسعة، ودرج منزلق على الهاتف.
 * يحلّ محلّ الشريط العلوي القديم؛ عناصر التنقل تأتي من navFor(role) بحسب دور المستخدم.
 */

import type { UserRole } from "@/types/edumaster";
import {
  BarChart3,
  BookOpen,
  Library,
  LayoutGrid,
  LockKeyhole,
  BrainCircuit,
  CalendarCheck,
  ClipboardCheck,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Mail,
  Map as MapIcon,
  Menu,
  PanelLeft,
  MessageCircleQuestion,
  Route,
  Settings,
  ShieldAlert,
  Sparkles,
  Users,
  UserRound,
  Video,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import AiSettingsModal from "@/components/AiSettingsModal";
import FloatingWidgets from "@/components/FloatingWidgets";
import Avatar from "@/components/Avatar";
import HebronLogo from "@/components/HebronLogo";
import ProfileDialog from "@/components/ProfileDialog";
import RealtimeNotifier from "@/components/RealtimeNotifier";
import { ShellControlsContext } from "@/components/ShellContext";
import SoundToggle, { SoundButton } from "@/components/SoundToggle";
import DeptHeadActivation from "@/components/auth/DeptHeadActivation";
import { useSession } from "@/components/session/SessionProvider";
import { useToast } from "@/components/ui";
import { resetGroups } from "@/components/useGroups";
import { ROLE_HOME } from "@/lib/demoAccounts";
import { getUnread, setUnread, subscribeUnread } from "@/lib/unreadStore";
import { isExamActive } from "@/lib/examGuard";
import { GROUP_PARAM, defaultTabFor, hrefForItem, isHubView, isNavActive, navFor, pageTitleFor, type NavGroup, type NavIcon, type NavItem } from "@/lib/navigation";
import { isTeacherRole } from "@/lib/roles";

const ICONS: Record<NavIcon, LucideIcon> = {
  hub: LayoutGrid,
  polls: BarChart3,
  library: Library,
  home: LayoutDashboard,
  groups: Users,
  questions: ClipboardCheck,
  quiz: Zap,
  ask: MessageCircleQuestion,
  messages: Mail,
  attendance: CalendarCheck,
  students: BarChart3,
  map: MapIcon,
  qa: ShieldAlert,
  status: LayoutDashboard,
  plans: Route,
  study: BookOpen,
  online: Video,
  confidential: LockKeyhole,
};

const ROLE_CHIP: Record<string, string> = {
  student: "bg-sky-700 text-white",
  instructor: "bg-emerald-700 text-white",
  dept_head: "bg-amber-700 text-white",
  qa_admin: "bg-violet-700 text-white",
};

/** عدد الرسائل غير المقروءة (للشارة على «الرسائل» وعنوان التبويب). */
function useUnread(): number {
  return useSyncExternalStore(subscribeUnread, getUnread, () => 0);
}

const STORAGE_KEY = "edumaster.sidebar.collapsed";

/** نقاط التوقف: الشريط مثبّت من md (768px)، ويُطوى تلقائياً تحت xl (1280px) ما لم يحفظ المستخدم تفضيلاً. */
function subscribeQuery(query: string, notify: () => void): () => void {
  const list = window.matchMedia(query);
  list.addEventListener("change", notify);
  return () => list.removeEventListener("change", notify);
}
function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (notify) => subscribeQuery(query, notify),
    () => window.matchMedia(query).matches,
    () => false,
  );
}

function NavLinks({ groups, collapsed, active, hrefOf, onNavigate }: { groups: NavGroup[]; collapsed: boolean; active: (item: NavItem) => boolean; hrefOf: (item: NavItem) => string; onNavigate: () => void }) {
  const unread = useUnread();
  return (
    <div className="space-y-4">
      {groups.map((group, index) => (
        <div key={`${group.heading ?? "main"}-${index}`}>
          {group.heading ? (
            collapsed ? (
              <hr className="mx-3 mb-2 border-white/15" />
            ) : (
              <p className="mb-1.5 px-3 text-[11px] font-extrabold tracking-wide text-brand-200/80">{group.heading}</p>
            )
          ) : null}
          <ul className="space-y-1">
            {group.items.map((item) => {
              const Icon = ICONS[item.icon];
              const isActive = active(item);
              return (
                <li key={`${item.path}:${item.tab ?? ""}`}>
                  <Link
                    href={hrefOf(item)}
                    onClick={onNavigate}
                    aria-current={isActive ? "page" : undefined}
                    title={collapsed ? item.label : undefined}
                    className={`group relative flex items-center gap-3 rounded-2xl px-2 py-1.5 text-sm font-bold transition duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-sun-300 ${
                      collapsed ? "justify-center" : ""
                    } ${isActive ? "bg-white text-brand-900 shadow-lg shadow-black/20" : "text-brand-50 hover:bg-white/10 hover:text-white"}`}
                  >
                    {isActive ? <span className="absolute inset-y-2 -end-1 w-1 rounded-full bg-sun-400" aria-hidden /> : null}
                    <span className={`relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset transition ${isActive ? "bg-gradient-to-br from-brand-400 to-brand-700 text-white ring-white/30 shadow-md" : "bg-white/10 text-brand-100 ring-white/15 group-hover:bg-white/15"}`} aria-hidden>
                      <Icon className="h-[19px] w-[19px]" strokeWidth={1.9} />
                      {item.icon === "messages" && unread > 0 ? <span className="absolute -end-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-coral-500 px-1 text-[10px] font-extrabold text-white ring-2 ring-brand-900">{unread > 9 ? "9+" : unread}</span> : null}
                    </span>
                    <span className={collapsed ? "sr-only" : "truncate"}>{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function ActiveNav({ groups, role, collapsed, onNavigate }: { groups: NavGroup[]; role: UserRole; collapsed: boolean; onNavigate: () => void }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = params.get("tab");
  const groupId = params.get(GROUP_PARAM);
  const fallback = defaultTabFor(role, pathname);
  return <NavLinks groups={groups} collapsed={collapsed} onNavigate={onNavigate} hrefOf={(item) => hrefForItem(item, groupId)} active={(item) => isNavActive(item, pathname, tab, fallback)} />;
}

/** الغلاف الخارجي: useSearchParams يتطلب Suspense؛ المحتوى لا يُخفى بل يُعرض بلا إطار حتى يجهز. */
export default function AppShell({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-dvh">{children}</div>}>
      <ShellInner>{children}</ShellInner>
    </Suspense>
  );
}

function ShellInner({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const { info, user, logout } = useSession();
  const desktop = useMedia("(min-width: 768px)");
  const wide = useMedia("(min-width: 1280px)");
  /** null = لا تفضيل محفوظ ⇒ يُحدَّد تلقائياً بحسب العرض. */
  const [pref, setPref] = useState<boolean | null>(null);
  const collapsed = pref ?? !wide;
  const [mobileOpen, setMobileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      setPref(stored === "1" ? true : stored === "0" ? false : null);
    } catch {
      /* التخزين المحلي غير متاح: نبقى مفتوحين */
    }
  }, []);

  const toggleCollapsed = useCallback(() => {
    const next = !collapsed;
    setPref(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      /* لا شيء */
    }
  }, [collapsed]);

  /* زر الشريط الواحد: درج على الشاشات الضيقة، وطيّ/توسيع على الواسعة. */
  const toggleSidebar = useCallback(() => {
    if (desktop) toggleCollapsed();
    else setMobileOpen((open) => !open);
  }, [desktop, toggleCollapsed]);

  useEffect(() => {
    setMobileOpen(false);
    setAccountOpen(false);
  }, [pathname, params]);

  /* عند تكبير النافذة يُغلق الدرج، وعند تبديل المستخدم تُصفَّر ذاكرة المجموعات المشتركة. */
  useEffect(() => {
    if (desktop) setMobileOpen(false);
  }, [desktop]);
  const userId = user?.id ?? null;
  useEffect(() => {
    resetGroups();
    setUnread(0);
  }, [userId]);
  const currentTab = params.get("tab");
  useEffect(() => {
    if (currentTab === "messages") setUnread(0);
  }, [currentTab, pathname]);
  const unreadCount = useUnread();
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\+?\)\s/, "");
    document.title = unreadCount > 0 ? `(${unreadCount}) ${base}` : base;
  }, [unreadCount, pathname, currentTab]);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const signOut = useCallback(async () => {
    if (isExamActive()) {
      toast.error("لا يمكنك تسجيل الخروج أثناء كويز جارٍ — أنهِ الكويز أولاً");
      return;
    }
    setAccountOpen(false);
    setMobileOpen(false);
    await logout();
    resetGroups();
    toast.info("تم تسجيل الخروج");
    router.replace("/login");
    router.refresh();
  }, [logout, router, toast]);


  const onLogin = pathname === "/login";
  if (onLogin || info === null || user === null) {
    return (
      <>
        {onLogin ? (
          <header className="print:hidden">
            <div className="mx-auto flex max-w-5xl items-center gap-2 px-4 py-3">
              <span className="rounded-xl bg-gradient-to-br from-brand-400 to-brand-700 p-1.5 text-white shadow-md">
                <BrainCircuit className="h-5 w-5" aria-hidden />
              </span>
              <span className="text-lg font-extrabold text-ink-900">
                EduMaster <span className="text-brand-600">AI</span>
              </span>
              <span className="mx-1 h-6 w-px bg-ink-300" aria-hidden />
              <HebronLogo className="h-9 w-9" />
            </div>
          </header>
        ) : null}
        {children}
      </>
    );
  }

  const groups = navFor(user.role);
  const aiOnline = info.ai.mode === "ai";
  const aiLabel = !aiOnline ? "المحرك الذكي المحلي" : info.ai.activeProvider === "gemini" ? "Gemini Live" : `${info.ai.activeProvider} Live`;
  const isStudent = user.role === "student";
  const hub = isHubView(user.role, pathname, params);
  const groupId = params.get(GROUP_PARAM);
  const closeDrawer = () => setMobileOpen(false);

  const accountPanel = (className: string) => (
    <div role="dialog" aria-label="الحساب" className={`card z-50 max-h-[70dvh] overflow-y-auto bg-white p-3 shadow-xl ${className}`}>
      <div className="flex items-center gap-2">
        <Avatar url={user.avatarUrl} name={user.displayName} className="h-12 w-12" />
        <div className="min-w-0">
          <p className="truncate font-bold text-ink-900">{user.displayName}</p>
          <p className="ltr break-all text-xs text-ink-500">{user.email}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={() => {
          setAccountOpen(false);
          setProfileOpen(true);
        }}
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-ink-200 bg-white px-2 py-2 text-xs font-bold text-ink-700 hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
        data-testid="open-profile"
      >
        <UserRound className="h-4 w-4" aria-hidden />
        الملف الشخصي وصورتي
      </button>
      {isStudent || isTeacherRole(user.role) ? <SoundToggle /> : null}
      <p className="mt-1 text-xs text-ink-500">
        {user.roleLabel}
        {user.demo ? " · حساب تجريبي" : ""}
      </p>
      <DeptHeadActivation onDone={() => setAccountOpen(false)} />
    </div>
  );

  const brand = (compact: boolean, dark = false) => (
    <Link href={ROLE_HOME[user.role]} className="flex min-w-0 items-center gap-2" aria-label="EduMaster AI — الرئيسية">
      <span className={`rounded-xl p-2 text-white shadow-md ${dark ? "bg-gradient-to-br from-sun-400 to-coral-500" : "bg-gradient-to-br from-brand-400 to-brand-700"}`}>
        <BrainCircuit className="h-5 w-5" aria-hidden />
      </span>
      {compact ? null : (
        <>
          <span className={`truncate text-lg font-extrabold ${dark ? "text-white" : "text-ink-900"}`}>
            EduMaster <span className={dark ? "text-sun-300" : "text-brand-600"}>AI</span>
          </span>
          <span className={`h-6 w-px shrink-0 ${dark ? "bg-white/25" : "bg-ink-300"}`} aria-hidden />
          <HebronLogo className="h-9 w-9" />
        </>
      )}
    </Link>
  );

  const settingsAndLogout = (compact: boolean, dark = false) => (
    <div className={`flex gap-2 ${compact ? "flex-col" : ""}`}>
      <button
        type="button"
        onClick={() => setSettingsOpen(true)}
        className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sun-300 ${dark ? "border-white/20 bg-white/10 text-white hover:bg-white/20" : "border-ink-200 bg-white text-ink-700 hover:bg-ink-50"}`}
        aria-label="الإعدادات"
        title="الإعدادات"
      >
        <Settings className="h-4 w-4" aria-hidden />
        {compact ? null : "الإعدادات"}
      </button>
      <button
        type="button"
        onClick={() => void signOut()}
        className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 ${dark ? "border-coral-300/40 bg-coral-500/20 text-coral-100 hover:bg-coral-500/35" : "border-rose-200 bg-rose-700 text-white hover:bg-rose-100"}`}
        aria-label="تسجيل الخروج"
        title="تسجيل الخروج"
      >
        <LogOut className="h-4 w-4" aria-hidden />
        {compact ? null : "خروج"}
      </button>
    </div>
  );

  const sidebar = (compact: boolean, drawer: boolean) => (
    <div className="flex h-full min-h-0 flex-col">
      <div className={`flex items-center gap-2 px-3 pb-3 pt-4 ${compact ? "justify-center" : "justify-between"}`}>
        {brand(compact, true)}
        {drawer ? (
          <button type="button" onClick={closeDrawer} className="rounded-lg p-2 text-brand-100 hover:bg-white/10" aria-label="إغلاق القائمة">
            <X className="h-5 w-5" aria-hidden />
          </button>
        ) : null}
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-3" aria-label="التنقل الرئيسي">
        <ActiveNav groups={groups} role={user.role} collapsed={compact} onNavigate={closeDrawer} />
      </nav>

      <div className="relative border-t border-white/10 bg-black/10 p-3">
        {!isStudent && !compact ? (
          <span className={`chip mb-2 w-full justify-center ${aiOnline ? "bg-emerald-300/20 text-emerald-100 ring-1 ring-emerald-300/40" : "bg-sun-300/20 text-sun-100 ring-1 ring-sun-300/40"}`} role="status">
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            {aiLabel}
          </span>
        ) : null}

        {accountOpen ? accountPanel("absolute inset-x-3 bottom-full mb-2") : null}

        <button
          type="button"
          onClick={() => setAccountOpen((value) => !value)}
          aria-expanded={accountOpen}
          title={compact ? user.displayName : undefined}
          className={`flex w-full items-center gap-2 rounded-2xl border border-white/20 bg-white/10 p-2 text-start text-white transition hover:bg-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-sun-300 ${compact ? "justify-center" : ""}`}
        >
          <Avatar url={user.avatarUrl} name={user.displayName} className="h-9 w-9" />
          {compact ? null : (
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-white">{user.displayName}</span>
              <span className={`chip mt-0.5 ${ROLE_CHIP[user.role] ?? "bg-ink-100 text-ink-700"}`}>{user.roleLabel}</span>
            </span>
          )}
        </button>

        <div className="mt-2">{settingsAndLogout(compact, true)}</div>
      </div>
    </div>
  );

  const overlays = (
    <>
      <AiSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <ProfileDialog open={profileOpen} onClose={() => setProfileOpen(false)} />
      {isTeacherRole(user.role) || user.role === "student" ? <RealtimeNotifier /> : null}
      <FloatingWidgets suppressed={mobileOpen} />
    </>
  );

  /* مركز المجموعات: شريط علوي فقط (شعاران + الحساب)، بلا شريط جانبي. */
  if (hub) {
    return (
      <div className="min-h-dvh">
        <header className="sticky top-0 z-30 border-b border-ink-200/80 bg-white/80 shadow-sm backdrop-blur-md print:hidden">
          <div className="mx-auto flex max-w-6xl items-center gap-3 px-3 py-2 sm:px-4">
            {brand(false)}
            <span className="flex-1" />
            {isTeacherRole(user.role) || isStudent ? <SoundButton /> : null}
            {!isStudent ? (
              <span className={`chip hidden sm:inline-flex ${aiOnline ? "bg-emerald-700 text-white" : "bg-amber-700 text-white"}`} role="status">
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                {aiLabel}
              </span>
            ) : null}
            <div className="relative">
              <button
                type="button"
                onClick={() => setAccountOpen((value) => !value)}
                aria-expanded={accountOpen}
                aria-label="الحساب"
                className="flex items-center gap-2 rounded-xl border border-ink-200 bg-white p-1.5 pe-3 transition-colors hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
                data-testid="hub-account"
              >
                <Avatar url={user.avatarUrl} name={user.displayName} className="h-8 w-8" />
                <span className="hidden max-w-[10rem] truncate text-sm font-bold text-ink-900 sm:block">{user.displayName}</span>
              </button>
              {accountOpen ? (
                <div className="absolute end-0 top-full mt-2 w-80 max-w-[calc(100vw-1.5rem)]">
                  {accountPanel("")}
                  <div className="card mt-2 bg-white p-2 shadow-xl">{settingsAndLogout(false)}</div>
                </div>
              ) : null}
            </div>
          </div>
        </header>
        {children}
        {overlays}
      </div>
    );
  }

  /* مساحة الطالب (/student): لا شريط علوي أبيض؛ الشريطان الأخضران مثبّتان في أعلى الصفحة ويحملان زر الشريط الجانبي. */
  const pinnedBars = isStudent && pathname === "/student";

  /* مساحة العمل: شريط جانبي مثبّت من md، ودرج تحتها، وزر تبديل دائم في الشريط العلوي. */
  return (
    <ShellControlsContext.Provider value={{ desktop, collapsed, mobileOpen, toggleSidebar }}>
    <div className="flex min-h-dvh">
      {desktop ? (
        <aside
          className={`sticky top-0 h-dvh shrink-0 bg-gradient-to-b from-brand-800 via-brand-900 to-brand-950 shadow-xl shadow-brand-950/20 transition-[width] duration-200 print:hidden ${collapsed ? "w-[5.25rem]" : "w-[17rem]"}`}
          aria-label="الشريط الجانبي"
          data-testid="sidebar"
          data-collapsed={collapsed ? "1" : "0"}
        >
          {sidebar(collapsed, false)}
        </aside>
      ) : null}

      {!desktop && mobileOpen ? (
        <div className="fixed inset-0 z-40 print:hidden">
          <button type="button" className="absolute inset-0 bg-brand-950/55 backdrop-blur-sm" aria-label="إغلاق القائمة" onClick={closeDrawer} />
          <aside className="absolute inset-y-0 start-0 w-72 max-w-[85vw] bg-gradient-to-b from-brand-800 via-brand-900 to-brand-950 shadow-2xl" aria-label="القائمة" data-testid="sidebar-drawer">
            {sidebar(false, true)}
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        {pinnedBars ? null : (
        <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-ink-200/80 bg-white/80 px-3 py-2 shadow-sm backdrop-blur-md print:hidden">
          <button
            type="button"
            onClick={toggleSidebar}
            className="rounded-lg p-2 text-ink-700 hover:bg-ink-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
            aria-label={desktop ? (collapsed ? "توسيع الشريط الجانبي" : "طيّ الشريط الجانبي") : "فتح القائمة"}
            aria-expanded={desktop ? !collapsed : mobileOpen}
            data-testid="sidebar-toggle"
          >
            {desktop ? <PanelLeft className="h-6 w-6" aria-hidden /> : <Menu className="h-6 w-6" aria-hidden />}
          </button>
          {desktop ? null : (
            <span className="rounded-lg bg-gradient-to-br from-brand-400 to-brand-700 p-1 text-white">
              <GraduationCap className="h-4 w-4" aria-hidden />
            </span>
          )}
          <span className="min-w-0 flex-1 truncate text-base font-extrabold text-ink-900">{pageTitleFor(pathname)}</span>
          {groupId ? (
            <Link href={ROLE_HOME[user.role]} className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-2.5 py-1.5 text-xs font-bold text-ink-700 hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400" data-testid="back-to-hub">
              <LayoutGrid className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">كل المجموعات</span>
            </Link>
          ) : null}
          {isTeacherRole(user.role) || isStudent ? <SoundButton /> : null}
          <HebronLogo className="h-8 w-8" />
        </header>
        )}
        <div className="min-w-0 flex-1" key={pathname}>
          <div className="page-rise">{children}</div>
        </div>
      </div>
      {overlays}
    </div>
    </ShellControlsContext.Provider>
  );
}
