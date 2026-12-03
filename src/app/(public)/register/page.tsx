import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AuthCard } from "../auth-card";
import { RegisterForm } from "./register-form";

export const metadata = { title: "Create account" };

export default async function RegisterPage() {
  const t = await getTranslations("auth");
  return (
    <AuthCard
      title={t("registerTitle")}
      subtitle={t("registerSubtitle")}
      footer={
        <>
          {t("haveAccount")}{" "}
          <Link
            href="/login"
            className="text-primary font-medium underline-offset-4 hover:underline"
          >
            {t("loginTitle")}
          </Link>
        </>
      }
    >
      <RegisterForm />
    </AuthCard>
  );
}
