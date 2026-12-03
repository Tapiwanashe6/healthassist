/**
 * Maps database errors raised by our functions (stable snake_case messages) to
 * translation keys. Anything unknown becomes a generic message, so raw
 * database text never reaches the user.
 */
const KNOWN = new Set([
  "not_hospital_admin",
  "not_platform_admin",
  "not_allowed_to_invite",
  "not_allowed",
  "hospital_not_active",
  "hospital_not_found",
  "invalid_department",
  "already_a_member",
  "invitation_not_available",
  "invitation_not_pending",
  "invitation_not_found",
  "licence_not_found",
  "cannot_review_own_licence",
  "doctor_not_at_hospital",
  "verification_method_required",
  "licence_already_expired",
  "rejection_reason_required",
  "suspension_reason_required",
  "full_name_required",
  "invalid_date_of_birth",
  "patient_not_found",
  "already_registered",
  "already_linked",
  "invalid_link_code",
  "too_many_attempts",
  "already_has_record",
  "not_a_patient",
  "invalid_or_outdated_policy",
  "grantee_hospital_not_active",
  "grantee_professional_not_verified",
  "exactly_one_grantee_required",
  "selected_scope_requires_items",
  "expiry_must_be_in_future",
  "consent_not_found",
  "consent_already_revoked",
  "staff_recorded_not_allowed",
  "items_must_be_array",
  "full_history_takes_no_items",
  "not_authenticated",
  "emergency_access_not_enabled",
  "not_an_active_verified_doctor",
  "no_care_relationship",
  "no_access_basis",
  "session_not_found",
  "not_licence_verifier",
  "verification_evidence_required",
  "authority_not_found",
  "not_allowed_to_submit_licence",
  "user_not_found",
  "already_verifier",
  "cannot_grant_self",
  "jurisdiction_not_found",
  "revocation_reason_required",
  "verifier_not_found",
  "invalid_licence",
]);

export function errorKey(error: { message?: string; code?: string } | null | undefined): string {
  if (!error) return "errors.generic";
  if (error.message && KNOWN.has(error.message)) return `errors.${error.message}`;
  if (error.code === "23505") return "errors.duplicate";
  if (error.code === "42501") return "errors.forbidden";
  return "errors.generic";
}
