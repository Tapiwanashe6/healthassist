"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdminHospital } from "@/lib/admin/context";
import { requireWorkspace } from "@/lib/auth/session";
import { errorKey } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "./types";

/*
 * Appointments (Phase 3). Every action re-checks the caller's workspace, then
 * calls a database function as the signed-in user. The functions re-check the
 * role, the hospital, the patient and the status machine; double-booking is
 * impossible at the database level.
 */

const id = z.guid();
const date = z.iso.date();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const minutes = z.coerce.number().int().min(5).max(240);
const optionalId = id.optional().or(z.literal("").transform(() => undefined));
const optionalText = z
  .string()
  .trim()
  .max(500)
  .optional()
  .transform((v) => (v ? v : undefined));
const requiredReason = z.string().trim().min(3).max(500);
const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : undefined;
};

// -----------------------------------------------------------------------------
// Patients
// -----------------------------------------------------------------------------
const requestSchema = z.object({
  hospitalId: id,
  departmentId: optionalId,
  preferredDate: date,
  preferredPeriod: z.enum(["morning", "afternoon", "any"]),
  reason: optionalText,
  confirmRegistration: z.boolean(),
});

export async function requestAppointment(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  const parsed = requestSchema.safeParse({
    hospitalId: field(formData, "hospitalId"),
    departmentId: field(formData, "departmentId") ?? "",
    preferredDate: field(formData, "preferredDate"),
    preferredPeriod: field(formData, "preferredPeriod") ?? "any",
    reason: field(formData, "reason"),
    confirmRegistration: formData.get("confirmRegistration") === "on",
  });
  if (!parsed.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("request_appointment", {
    p_hospital_id: parsed.data.hospitalId,
    p_department_id: parsed.data.departmentId,
    p_preferred_date: parsed.data.preferredDate,
    p_preferred_period: parsed.data.preferredPeriod,
    p_reason: parsed.data.reason,
    p_confirm_registration: parsed.data.confirmRegistration,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/patient", "layout");
  redirect("/patient/appointments?done=requested");
}

const bookSchema = z.object({
  hospitalId: id,
  slot: z.string().regex(/^[0-9a-f-]{36}\|.+$/),
  reason: optionalText,
  confirmRegistration: z.boolean(),
});

export async function bookAppointment(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  const parsed = bookSchema.safeParse({
    hospitalId: field(formData, "hospitalId"),
    slot: field(formData, "slot"),
    reason: field(formData, "reason"),
    confirmRegistration: formData.get("confirmRegistration") === "on",
  });
  if (!parsed.success) return { error: "errors.choose_slot" };
  const [doctorId, startsAt] = parsed.data.slot.split("|");
  if (
    !id.safeParse(doctorId).success ||
    !z.iso.datetime({ offset: true }).safeParse(startsAt).success
  )
    return { error: "errors.choose_slot" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("book_appointment", {
    p_hospital_id: parsed.data.hospitalId,
    p_doctor_id: doctorId,
    p_starts_at: startsAt,
    p_reason: parsed.data.reason,
    p_confirm_registration: parsed.data.confirmRegistration,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/patient", "layout");
  redirect("/patient/appointments?done=booked");
}

export async function cancelMyAppointment(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("patient");
  return cancel(formData, "/patient");
}

// -----------------------------------------------------------------------------
// Hospital admins
// -----------------------------------------------------------------------------
async function cancel(formData: FormData, path: string): Promise<ActionState> {
  const parsed = z.object({ appointmentId: id, reason: requiredReason }).safeParse({
    appointmentId: field(formData, "appointmentId"),
    reason: field(formData, "reason"),
  });
  if (!parsed.success) return { error: "errors.cancellation_reason_required" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_appointment", {
    p_appointment_id: parsed.data.appointmentId,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath(path, "layout");
  return { success: "appointments.cancelled" };
}

export async function cancelAppointmentAsAdmin(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdminHospital();
  const result = await cancel(formData, "/admin");
  if (result.error) return result;
  redirect(`/admin/appointments/${field(formData, "appointmentId")}?done=cancelled`);
}

const createSchema = z.object({
  patientId: id,
  doctorId: id,
  date,
  time,
  minutes,
  reason: optionalText,
});

export async function createAppointment(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { hospital } = await requireAdminHospital();
  const parsed = createSchema.safeParse({
    patientId: field(formData, "patientId"),
    doctorId: field(formData, "doctorId"),
    date: field(formData, "date"),
    time: field(formData, "time"),
    minutes: field(formData, "minutes"),
    reason: field(formData, "reason"),
  });
  if (!parsed.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_appointment", {
    p_hospital_id: hospital.id,
    p_patient_id: parsed.data.patientId,
    p_doctor_id: parsed.data.doctorId,
    p_date: parsed.data.date,
    p_time: parsed.data.time,
    p_minutes: parsed.data.minutes,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin", "layout");
  redirect(`/admin/appointments/${data}`);
}

const scheduleSchema = z.object({
  appointmentId: id,
  doctorId: id,
  date,
  time,
  minutes,
  reason: optionalText,
});

export async function scheduleAppointment(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdminHospital();
  const parsed = scheduleSchema.safeParse({
    appointmentId: field(formData, "appointmentId"),
    doctorId: field(formData, "doctorId"),
    date: field(formData, "date"),
    time: field(formData, "time"),
    minutes: field(formData, "minutes"),
    reason: field(formData, "reason"),
  });
  if (!parsed.success) return { error: "errors.invalid_input" };

  const supabase = await createClient();
  const { error } = await supabase.rpc("schedule_appointment", {
    p_appointment_id: parsed.data.appointmentId,
    p_doctor_id: parsed.data.doctorId,
    p_date: parsed.data.date,
    p_time: parsed.data.time,
    p_minutes: parsed.data.minutes,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin", "layout");
  redirect(`/admin/appointments/${parsed.data.appointmentId}?done=saved`);
}

const statusSchema = z.object({
  appointmentId: id,
  status: z.enum(["checked_in", "in_progress", "completed", "no_show"]),
});

async function setStatus(
  formData: FormData,
  allowed: string[],
  path: string,
): Promise<ActionState> {
  const parsed = statusSchema.safeParse({
    appointmentId: field(formData, "appointmentId"),
    status: field(formData, "status"),
  });
  if (!parsed.success || !allowed.includes(parsed.data.status))
    return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_appointment_status", {
    p_appointment_id: parsed.data.appointmentId,
    p_status: parsed.data.status,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath(path, "layout");
  return { success: `appointments.statusSaved.${parsed.data.status}` };
}

export async function updateAppointmentStatusAsAdmin(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdminHospital();
  const result = await setStatus(formData, ["checked_in", "no_show"], "/admin");
  if (result.error) return result;
  redirect(
    `/admin/appointments/${field(formData, "appointmentId")}?done=${field(formData, "status")}`,
  );
}

// -----------------------------------------------------------------------------
// Schedules (D25: hospital admins only)
// -----------------------------------------------------------------------------
const scheduleHoursSchema = z
  .object({
    doctorId: id,
    weekdays: z.array(z.coerce.number().int().min(1).max(7)).min(1),
    startTime: time,
    endTime: time,
    slotMinutes: minutes,
    validFrom: date.optional().or(z.literal("").transform(() => undefined)),
    validTo: date.optional().or(z.literal("").transform(() => undefined)),
  })
  .refine((v) => v.endTime > v.startTime);

export async function addDoctorSchedule(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { hospital } = await requireAdminHospital();
  const parsed = scheduleHoursSchema.safeParse({
    doctorId: field(formData, "doctorId"),
    weekdays: formData.getAll("weekday"),
    startTime: field(formData, "startTime"),
    endTime: field(formData, "endTime"),
    slotMinutes: field(formData, "slotMinutes"),
    validFrom: field(formData, "validFrom") ?? "",
    validTo: field(formData, "validTo") ?? "",
  });
  if (!parsed.success) return { error: "errors.invalid_schedule" };

  const supabase = await createClient();
  // All weekdays in one transaction: an overlap on any day saves nothing.
  const { error } = await supabase.rpc("add_doctor_schedule", {
    p_hospital_id: hospital.id,
    p_doctor_id: parsed.data.doctorId,
    p_weekdays: parsed.data.weekdays,
    p_start_time: parsed.data.startTime,
    p_end_time: parsed.data.endTime,
    p_slot_minutes: parsed.data.slotMinutes,
    p_valid_from: parsed.data.validFrom,
    p_valid_to: parsed.data.validTo,
  });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin/schedules");
  return { success: "schedules.added" };
}

export async function endDoctorSchedule(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdminHospital();
  const parsed = id.safeParse(field(formData, "scheduleId"));
  if (!parsed.success) return { error: "errors.invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("end_doctor_schedule", { p_schedule_id: parsed.data });
  if (error) return { error: errorKey(error) };
  revalidatePath("/admin/schedules");
  return { success: "schedules.ended" };
}

// -----------------------------------------------------------------------------
// Doctors: start, complete, no-show for their own appointments
// -----------------------------------------------------------------------------
export async function updateAppointmentStatusAsDoctor(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireWorkspace("doctor");
  return setStatus(formData, ["in_progress", "completed", "no_show"], "/doctor");
}
