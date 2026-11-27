"use client";

/**
 * عناصر تحكم هيكل التطبيق التي تحتاجها أشرطة المساحة المثبّتة (مثل زر الشريط الجانبي):
 * عندما يُحذف الشريط العلوي الأبيض في مساحة الطالب يعيش الزر داخل الشريط الأخضر الأول.
 */

import { PanelLeft, Menu } from "lucide-react";
import { createContext, useContext } from "react";

export interface ShellControls {
  desktop: boolean;
  collapsed: boolean;
  mobileOpen: boolean;
  toggleSidebar: () => void;
}

export const ShellControlsContext = createContext<ShellControls | null>(null);

export function useShellControls(): ShellControls | null {
  return useContext(ShellControlsContext);
}

/** زر فتح/طيّ الشريط الجانبي بأسلوب الأشرطة الخضراء (أبيض شفاف على تدرج داكن). */
export function SidebarToggleOnDark() {
  const shell = useShellControls();
  if (!shell) return null;
  const { desktop, collapsed, mobileOpen, toggleSidebar } = shell;
  return (
    <button
      type="button"
      onClick={toggleSidebar}
      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/20 text-white ring-1 ring-inset ring-white/40 transition hover:bg-white/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
      aria-label={desktop ? (collapsed ? "توسيع الشريط الجانبي" : "طيّ الشريط الجانبي") : "فتح القائمة"}
      aria-expanded={desktop ? !collapsed : mobileOpen}
      data-testid="sidebar-toggle"
    >
      {desktop ? <PanelLeft className="h-5 w-5" aria-hidden /> : <Menu className="h-5 w-5" aria-hidden />}
    </button>
  );
}
