import Link from "next/link";
import { notFound } from "next/navigation";
import { Bot, ShieldCheck } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/forms/action-form";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { Button } from "@/components/ui/button";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { acceptAiAndStart } from "@/server/actions/pre-consultation";

export const metadata = { title: "Prepare with the AI assistant" };

const POINTS = ["notDoctor", "processing", "private", "urgent", "withdraw"] as const;

export default async function StartPreConsultationPage({
  searchParams,
}: PageProps<"/patient/pre-consultations/start">) {
  const viewer = await requireWorkspace("patient");
  const { appointment } = await searchParams;
  if (typeof appointment !== "string" || !/^[0-9a-f-]{36}$/i.test(appointment)) notFound();
  const supabase = await createClient();
  const t = await getTranslations("preConsultation");

  // The current AI processing policy for the patient's country (D28: English).
  const { data: policy, error } = await supabase
    .from("consent_policies")
    .select("id, title, version, summary, body")
    .eq("kind", "ai_processing")
    .eq("jurisdiction_code", viewer.jurisdictionCode)
    .eq("locale", "en")
    .lte("effective_from", new Date().toISOString())
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Could not load the AI policy");
  if (!policy) throw new Error("No AI processing policy is in effect");

  return (
    <>
      <PageHeader title={t("consentTitle")} description={t("consentSubtitle")} />
      <SectionCard title={t("prepare")} icon={Bot} className="max-w-2xl">
        <ul className="mb-5 space-y-3 text-sm">
          {POINTS.map((p) => (
            <li key={p} className="flex items-start gap-3">
              <ShieldCheck className="text-brand-blue mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{t(`consentPoints.${p}`)}</span>
            </li>
          ))}
        </ul>
        <details className="mb-5 rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-medium">
            {t("policyVersion", { title: policy.title, version: policy.version })}
          </summary>
          <p className="mt-2">{policy.summary}</p>
          <p className="text-muted-foreground mt-2 whitespace-pre-line">{policy.body}</p>
        </details>
        <ActionForm action={acceptAiAndStart} submitLabel={t("acceptAndStart")}>
          <input type="hidden" name="appointmentId" value={appointment} />
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" name="understood" className="mt-0.5 size-5 shrink-0" />
            <span>{t("understood")}</span>
          </label>
        </ActionForm>
        <Button asChild variant="outline" size="lg" className="mt-3 w-full">
          <Link href="/patient/appointments">{t("backToAppointments")}</Link>
        </Button>
      </SectionCard>
    </>
  );
}
