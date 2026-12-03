"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ADMIN_HOSPITAL_COOKIE, getAdminContext, requireAdminHospital } from "@/lib/admin/context";
import { errorKey } from "@/lib/errors";
import { sendInvitationEmail } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "./types";

/*
 * Every action re-checks the admin's role (requireAdminHospital) and then acts
 * as the signed-in user, so RLS and the database functions decide what is
 * allowed. The hospital always comes from the server-side context, never from
 * the form.
 */

const id = z.guid();
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));
const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : undefined;
};

// -----------------------------------------------------------------------------
// Hospital selection (preference only; validated against memberships)
// -----------------------------------------------------------------------------
export async function selectAdminHospital(hospitalId: string) {
  const { viewer } = await getAdminContext();
  if (!viewer.roles.admin_hospitals.some((h) => h.id === hospitalId)) return;
  (await cookies()).set(ADMIN_HOSPITAL_COOKIE, hospitalId, {
    path: "/admin",
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  });
  revalidatePath("/admin", "layout");
}

// -----------------------------------------------------------------------------
// Staff invitations
// -----------------------------------------------------------------------------
const inviteSchema = z.object({
  fullName: z.string().trim().min(2).max(200),
  email: z.email().max(254),
  role: z.enum(["doctor", "admin"]),
  departmentId: id.optional().or(z.literal("").transform(() => undefined)),
});

export async function inviteStaff(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { hospital } = await requireAdminHospital();
  const parsed = inviteSchema.safeParse({
    fullName: field(formData, "fullName"),
    email: field(formData, "email"),
    role: field(formData, "role") ?? "doctor",
    departmentId: field(formData, "departmentId") ?? "",
  });
  if (!parsed.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_staff_invitation", {
    p_hospital_id: hospital.id,
    p_email: parsed.data.email,
    p_full_name: parsed.data.fullName,
    p_role: parsed.data.role,
    p_department_id: parsed.data.departmentId,
  });
  if (error) return { error: errorKey(error) };

  try {
    const delivery = await sendInvitationEmail(
      parsed.data.email.toLowerCase(),
      parsed.data.fullName,
    );
    revalidatePath("/admin/doctors");
    return { success: delivery === "sent" ? "admin.inviteSent" : "admin.inviteExistingAccount" };
  } catch {
    revalidatePath("/admin/doctors");
    return { error: "errors.invite_email_failed" };
  }
}

export async function revokeInvitation(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdminHospital();
  const parsed = id.safeParse(field(formData, "invitationId"));
  if (!parsed.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_staff_invitation", { p_invitation_id: parsed.data });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin/doctors");
  return { success: "admin.invitationRevoked" };
}

// -----------------------------------------------------------------------------
// Licence review
// -----------------------------------------------------------------------------
const reviewSchema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("verified"),
    licenceId: id,
    method: z.enum([
      "registry_lookup",
      "licensing_body_confirmation",
      "original_document_inspected",
    ]),
    attest: z.literal("on"),
  }),
  z.object({
    decision: z.literal("rejected"),
    licenceId: id,
    reason: z.string().trim().min(10).max(1000),
  }),
]);

