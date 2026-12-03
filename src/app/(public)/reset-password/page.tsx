import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getViewer } from "@/lib/auth/session";
import { AuthCard } from "../auth-card";
import { ResetPasswordForm } from "./reset-password-form";

export const metadata = { title: "Choose a new password" };

/**
 * Reached from the recovery or invitation email via /auth/confirm, which signs
 * the user in. Invited staff arrive with ?welcome=1 to set their first password.
 */
export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const { welcome } = await searchParams;
  const viewer = await getViewer();
  if (!viewer) redirect("/login?error=link_invalid");
  const t = await getTranslations("auth");
  return (
    <AuthCard
      title={welcome === "1" ? t("welcomeTitle") : t("resetTitle")}
      subtitle={welcome === "1" ? t("welcomeSubtitle") : undefined}
    >
      <ResetPasswordForm />
    </AuthCard>
  );
}
