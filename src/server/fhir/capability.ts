import { FHIR_TYPES } from "./scopes";

/** D61: what this server offers (GET /api/v1/fhir/metadata). */
export function capabilityStatement(base: string, tokenUrl: string) {
  const search: Record<string, { name: string; type: string }[]> = {
    Patient: [{ name: "identifier", type: "token" }],
  };
  for (const t of [
    "Encounter",
    "Condition",
    "AllergyIntolerance",
    "MedicationRequest",
    "MedicationStatement",
    "ServiceRequest",
    "Observation",
    "DiagnosticReport",
    "DocumentReference",
  ]) {
    search[t] = [{ name: "patient", type: "reference" }];
  }
  return {
    resourceType: "CapabilityStatement",
    status: "active",
    date: "2026-12-14",
    publisher: "HealthAssist",
    kind: "instance",
    software: { name: "HealthAssist FHIR read API" },
    implementation: {
      description: "HealthAssist read-only FHIR R4 API for hospital systems",
      url: base,
    },
    fhirVersion: "4.0.1",
    format: ["json"],
    rest: [
      {
        mode: "server",
        documentation:
          "Read-only. SMART Backend Services (private_key_jwt). Only patients registered at the client's hospital; that hospital's records plus records shared with it by the patient's consent.",
        security: {
          extension: [
            {
              url: "http://fhir-registry.smarthealthit.org/StructureDefinition/oauth-uris",
              extension: [{ url: "token", valueUri: tokenUrl }],
            },
          ],
          service: [
            {
              coding: [
                {
                  system: "http://terminology.hl7.org/CodeSystem/restful-security-service",
                  code: "SMART-on-FHIR",
                },
              ],
            },
          ],
        },
        resource: FHIR_TYPES.map((type) => ({
          type,
          interaction: [{ code: "read" }, { code: "search-type" }],
          searchParam: [
            { name: "_id", type: "token" },
            { name: "_lastUpdated", type: "date" },
            ...(search[type] ?? []),
          ],
          ...(type === "Patient"
            ? {
                operation: [
                  {
                    name: "everything",
                    definition: "http://hl7.org/fhir/OperationDefinition/Patient-everything",
                  },
                ],
              }
            : {}),
        })),
      },
    ],
  };
}

/** SMART configuration (/.well-known/smart-configuration). */
export function smartConfiguration(tokenUrl: string) {
  return {
    token_endpoint: tokenUrl,
    token_endpoint_auth_methods_supported: ["private_key_jwt"],
    token_endpoint_auth_signing_alg_values_supported: ["RS384", "ES384"],
    grant_types_supported: ["client_credentials"],
    scopes_supported: ["system/*.read", ...FHIR_TYPES.map((t) => `system/${t}.read`)],
    capabilities: ["client-confidential-asymmetric"],
  };
}
