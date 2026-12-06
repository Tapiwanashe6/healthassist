import { notFound, redirect } from "next/navigation";
import { History } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { Timeline } from "@/components/record/timeline";
import { Button } from "@/components/ui/button";
import { requestTime } from "@/lib/appointments";
import { requireWorkspace } from "@/lib/auth/session";
import { loadClinicalRecord, sharesWithViewer } from "@/lib/clinical";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Patient timeline" };

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * The patient's timeline as this doctor may see it: only with an open chart,
 * and only what the access basis allows. It never hints at hidden records
 * (D40); the banner states the basis instead.
 */
export default async function PatientTimelinePage({
  params,
  searchParams,
}: PageProps<"/doctor/patients/[patientId]/timeline">) {
  const viewer = await requireWorkspace("doctor");
  const [{ patientId }, { hospital, kind, from }] = await Promise.all([params, searchParams]);
  if (!UUID.test(patientId)) notFound();
  const clinical = viewer.roles.doctor_hospitals.filter((h) => h.clinical_access);
  const hospitalId =
    typeof hospital === "string" && clinical.some((h) => h.id === hospital)
      ? hospital
      : clinical[0]?.id;
  if (!hospitalId) notFound();
  const chartHref = `/doctor/patients/${patientId}?hospital=${hospitalId}`;

  const supabase = await createClient();
  const [t, tr, format] = await Promise.all([
    getTranslations("clinical"),
    getTranslations("record"),
    getFormatter(),
  ]);
  const nowIso = new Date(requestTime()).toISOString();
  const [{ data: patient }, { data: session }, shared] = await Promise.all([
    supabase.from("patient_profiles").select("id, full_name").eq("id", patientId).maybeSingle(),
    supabase
      .from("record_access_sessions")
      .select("id, basis, expires_at")
      .eq("patient_id", patientId)
      .eq("hospital_id", hospitalId)
      .eq("accessor_id", viewer.userId)
      .is("closed_at", null)
      .gt("expires_at", nowIso)
      .limit(1)
      .maybeSingle(),
    sharesWithViewer(supabase, patientId, hospitalId, viewer.userId, nowIso),
  ]);
  if (!patient) notFound();
  // Reading needs an open chart (recorded); send the doctor to open it first.
  if (!session) redirect(chartHref);

  const record = await loadClinicalRecord(supabase, patient.id, { audience: "doctor", hospitalId });

  return (
    <>
      <PageHeader
        title={patient.full_name}
        description={tr("timelineSubtitleDoctor")}
        actions={
          <Button asChild variant="outline">
            <Link href={chartHref}>{t("backToChart")}</Link>
          </Button>
        }
      />
      <p role="status" className="bg-secondary text-primary mb-6 rounded-lg px-4 py-3 text-sm">
        {t(shared ? "sessionConsent" : "sessionOwnHospital", {
          until: format.dateTime(new Date(session.expires_at), { timeStyle: "short" }),
        })}
      </p>
      <SectionCard title={tr("timeline")} icon={History}>
        <Timeline
          entries={record.timeline}
          basePath={`/doctor/patients/${patient.id}/timeline`}
          filter={{
            kind: typeof kind === "string" ? kind : undefined,
            hospital: typeof from === "string" ? from : undefined,
          }}
          audience="doctor"
          query={{ hospital: hospitalId }}
          hospitalParam="from"
        />
      </SectionCard>
    </>
  );
}
