import Link from "next/link";
import { Users } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { SectionCard } from "@/components/layout/section-card";
import { requestTime } from "@/lib/appointments";
import { requireWorkspace } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Patients" };

type Row = {
  patientId: string;
  hospitalId: string;
  name: string;
  recordNumber: string | null;
  hospitalName: string;
  next: string | null;
};

/**
 * Patients the doctor is caring for: current care assignments and
 * appointments (last 30 days to the next 4 weeks). Identity only; the record
 * opens through an audited chart session.
 */
export default async function DoctorPatientsPage({ searchParams }: PageProps<"/doctor/patients">) {
  const viewer = await requireWorkspace("doctor");
  const { done } = await searchParams;
  const supabase = await createClient();
  const [t, format] = await Promise.all([getTranslations("clinical"), getFormatter()]);
  const now = requestTime();
  const nowIso = new Date(now).toISOString();

  const [{ data: assignments }, { data: appointments }] = await Promise.all([
    supabase
      .from("care_assignments")
      .select(
        "hospital_id, patient:patient_profiles!care_assignments_patient_id_fkey(id, full_name, record_number)",
      )
      .eq("doctor_id", viewer.userId)
      .lte("starts_at", nowIso)
      .or(`ends_at.is.null,ends_at.gt.${nowIso}`),
    supabase.rpc("get_doctor_appointments", {
      p_from: new Date(now - 30 * 86400000).toISOString(),
      p_to: new Date(now + 28 * 86400000).toISOString(),
    }),
  ]);
  const hospitals = new Map(viewer.roles.doctor_hospitals.map((h) => [h.id, h.name]));

  const rows = new Map<string, Row>();
  for (const a of appointments ?? []) {
    if (a.status === "cancelled") continue;
    const key = `${a.patient_id}:${a.hospital_id}`;
    const upcoming = Date.parse(a.starts_at) > now ? a.starts_at : null;
    const existing = rows.get(key);
    if (existing) {
      if (upcoming && (!existing.next || upcoming < existing.next)) existing.next = upcoming;
    } else {
      rows.set(key, {
        patientId: a.patient_id,
        hospitalId: a.hospital_id,
        name: a.patient_name,
        recordNumber: a.record_number,
        hospitalName: a.hospital_name,
        next: upcoming,
      });
    }
  }
  for (const a of assignments ?? []) {
    if (!a.patient) continue;
    const key = `${a.patient.id}:${a.hospital_id}`;
    if (!rows.has(key))
      rows.set(key, {
        patientId: a.patient.id,
        hospitalId: a.hospital_id,
        name: a.patient.full_name,
        recordNumber: a.patient.record_number,
        hospitalName: hospitals.get(a.hospital_id) ?? "",
        next: null,
      });
  }
  const list = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <PageHeader title={t("patientsTitle")} description={t("patientsSubtitle")} />
      {done === "closed" && (
        <p role="status" className="bg-success-soft text-success mb-6 rounded-lg px-4 py-3 text-sm">
          {t("chartClosed")}
        </p>
      )}
      <SectionCard title={t("inYourCare")} icon={Users}>
        {list.length === 0 ? (
          <EmptyState icon={Users} title={t("noPatients")} />
        ) : (
          <ul className="divide-y">
            {list.map((r) => (
              <li
                key={`${r.patientId}:${r.hospitalId}`}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div>
                  <p className="font-medium">{r.name}</p>
                  <p className="text-muted-foreground text-xs">
                    {r.recordNumber && <span className="font-mono">{r.recordNumber} · </span>}
                    {r.hospitalName}
                    {r.next &&
                      ` · ${t("nextVisit", { date: format.dateTime(new Date(r.next), { dateStyle: "medium", timeStyle: "short" }) })}`}
                  </p>
                </div>
                <Link
                  href={`/doctor/patients/${r.patientId}?hospital=${r.hospitalId}`}
                  className="text-brand-blue text-sm font-medium hover:underline"
                >
                  {t("viewChart")}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </>
  );
}
