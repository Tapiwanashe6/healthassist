import { redirect } from "next/navigation";
import { Hourglass, KeyRound } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Logo } from "@/components/brand/logo";
import { ActionForm } from "@/components/forms/action-form";
import { TextField } from "@/components/forms/form-controls";
import { PendingInvitations } from "@/components/staff/pending-invitations";
import { homePathFor } from "@/lib/auth/roles";
import { getViewer, mfaGate } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "@/server/actions/auth";
import { claimRecord } from "@/server/actions/onboarding";
import { PatientProfileForm, PolicyAcceptanceForm } from "./onboarding-forms";

export const metadata = { title: "Welcome" };

/**
 * ARCHITECTURE §9 onboarding: accept current terms & privacy (versioned, for
 * the user's jurisdiction) → create a health profile. Invited staff wait for
 * their hospital to activate them.
 */
export default async function OnboardingPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");

  const t = await getTranslations();
  let content: React.ReactNode;

  if (viewer.pendingPolicies.length > 0) {
    content = (
      <>
        <Heading title={t("onboarding.title")} subtitle={t("onboarding.policiesSubtitle")} />
        <PolicyAcceptanceForm policies={viewer.pendingPolicies} />
      </>
    );
  } else if (mfaGate(viewer.mfa)) {
    // D51: staff roles are hidden until the second step; don't mistake them for new patients.
    redirect("/mfa");
  } else if (viewer.workspaces.length > 0) {
    redirect(homePathFor(viewer.roles));
  } else {
    const supabase = await createClient();
    const { count } = await supabase
      .from("hospital_memberships")
      .select("id", { count: "exact", head: true })
      .eq("user_id", viewer.userId);

    const maxDate = new Date().toISOString().slice(0, 10);
    content =
      (count ?? 0) > 0 ? (
        <div className="space-y-4">
          <PendingInvitations />
          <span className="bg-secondary text-primary flex size-11 items-center justify-center rounded-full">
            <Hourglass className="size-5" aria-hidden="true" />
          </span>
          <Heading
            title={t("onboarding.staffNoticeTitle")}
            subtitle={t("onboarding.staffNoticeBody")}
          />
        </div>
      ) : (
        <>
          {/* Staff invited by email accept here instead of creating a patient profile. */}
          <PendingInvitations />
          <section className="bg-secondary space-y-4 rounded-xl p-5" aria-labelledby="claim-title">
            <div className="flex items-start gap-3">
              <KeyRound className="text-brand-blue mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <div>
                <h2 id="claim-title" className="text-primary font-semibold">
                  {t("onboarding.claimTitle")}
                </h2>
                <p className="text-muted-foreground text-sm">{t("onboarding.claimBody")}</p>
              </div>
            </div>
            <ActionForm
              action={claimRecord}
              submitLabel={t("onboarding.claimSubmit")}
              submitVariant="outline"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  name="code"
                  label={t("onboarding.claimCode")}
                  required
                  autoComplete="off"
                  placeholder="XXXXX-XXXXX"
                />
                <TextField
                  name="claimDateOfBirth"
                  type="date"
                  label={t("onboarding.claimDateOfBirth")}
                  required
                  max={maxDate}
                />
              </div>
            </ActionForm>
          </section>
          <Heading
            title={t("onboarding.profileTitle")}
            subtitle={t("onboarding.profileSubtitle")}
          />
          <PatientProfileForm maxDate={maxDate} />
        </>
      );
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="bg-card border-b">
        <div className="mx-auto flex h-16 max-w-2xl items-center justify-between px-4">
          <Logo />
          <form action={signOut}>
            <button
              type="submit"
              className="text-muted-foreground hover:text-primary text-sm font-medium"
            >
              {t("common.signOut")}
            </button>
          </form>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-2xl flex-1 px-4 py-10">
        <div className="bg-card space-y-6 rounded-2xl border p-6 shadow-sm sm:p-8">{content}</div>
      </main>
    </div>
  );
}

function Heading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="space-y-1.5">
      <h1 className="text-primary text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="text-muted-foreground">{subtitle}</p>
    </div>
  );
}
