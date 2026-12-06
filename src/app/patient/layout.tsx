import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { ShellSkeleton, WorkspaceShell } from "@/components/layout/workspace-shell";
import type { NavItem } from "@/components/layout/nav-link";
import { requireWorkspace } from "@/lib/auth/session";

/** The session is read inside Suspense (cacheComponents, D16). */
export default function PatientLayout({ children }: LayoutProps<"/patient">) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}

async function Shell({ children }: { children: React.ReactNode }) {
  const viewer = await requireWorkspace("patient");
  const t = await getTranslations("nav");
  const nav: NavItem[] = [
    { href: "/patient", label: t("home"), icon: "dashboard", exact: true },
    { href: "/patient/appointments", label: t("appointments"), icon: "appointments" },
    { href: "/patient/messages", label: t("messages"), icon: "messages" },
    { href: "/patient/record", label: t("record"), icon: "record" },
    { href: "/patient/sharing", label: t("sharing"), icon: "sharing" },
    { href: "/patient/privacy", label: t("privacy"), icon: "privacy" },
  ];
  return (
    <WorkspaceShell workspace="patient" viewer={viewer} nav={nav}>
      {children}
    </WorkspaceShell>
  );
}
