import { MailCheck } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { AuthCard } from "../auth-card";

export const metadata = { title: "Check your email" };

export default async function CheckEmailPage() {
  const t = await getTranslations("auth");
  return (
    <AuthCard title={t("checkEmailTitle")}>
      <div className="bg-secondary text-secondary-foreground flex items-start gap-3 rounded-lg p-4">
        <MailCheck className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <p>{t("checkEmailBody")}</p>
      </div>
    </AuthCard>
  );
}
