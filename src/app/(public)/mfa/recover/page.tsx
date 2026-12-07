import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { RecoverForm } from "@/components/security/mfa-forms";
import { getViewer } from "@/lib/auth/session";
import { AuthCard } from "../../auth-card";

export const metadata = { title: "Use a recovery code" };

/** D51: lost authenticator. A recovery code removes it; set up a new one next. */
export default async function RecoverPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  if (!viewer.mfa.enrolled || viewer.mfa.strong) redirect("/mfa");
  const t = await getTranslations("security");
  return (
    <AuthCard
      title={t("recoverTitle")}
      subtitle={t("recoverSubtitle")}
      footer={
        <Link href="/mfa" className="text-brand-blue font-medium hover:underline">
          {t("backToCode")}
        </Link>
      }
    >
      <RecoverForm />
    </AuthCard>
  );
}
