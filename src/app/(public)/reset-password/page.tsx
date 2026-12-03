import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getViewer } from "@/lib/auth/session";
import { AuthCard } from "../auth-card";
import { ResetPasswordForm } from "./reset-password-form";

export const metadata = { title: "Choose a new password" };

/** Reached from the recovery email via /auth/callback, which signs the user in. */
export default async function ResetPasswordPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/login?error=link_invalid");
  const t = await getTranslations("auth");
  return (
    <AuthCard title={t("resetTitle")}>
      <ResetPasswordForm />
    </AuthCard>
  );
}
