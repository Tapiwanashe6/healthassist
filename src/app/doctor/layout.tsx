import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { ShellSkeleton, WorkspaceShell } from "@/components/layout/workspace-shell";
import type { NavItem } from "@/components/layout/nav-link";
import { requireWorkspace } from "@/lib/auth/session";

/** The session is read inside Suspense (cacheComponents, D16). */
export default function DoctorLayout({ children }: LayoutProps<"/doctor">) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}

async function Shell({ children }: { children: React.ReactNode }) {
  const viewer = await requireWorkspace("doctor");
  const t = await getTranslations("nav");
  const nav: NavItem[] = [
    { href: "/doctor", label: t("dashboard"), icon: "dashboard", exact: true },
    { href: "/doctor/appointments", label: t("schedule"), icon: "appointments" },
    { href: "/doctor/patients", label: t("patients"), icon: "patients" },
    { href: "/doctor/messages", label: t("messages"), icon: "messages" },
    { href: "/doctor/requests", label: t("requests"), icon: "requests" },
    { href: "/doctor/emergency", label: t("emergency"), icon: "emergency" },
    { href: "/doctor/profile", label: t("profile"), icon: "profile" },
  ];
  return (
    <WorkspaceShell workspace="doctor" viewer={viewer} nav={nav}>
      {children}
    </WorkspaceShell>
  );
}