export async function reviewLicence(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { hospital } = await requireAdminHospital();
  const parsed = reviewSchema.safeParse({
    decision: field(formData, "decision"),
    licenceId: field(formData, "licenceId"),
    method: field(formData, "method"),
    attest: field(formData, "attest"),
    reason: field(formData, "reason"),
  });
  if (!parsed.success) {
    return {
      error:
        field(formData, "decision") === "rejected"
          ? "errors.rejection_reason_required"
          : "errors.verification_attestation_required",
    };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("review_doctor_licence", {
    p_licence_id: parsed.data.licenceId,
    p_hospital_id: hospital.id,
    p_decision: parsed.data.decision,
    p_method: parsed.data.decision === "verified" ? parsed.data.method : undefined,
    p_reason: parsed.data.decision === "rejected" ? parsed.data.reason : undefined,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin", "layout");
  return {
    success:
      parsed.data.decision === "verified" ? "admin.licenceVerified" : "admin.licenceRejected",
  };
}

// -----------------------------------------------------------------------------
// Membership management (RLS: admins of the hospital, never their own row)
// -----------------------------------------------------------------------------
export async function updateMembership(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { hospital } = await requireAdminHospital();
  const parsed = z
    .object({
      userId: id,
      status: z.enum(["active", "suspended"]).optional(),
      departmentId: id.optional().or(z.literal("").transform(() => null)),
    })
    .safeParse({
      userId: field(formData, "userId"),
      status: field(formData, "status"),
      departmentId: formData.has("departmentId") ? field(formData, "departmentId") : undefined,
    });
  if (!parsed.success) return { error: "errors.invalid_input" };

  const patch: { status?: "active" | "suspended"; department_id?: string | null } = {};
  if (parsed.data.status) patch.status = parsed.data.status;
  if (parsed.data.departmentId !== undefined) patch.department_id = parsed.data.departmentId;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("hospital_memberships")
    .update(patch)
    .eq("hospital_id", hospital.id)
    .eq("user_id", parsed.data.userId)
    .eq("role", "doctor")
    .select("id");
  if (error) return { error: errorKey(error) };
  if (!data?.length) return { error: "errors.forbidden" };
  revalidatePath("/admin", "layout");
  return { success: "admin.membershipUpdated" };
}

// -----------------------------------------------------------------------------
// Departments
// -----------------------------------------------------------------------------
export async function createDepartment(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { hospital } = await requireAdminHospital();
  const name = z.string().trim().min(2).max(120).safeParse(field(formData, "name"));
  if (!name.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("departments")
    .insert({ hospital_id: hospital.id, name: name.data });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin", "layout");
  return { success: "admin.departmentCreated" };
}

export async function updateDepartment(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { hospital } = await requireAdminHospital();
  const parsed = z
    .object({
      departmentId: id,
      name: z.string().trim().min(2).max(120),
      active: z.enum(["true", "false"]),
    })
    .safeParse({
      departmentId: field(formData, "departmentId"),
      name: field(formData, "name"),
      active: field(formData, "active"),
    });
  if (!parsed.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("departments")
    .update({ name: parsed.data.name, active: parsed.data.active === "true" })
    .eq("id", parsed.data.departmentId)
    .eq("hospital_id", hospital.id)
    .select("id");
  if (error) return { error: errorKey(error) };
  if (!data?.length) return { error: "errors.forbidden" };
  revalidatePath("/admin", "layout");
  return { success: "admin.departmentUpdated" };
}

// -----------------------------------------------------------------------------
// Patient registration and records
// -----------------------------------------------------------------------------
const sexAtBirth = z.enum(["female", "male", "intersex", "prefer_not_to_say"]);

export async function registerNewPatient(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { hospital } = await requireAdminHospital();
  const parsed = z
    .object({
      fullName: z.string().trim().min(2).max(200),
      dateOfBirth: z.iso.date(),
      sexAtBirth,
      phone: optionalText(32),
      mrn: optionalText(64),
      ecName: optionalText(200),
      ecPhone: optionalText(32),
      ecRelationship: optionalText(60),
    })
    .safeParse({
      fullName: field(formData, "fullName"),
      dateOfBirth: field(formData, "dateOfBirth"),
      sexAtBirth: field(formData, "sexAtBirth"),
      phone: field(formData, "phone"),
      mrn: field(formData, "mrn"),
      ecName: field(formData, "ecName"),
      ecPhone: field(formData, "ecPhone"),
      ecRelationship: field(formData, "ecRelationship"),
    });
  if (!parsed.success) return { error: "errors.invalid_input" };
  const d = parsed.data;

  const supabase = await createClient();
  const { data: patientId, error } = await supabase.rpc("register_new_patient", {
    p_hospital_id: hospital.id,
    p_full_name: d.fullName,
    p_date_of_birth: d.dateOfBirth,
    p_sex_at_birth: d.sexAtBirth,
    p_phone: d.phone,
    p_hospital_mrn: d.mrn,
    p_emergency_contact_name: d.ecName,
    p_emergency_contact_phone: d.ecPhone,
    p_emergency_contact_relationship: d.ecRelationship,
  });
  if (error || !patientId) return { error: errorKey(error) };
  redirect(`/admin/patients/${patientId}`);
}

export async function registerExistingPatient(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { hospital } = await requireAdminHospital();
  const parsed = z
    .object({
      recordNumber: z.string().trim().min(5).max(20),
      dateOfBirth: z.iso.date(),
      mrn: optionalText(64),
    })
    .safeParse({
      recordNumber: field(formData, "recordNumber"),
      dateOfBirth: field(formData, "dateOfBirth"),
      mrn: field(formData, "mrn"),
    });
  if (!parsed.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  const { data: patientId, error } = await supabase.rpc("register_existing_patient", {
    p_hospital_id: hospital.id,
    p_record_number: parsed.data.recordNumber,
    p_date_of_birth: parsed.data.dateOfBirth,
    p_hospital_mrn: parsed.data.mrn,
  });
  if (error || !patientId) return { error: errorKey(error) };
  redirect(`/admin/patients/${patientId}`);
}

export async function updatePatientDetails(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdminHospital();
  const parsed = z
    .object({
      patientId: id,
      fullName: z.string().trim().min(2).max(200),
      dateOfBirth: z.iso.date(),
      sexAtBirth,
      phone: optionalText(32),
      ecName: optionalText(200),
      ecPhone: optionalText(32),
      ecRelationship: optionalText(60),
    })
    .safeParse({
      patientId: field(formData, "patientId"),
      fullName: field(formData, "fullName"),
      dateOfBirth: field(formData, "dateOfBirth"),
      sexAtBirth: field(formData, "sexAtBirth"),
      phone: field(formData, "phone"),
      ecName: field(formData, "ecName"),
      ecPhone: field(formData, "ecPhone"),
      ecRelationship: field(formData, "ecRelationship"),
    });
  if (!parsed.success) return { error: "errors.invalid_input" };
  const d = parsed.data;

  // RLS only allows this while no account is linked to the record.
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("patient_profiles")
    .update({
      full_name: d.fullName,
      date_of_birth: d.dateOfBirth,
      sex_at_birth: d.sexAtBirth,
      phone: d.phone ?? null,
      emergency_contact_name: d.ecName ?? null,
      emergency_contact_phone: d.ecPhone ?? null,
      emergency_contact_relationship: d.ecRelationship ?? null,
    })
    .eq("id", d.patientId)
    .select("id");
  if (error) return { error: errorKey(error) };
  if (!data?.length) return { error: "errors.patient_owns_details" };
  revalidatePath(`/admin/patients/${d.patientId}`);
  return { success: "admin.patientUpdated" };
}

export async function issueLinkCode(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { hospital } = await requireAdminHospital();
  const parsed = id.safeParse(field(formData, "patientId"));
  if (!parsed.success) return { error: "errors.invalid_input" };
  if (field(formData, "identityChecked") !== "on")
    return { error: "errors.identity_check_required" };

  const supabase = await createClient();
  const { data: code, error } = await supabase.rpc("issue_patient_link_code", {
    p_patient_id: parsed.data,
    p_hospital_id: hospital.id,
  });
  if (error || !code) return { error: errorKey(error) };
  return { success: "admin.linkCodeIssued", value: code };
}

export async function assignDoctor(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { viewer, hospital } = await requireAdminHospital();
  const parsed = z
    .object({ patientId: id, doctorId: id })
    .safeParse({ patientId: field(formData, "patientId"), doctorId: field(formData, "doctorId") });
  if (!parsed.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.from("care_assignments").insert({
    patient_id: parsed.data.patientId,
    doctor_id: parsed.data.doctorId,
    hospital_id: hospital.id,
    assigned_by: viewer.userId,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath(`/admin/patients/${parsed.data.patientId}`);
  return { success: "admin.doctorAssigned" };
}

export async function endCareAssignment(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { hospital } = await requireAdminHospital();
  const parsed = z.object({ assignmentId: id, patientId: id }).safeParse({
    assignmentId: field(formData, "assignmentId"),
    patientId: field(formData, "patientId"),
  });
  if (!parsed.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("care_assignments")
    .update({ ends_at: new Date().toISOString() })
    .eq("id", parsed.data.assignmentId)
    .eq("hospital_id", hospital.id)
    .is("ends_at", null)
    .select("id");
  if (error) return { error: errorKey(error) };
  if (!data?.length) return { error: "errors.forbidden" };
  revalidatePath(`/admin/patients/${parsed.data.patientId}`);
  return { success: "admin.careEnded" };
}
