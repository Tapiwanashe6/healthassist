import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { getAppSigningSecrets } from "@/lib/env.server";
import { withAnySecret } from "@/lib/security/rotation";
import { verifyUnsubscribe } from "@/lib/security/unsubscribe";
import { AuthCard } from "../auth-card";

export const metadata = { title: "Unsubscribe" };

const CATEGORIES = ["messages", "record", "appointments", "requests", "work", "account"];

/**
 * D60: the link in an email opens this page; the button does the unsubscribe,
 * so a link scanner that only fetches the page changes nothing.
 */
export default async function UnsubscribePage({ searchParams }: PageProps<"/unsubscribe">) {
  const [t, tc, { t: token, done }] = await Promise.all([
    getTranslations("unsubscribe"),
    getTranslations("notificationSettings.categories"),
    searchParams,
  ]);
  if (typeof done === "string" && CATEGORIES.includes(done)) {
    return (
      <AuthCard title={t("doneTitle")} subtitle={t("done", { category: tc(`${done}.label`) })}>
        <Link
          href="/settings/notifications"
          className="text-brand-blue font-medium hover:underline"
        >
          {t("manage")}
        </Link>
      </AuthCard>
    );
  }
  const u = await withAnySecret(getAppSigningSecrets(), (s) =>
    verifyUnsubscribe(s, typeof token === "string" ? token : null),
  );
  if (!u) {
    return (
      <AuthCard title={t("invalidTitle")} subtitle={t("invalid")}>
        <Link
          href="/settings/notifications"
          className="text-brand-blue font-medium hover:underline"
        >
          {t("manage")}
        </Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={t("title")} subtitle={t("confirm", { category: tc(`${u.category}.label`) })}>
      <form action="/api/unsubscribe" method="post" className="space-y-4">
        <input type="hidden" name="t" value={typeof token === "string" ? token : ""} />
        <input type="hidden" name="from" value="page" />
        <Button type="submit" className="w-full">
          {t("submit")}
        </Button>
        <p className="text-muted-foreground text-xs">{t("securityNote")}</p>
      </form>
    </AuthCard>
  );
}
