import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { ShellSkeleton, WorkspaceShell } from "@/components/layout/workspace-shell";
import type { NavItem } from "@/components/layout/nav-link";
import { requireWorkspace } from "@/lib/auth/session";

/** Platform licence verification officers (D23). Session read inside Suspense (D16). */
export default function VerificationLayout({ children }: LayoutProps<"/verification">) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}

async function Shell({ children }: { children: React.ReactNode }) {
  const viewer = await requireWorkspace("verification");
  const t = await getTranslations("nav");
  const nav: NavItem[] = [
    { href: "/verification", label: t("verification"), icon: "verification", exact: true },
  ];
  return (
    <WorkspaceShell workspace="verification" viewer={viewer} nav={nav}>
      {children}
    </WorkspaceShell>
  );
}
