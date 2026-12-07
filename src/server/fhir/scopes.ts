/**
 * D61/D62: the resource types we serve (same list as private.fhir_resource_types)
 * and SMART system scopes. Read-only: `system/X.read` (SMART v1) or
 * `system/X.rs` / `.r` / `.s` (SMART v2); writes are never granted.
 */
export const FHIR_TYPES = [
  "Patient",
  "Organization",
  "Practitioner",
  "Encounter",
  "Condition",
  "AllergyIntolerance",
  "MedicationRequest",
  "MedicationStatement",
  "ServiceRequest",
  "Observation",
  "DiagnosticReport",
  "DocumentReference",
] as const;
export type FhirType = (typeof FHIR_TYPES)[number];

export const isFhirType = (t: string): t is FhirType =>
  (FHIR_TYPES as readonly string[]).includes(t);

const SCOPE = /^system\/(\*|[A-Za-z]+)\.(read|rs|r|s)$/;

/**
 * The types granted: what was asked for, limited to what the client was
 * registered for ('*' = all). Unknown or write scopes are ignored.
 */
export function grantScopes(requested: string, registered: readonly string[]): FhirType[] {
  const allowed = new Set<FhirType>(
    registered.includes("*") ? FHIR_TYPES : registered.filter(isFhirType),
  );
  const asked = new Set<FhirType>();
  for (const s of requested.trim().split(/\s+/)) {
    const m = SCOPE.exec(s);
    if (!m) continue;
    if (m[1] === "*") FHIR_TYPES.forEach((t) => asked.add(t));
    else if (isFhirType(m[1])) asked.add(m[1]);
  }
  return FHIR_TYPES.filter((t) => asked.has(t) && allowed.has(t));
}

export function scopeString(types: readonly FhirType[]): string {
  return types.length === FHIR_TYPES.length
    ? "system/*.read"
    : types.map((t) => `system/${t}.read`).join(" ");
}
