import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AuthCard } from "../auth-card";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const t = await getTranslations("auth");
  const { next, error, reason } = await searchParams;

  return (
    <AuthCard
      title={t("loginTitle")}
      subtitle={t("loginSubtitle")}
      footer={
        <>
          {t("noAccount")}{" "}
          <Link
            href="/register"
            className="text-primary font-medium underline-offset-4 hover:underline"
          >
            {t("registerSubmit")}
          </Link>
        </>
      }
    >
      {reason === "idle" && (
        <p role="status" className="bg-secondary text-primary rounded-lg px-3 py-2.5 text-sm">
          {t("signedOutIdle")}
        </p>
      )}
      <LoginForm
        next={typeof next === "string" ? next : undefined}
        linkError={error === "link_invalid"}
      />
    </AuthCard>
  );
}
