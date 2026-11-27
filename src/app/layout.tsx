import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/cairo";
import "./globals.css";

import AppShell from "@/components/AppShell";
import RouteGuard from "@/components/session/RouteGuard";
import { SessionProvider } from "@/components/session/SessionProvider";
import { ToastProvider } from "@/components/ui";
import { tabGuardEnabled } from "@/lib/tabGuard";

export const metadata: Metadata = {
  title: {
    default: "EduMaster AI — منصة التعلّم التكيفي",
    template: "%s | EduMaster AI",
  },
  description:
    "منصة EduMaster AI: التلميذ الافتراضي مرشد، قفل نطاق الصفحات، التشخيص الرباعي للفجوات، المسار العلاجي، وضمان الجودة والتنبؤ بالتعثر.",
  applicationName: "EduMaster AI",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#2563eb",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body>
        <ToastProvider>
          <SessionProvider>
            <AppShell>
              <RouteGuard tabGuard={tabGuardEnabled()}>{children}</RouteGuard>
            </AppShell>
          </SessionProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
