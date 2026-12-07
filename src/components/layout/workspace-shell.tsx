import Link from "next/link";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import { Logo } from "@/components/brand/logo";
import type { Viewer } from "@/lib/auth/session";
import { WORKSPACE_PATHS, type Workspace } from "@/lib/auth/roles";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { IDLE_COOKIE, minutesFromCookie } from "@/lib/security/idle";
import { IdleWatcher } from "./idle-watcher";
import { NavLink, type NavItem } from "./nav-link";
import { UserMenu } from "./user-menu";

function SkipLink({ label }: { label: string }) {
  return (
    <a
      href="#main"
      className="bg-primary text-primary-foreground sr-only z-50 rounded-md px-4 py-2 focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
    >
      {label}
    </a>
  );
}

/**
 * ARCHITECTURE §11 shells: patients get a top bar (desktop) and a bottom tab
 * bar (mobile); doctors and admins get a sidebar.
 */
export async function WorkspaceShell({
  workspace,
  viewer,
  nav,
  children,
}: {
  workspace: Workspace;
  viewer: Viewer;
  nav: NavItem[];
  children: React.ReactNode;
}) {
  const t = await getTranslations("common");
  const idleMinutes = minutesFromCookie((await cookies()).get(IDLE_COOKIE)?.value);
  const menu = (
    <div className="flex items-center gap-1">
      <IdleWatcher minutes={idleMinutes} />
      <NotificationBell workspace={workspace} />
      <UserMenu
        fullName={viewer.fullName}
        email={viewer.email}
        current={workspace}
        workspaces={viewer.workspaces}
      />
    </div>
  );

  if (workspace === "patient") {
    return (
      <div className="flex min-h-dvh flex-col pb-20 md:pb-0">
        <SkipLink label={t("skipToContent")} />
        <header className="bg-card/95 sticky top-0 z-40 border-b backdrop-blur">
          <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4 sm:px-6">
            <Link href={WORKSPACE_PATHS.patient} aria-label={t("appName")}>
              <Logo />
            </Link>
            <nav className="hidden flex-1 items-center gap-1 md:flex" aria-label="Main">
              {nav.map((item) => (
                <NavLink key={item.href} item={item} variant="top" />
              ))}
            </nav>
            <div className="ml-auto md:ml-0">{menu}</div>
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
          {children}
        </main>
        <nav
          className="bg-card/95 fixed inset-x-0 bottom-0 z-40 flex border-t pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
          aria-label="Main"
        >
          {nav.map((item) => (
            <NavLink key={item.href} item={item} variant="tab" />
          ))}
        </nav>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh">
      <SkipLink label={t("skipToContent")} />
      <aside className="bg-card sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r lg:flex">
        <div className="flex h-16 items-center border-b px-5">
          <Link href={WORKSPACE_PATHS[workspace]} aria-label={t("appName")}>
            <Logo />
          </Link>
        </div>
        <nav className="flex-1 space-y-1 p-3" aria-label="Main">
          {nav.map((item) => (
            <NavLink key={item.href} item={item} variant="sidebar" />
          ))}
        </nav>
        <p className="text-muted-foreground border-t px-5 py-3 text-xs">{t("devNotice")}</p>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bg-card/95 sticky top-0 z-40 flex h-16 items-center gap-4 border-b px-4 backdrop-blur sm:px-6">
          <Link href={WORKSPACE_PATHS[workspace]} className="lg:hidden" aria-label={t("appName")}>
            <Logo showText={false} />
          </Link>
          <nav className="flex gap-1 overflow-x-auto lg:hidden" aria-label="Main">
            {nav.map((item) => (
              <NavLink key={item.href} item={item} variant="top" />
            ))}
          </nav>
          <div className="ml-auto">{menu}</div>
        </header>
        <main id="main" className="w-full max-w-7xl flex-1 px-4 py-8 sm:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}

export function ShellSkeleton() {
  return (
    <div className="flex min-h-dvh items-center justify-center" aria-busy="true">
      <div className="bg-primary/20 size-8 animate-pulse rounded-lg" />
    </div>
  );
}
