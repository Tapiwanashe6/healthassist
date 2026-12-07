import type { Workspace } from "@/lib/auth/roles";

/**
 * D42: a notification says what happened and where to look, never clinical
 * details (the database refuses any payload key outside a short list of ids,
 * names, times and statuses). Links are built here from the type, so a
 * payload can never send the user to an arbitrary address.
 */
export type NotificationView = {
  key: string;
  href: string;
  hospital?: string;
  status?: string;
  outcome?: string;
  kind?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORD = /^[a-z_]{1,40}$/;

function str(payload: unknown, key: string, pattern?: RegExp): string | undefined {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const v = (payload as Record<string, unknown>)[key];
  if (typeof v !== "string" || v.length > 200) return undefined;
  return pattern && !pattern.test(v) ? undefined : v;
}

export function describeNotification(
  type: string,
  payload: unknown,
  workspace: Workspace,
): NotificationView {
  const hospital = str(payload, "hospital_name");
  const status = str(payload, "status", WORD);
  const outcome = str(payload, "outcome", WORD);
  const kind = str(payload, "kind", WORD);
  const home = `/${workspace}`;
  const ws = (paths: Partial<Record<Workspace, string>>) => paths[workspace] ?? home;

  if (type.startsWith("appointment.")) {
    return {
      key: hospital ? "appointmentAt" : "appointment",
      hospital,
      status: status ?? type.slice("appointment.".length),
      href: ws({
        patient: "/patient/appointments",
        doctor: "/doctor/appointments",
        admin: "/admin/appointments",
      }),
    };
  }
  if (type.startsWith("licence.")) {
    return {
      key: "licence",
      status: type.slice("licence.".length),
      href: ws({
        doctor: "/doctor/profile",
        admin: "/admin/doctors",
        verification: "/verification",
      }),
    };
  }
  switch (type) {
    case "encounter.signed":
      return { key: "encounter_signed", href: "/patient/record" };
    case "encounter.amended":
      return { key: "encounter_amended", href: "/patient/record" };
    case "result.released":
      return { key: "result_released", href: "/patient/record/tests" };
    case "invitation.received":
      return { key: "invitation_received", hospital, href: "/dashboard" };
    case "invitation.accepted":
      return { key: "invitation_accepted", href: "/admin/doctors" };
    case "licence_verifier.granted":
      return { key: "licence_verifier_granted", href: "/verification" };
    case "patient.registered_at_hospital":
      return { key: "registered_at_hospital", hospital, href: "/patient/sharing" };
    case "pre_consultation.shared": {
      const id = str(payload, "pre_consultation_id", UUID);
      return {
        key: "pre_consultation_shared",
        href: id ? `/doctor/pre-consultations/${id}` : "/doctor/appointments",
      };
    }
    case "pre_consultation.urgent_advice":
      return { key: "pre_consultation_urgent", href: "/doctor/appointments" };
    case "access.emergency_opened":
      return { key: "emergency_opened", hospital, href: "/patient/sharing" };
    case "emergency.review_needed":
      return { key: "emergency_review_needed", hospital, href: "/admin/emergency" };
    case "access.emergency_reviewed":
      return {
        key: "emergency_reviewed",
        outcome,
        href: ws({ patient: "/patient/sharing", doctor: "/doctor/emergency" }),
      };
    case "data_request.received":
      return {
        key: "data_request_received",
        kind,
        href: kind === "correction" ? "/doctor/requests" : "/admin/data-requests",
      };
    case "message.received":
    case "message.urgent":
    case "message.closed": {
      const conversation = str(payload, "conversation_id", UUID);
      const base = workspace === "doctor" ? "/doctor/messages" : "/patient/messages";
      return {
        key:
          type === "message.received" && workspace === "doctor"
            ? "message_received_team"
            : type.replace(".", "_"),
        hospital,
        href: conversation ? `${base}/${conversation}` : base,
      };
    }
    case "data_request.answered":
      return { key: "data_request_answered", kind, status, href: "/patient/privacy" };
    // Phase 8 (D51, D53, D54, D55)
    case "data_request.refusal_proposed":
      return { key: "data_request_refusal_proposed", kind, href: "/admin/data-requests" };
    case "security.alert":
      return { key: "security_alert", hospital, href: ws({ admin: "/admin/security" }) };
    case "fhir.client_pending":
      return { key: "fhir_client_pending", href: ws({ admin: "/admin/integrations" }) };
    case "fhir.client_approved":
      return { key: "fhir_client_approved", href: ws({ admin: "/admin/integrations" }) };
    case "security.mfa_removed":
      return { key: "mfa_removed", href: "/mfa" };
    case "document.quarantined":
      return {
        key: "document_quarantined",
        href: ws({ patient: "/patient/record", doctor: "/doctor/patients" }),
      };
    // Phase 9 (D60): repeated bounces paused email or text messages.
    case "delivery.paused":
      return { key: "delivery_paused", kind, href: `${home}/notifications/settings` };
    default:
      return { key: "other", href: home };
  }
}
