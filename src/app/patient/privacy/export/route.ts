import { NextResponse, type NextRequest } from "next/server";
import { requireWorkspace } from "@/lib/auth/session";
import { loadClinicalRecord } from "@/lib/clinical";
import { createClient } from "@/lib/supabase/server";

/**
 * D43 access/copy: everything the patient can see, as one JSON file. POST
 * only, from this site only (cookies are SameSite=Lax; the Origin header is
 * checked too). The download is recorded as a completed access request and
 * audited before any data is read. Every query runs as the patient, so RLS
 * decides what is included. Document files are listed, not embedded; each
 * can be downloaded from the record.
 */
export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const viewer = await requireWorkspace("patient");
  const supabase = await createClient();

  const { data: profile } = await supabase
    .from("patient_profiles")
    .select("*")
    .eq("user_id", viewer.userId)
    .maybeSingle();
  if (!profile) return NextResponse.json({ error: "not_a_patient" }, { status: 403 });

  const { error: logError } = await supabase.rpc("record_my_data_export");
  if (logError) {
    // D55: at most five downloads an hour.
    const limited = logError.code === "54000";
    return NextResponse.json(
      { error: limited ? "rate_limited" : "export_failed" },
      { status: limited ? 429 : 500 },
    );
  }

  const [
    account,
    registrations,
    consents,
    accessHistory,
    appointments,
    preConsultations,
    preConsultationMessages,
    preConsultationReports,
    dataRequests,
    record,
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name, phone, preferred_locale, jurisdiction_code, created_at")
      .eq("id", viewer.userId)
      .maybeSingle(),
    supabase
      .from("hospital_patient_registrations")
      .select("registered_at, hospital_mrn, hospital:hospitals(name)"),
    supabase.rpc("get_my_sharing_consents"),
    supabase.rpc("get_my_access_history", { p_limit: 200 }),
    supabase.from("appointments").select("*").order("starts_at"),
    supabase.from("pre_consultations").select("*").order("created_at"),
    supabase.from("pre_consultation_messages").select("*").order("created_at"),
    supabase.from("pre_consultation_reports").select("*").order("created_at"),
    supabase.from("data_subject_requests").select("*").order("created_at"),
    loadClinicalRecord(supabase, profile.id, { audience: "patient" }),
  ]);
  // The timeline is a view of the same entries; leave it out of the copy.
  const { timeline: _timeline, ...clinical } = record;
  void _timeline;

  const body = {
    format: "healthassist-export",
    version: 1,
    exported_at: new Date().toISOString(),
    notice:
      "A copy of your HealthAssist record under Rwanda Law No. 058/2021. Uploaded document files are listed by name; download each from your record.",
    account: account.data,
    patient_profile: profile,
    hospital_registrations: registrations.data ?? [],
    sharing_consents: consents.data ?? [],
    access_history: accessHistory.data ?? [],
    appointments: appointments.data ?? [],
    pre_consultations: {
      sessions: preConsultations.data ?? [],
      messages: preConsultationMessages.data ?? [],
      summaries: preConsultationReports.data ?? [],
    },
    clinical_record: clinical,
    data_requests: dataRequests.data ?? [],
  };

  const day = body.exported_at.slice(0, 10);
  return new NextResponse(JSON.stringify(body, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="healthassist-record-${day}.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}
