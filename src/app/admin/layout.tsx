import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { HospitalSwitcher } from "@/components/admin/hospital-switcher";
import { ShellSkeleton, WorkspaceShell } from "@/components/layout/workspace-shell";
import type { NavItem } from "@/components/layout/nav-link";
import { getAdminContext } from "@/lib/admin/context";

/** The session is read inside Suspense (cacheComponents, D16). */
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}

async function Shell({ children }: { children: React.ReactNode }) {
  const { viewer, hospital, isPlatformAdmin } = await getAdminContext();
  const t = await getTranslations("nav");
  const nav: NavItem[] = [
    { href: "/admin", label: t("dashboard"), icon: "dashboard", exact: true },
  ];
  if (hospital) {
    nav.push(
      { href: "/admin/patients", label: t("patients"), icon: "patients" },
      { href: "/admin/appointments", label: t("appointments"), icon: "appointments" },
      { href: "/admin/schedules", label: t("schedules"), icon: "schedules" },
      { href: "/admin/doctors", label: t("doctors"), icon: "doctors" },
      { href: "/admin/departments", label: t("departments"), icon: "departments" },
      { href: "/admin/audit", label: t("audit"), icon: "audit" },
    );
  }
  nav.push(
    { href: "/admin/emergency", label: t("emergencyReviews"), icon: "emergency" },
    { href: "/admin/insights", label: t("insights"), icon: "insights" },
    { href: "/admin/security", label: t("security"), icon: "security" },
  );
  if (hospital || isPlatformAdmin)
    nav.push({ href: "/admin/integrations", label: t("integrations"), icon: "integrations" });
  if (isPlatformAdmin)
    nav.push(
      { href: "/admin/data-requests", label: t("dataRequests"), icon: "dataRequests" },
      { href: "/admin/hospitals", label: t("hospitals"), icon: "hospitals" },
      { href: "/admin/verifiers", label: t("verifiers"), icon: "verifiers" },
    );

  return (
    <WorkspaceShell workspace="admin" viewer={viewer} nav={nav}>
      {hospital && (
        <HospitalSwitcher hospitals={viewer.roles.admin_hospitals} currentId={hospital.id} />
      )}
      {children}
    </WorkspaceShell>
  );
}
