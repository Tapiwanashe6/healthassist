import Link from "next/link";
import { ChevronDown, LogOut } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/i18n/language-switcher";
import { WORKSPACE_PATHS, type Workspace } from "@/lib/auth/roles";
import { signOut } from "@/server/actions/auth";

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join("") || "?"
  );
}

/** Disclosure menu: identity, workspace switching, language, sign out. */
export async function UserMenu({
  fullName,
  email,
  current,
  workspaces,
}: {
  fullName: string;
  email: string | null;
  current: Workspace;
  workspaces: Workspace[];
}) {
  const t = await getTranslations();
  const others = workspaces.filter((w) => w !== current);

  return (
    <details className="group relative">
      <summary className="hover:bg-muted flex cursor-pointer list-none items-center gap-2 rounded-full py-1 pr-2 pl-1 [&::-webkit-details-marker]:hidden">
        <span className="bg-primary text-primary-foreground flex size-8 items-center justify-center rounded-full text-xs font-semibold">
          {initials(fullName)}
        </span>
        <span className="hidden max-w-40 truncate text-sm font-medium sm:inline">{fullName}</span>
        <ChevronDown
          className="text-muted-foreground size-4 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="bg-popover absolute right-0 z-50 mt-2 w-72 space-y-3 rounded-xl border p-4 shadow-lg">
        <div>
          <p className="truncate font-medium">{fullName}</p>
          {email && <p className="text-muted-foreground truncate text-sm">{email}</p>}
        </div>
        {others.length > 0 && (
          <div className="space-y-1 border-t pt-3">
            <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              {t("workspaces.switchTo")}
            </p>
            {others.map((w) => (
              <Link
                key={w}
                href={WORKSPACE_PATHS[w]}
                className="hover:bg-muted block rounded-md px-2 py-1.5 text-sm"
              >
                {t(`workspaces.${w}`)}
              </Link>
            ))}
          </div>
        )}
        <div className="border-t pt-3">
          <LanguageSwitcher />
        </div>
        <form action={signOut} className="border-t pt-3">
          <button
            type="submit"
            className="text-destructive hover:bg-destructive-soft flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium"
          >
            <LogOut className="size-4" aria-hidden="true" />
            {t("common.signOut")}
          </button>
        </form>
      </div>
    </details>
  );
}
