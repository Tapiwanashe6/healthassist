import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { MfaEnrol, MfaVerify, RecoveryCodes } from "@/components/security/mfa-forms";
import { getViewer, mfaGate } from "@/lib/auth/session";
import { signOut } from "@/server/actions/auth";
import { AuthCard } from "../auth-card";

export const metadata = { title: "Two-step sign-in" };

/**
 * D51: set up or pass the second step. Staff cannot reach their workspace
 * until they do (requireViewer); patients can opt in from their privacy page.
 */
export default async function MfaPage({ searchParams }: PageProps<"/mfa">) {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  if (viewer.pendingPolicies.length > 0) redirect("/onboarding");
  const [t, tCommon, { step, setup, recovered }] = await Promise.all([
    getTranslations("security"),
    getTranslations("common"),
    searchParams,
  ]);
  const gate = mfaGate(viewer.mfa);
  const signOutLink = (
    <form action={signOut}>
      <button
        type="submit"
        className="text-brand-blue font-medium underline-offset-4 hover:underline"
      >
        {tCommon("signOut")}
      </button>
    </form>
  );

  if (gate === "verify") {
    return (
      <AuthCard
        title={t("verifyTitle")}
        subtitle={t("verifySubtitle")}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link href="/mfa/recover" className="text-brand-blue font-medium hover:underline">
              {t("useRecovery")}
            </Link>
            {signOutLink}
          </div>
        }
      >
        <MfaVerify />
      </AuthCard>
    );
  }

  if (gate === "enrol" || (!viewer.mfa.enrolled && setup === "1")) {
    return (
      <AuthCard
        title={t("enrolTitle")}
        subtitle={viewer.mfa.required ? t("enrolRequired") : t("enrolOptional")}
        footer={signOutLink}
      >
        {recovered === "1" && (
          <p role="status" className="bg-secondary text-primary rounded-lg px-3 py-2.5 text-sm">
            {t("recovered")}
          </p>
        )}
        <MfaEnrol />
      </AuthCard>
    );
  }

  if (viewer.mfa.enrolled) {
    return (
      <AuthCard
        title={t("codesTitle")}
        subtitle={t("codesSubtitle")}
        footer={
          <Link href="/dashboard" className="text-brand-blue font-medium hover:underline">
            {t("continue")}
          </Link>
        }
      >
        {step === "codes" && (
          <p role="status" className="bg-success-soft text-success rounded-lg px-3 py-2.5 text-sm">
            {t("enrolled")}
          </p>
        )}
        <RecoveryCodes left={viewer.mfa.recoveryCodesLeft} />
      </AuthCard>
    );
  }

  redirect("/dashboard");
}
