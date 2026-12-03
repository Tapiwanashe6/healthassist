import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Logo } from "@/components/brand/logo";
import { LanguageSwitcher } from "@/components/i18n/language-switcher";

export default async function PublicLayout({ children }: LayoutProps<"/">) {
  const t = await getTranslations("common");
  return (
    <div className="bg-card flex min-h-dvh flex-col">
      <header className="border-b">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" aria-label={t("appName")}>
            <Logo />
          </Link>
          <LanguageSwitcher />
        </div>
      </header>
      <main id="main" className="flex flex-1 flex-col">
        {children}
      </main>
      <footer className="bg-background border-t">
        <div className="text-muted-foreground mx-auto max-w-6xl space-y-1 px-4 py-6 text-sm sm:px-6">
          <p>{t("disclaimer")}</p>
          <p className="text-xs">{t("devNotice")}</p>
        </div>
      </footer>
    </div>
  );
}
