import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import Ajv, { type ValidateFunction } from "ajv";
import draft6 from "ajv/dist/refs/json-schema-draft-06.json";
import { beforeAll, describe, expect, it } from "vitest";
import { capabilityStatement, smartConfiguration } from "@/server/fhir/capability";
import { atcFor, bundle, loincFor, operationOutcome, toFhir, type Row } from "@/server/fhir/map";
import { FHIR_TYPES, grantScopes, scopeString, type FhirType } from "@/server/fhir/scopes";

/**
 * D65: every resource we produce is valid against the official FHIR R4
 * (4.0.1) JSON schema from HL7 (tests/fixtures/fhir-r4.schema.json.gz).
 * All data below is fictional.
 */
const SYS = { base: "https://healthassist.example/api/v1/fhir" };
const P = "00000000-0000-4000-d000-000000000025";
const H = "00000000-0000-4000-b000-000000000001";
const D = "00000000-0000-4000-a000-000000000011";
const E = "00000000-0000-4000-7000-0000000000e3";
const T = "2026-12-07T09:28:20.144318+00:00";
/** Reads a nested value from a resource (tests only). */
const at = (o: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((x, k) => (x as Record<string | number, unknown> | undefined)?.[k], o);
const id = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;

const ROWS: Record<FhirType, Row[]> = {
  Patient: [
    {
      id: P,
      patient_id: P,
      last_updated: T,
      data: {
        full_name: "Esther Mukamana (fictional)",
        date_of_birth: "1993-07-18",
        sex_at_birth: "female",
        record_number: "HA-EMK8V4N6",
        hospital_mrn: "INZ-000104",
      },
    },
    {
      id: id(1),
      patient_id: id(1),
      last_updated: T,
      data: {
        full_name: "Test Person",
        sex_at_birth: "prefer_not_to_say",
        record_number: "HA-TEST0001",
      },
    },
  ],
  Organization: [
    {
      id: H,
      patient_id: null,
      last_updated: T,
      data: { name: "Inzira Demo Hospital (fictional)", slug: "inzira", jurisdiction_code: "RW" },
    },
  ],
  Practitioner: [
    {
      id: D,
      patient_id: null,
      last_updated: T,
      data: { full_name: "Dr Keza (fictional)", licence_verified: true },
    },
  ],
  Encounter: [
    {
      id: E,
      patient_id: P,
      last_updated: T,
      data: {
        hospital_id: H,
        doctor_id: D,
        started_at: null,
        signed_at: T,
        reason_for_visit: "Tiredness",
      },
    },
  ],
  Condition: [
    ...(["provisional", "confirmed", "ruled_out"] as const).map((status, i) => ({
      id: id(10 + i),
      patient_id: P,
      last_updated: T,
      data: {
        description: "Iron-deficiency anaemia (fictional)",
        icd10_code: i === 2 ? null : "D50.9",
        status,
        encounter_id: E,
        hospital_id: H,
        recorded_by: D,
        recorded_at: T,
      },
    })),
  ],
  AllergyIntolerance: [null, "resolved", "entered_in_error"].map((change, i) => ({
    id: id(20 + i),
    patient_id: P,
    last_updated: T,
    data: {
      substance: "Penicillin",
      reaction: i === 1 ? null : "Rash",
      severity: i === 0 ? "severe" : "unknown",
      hospital_id: H,
      recorded_by: D,
      recorded_at: T,
      change,
    },
  })),
  MedicationRequest: [null, "stopped", "entered_in_error"].map((change, i) => ({
    id: id(30 + i),
    patient_id: P,
    last_updated: T,
    data: {
      medicine: i === 0 ? "Amlodipine" : "Ferrous sulfate (fictional)",
      strength: "5 mg",
      route: "By mouth",
      frequency: "Once daily",
      duration: "30 days",
      quantity: "30 tablets",
      instructions: null,
      encounter_id: E,
      hospital_id: H,
      recorded_by: D,
      recorded_at: T,
      change,
    },
  })),
  MedicationStatement: [
    {
      id: id(40),
      patient_id: P,
      last_updated: T,
      data: {
        medicine: "Artemether-lumefantrine",
        strength: "20/120 mg",
        route: null,
        frequency: "Twice daily",
        instructions: "With food",
        started_on: "2026-11-01",
        source: "prescription",
        prescription_id: id(30),
        hospital_id: H,
        recorded_at: T,
        change: null,
      },
    },
  ],
  ServiceRequest: (["laboratory", "imaging", "other"] as const).map((kind, i) => ({
    id: id(50 + i),
    patient_id: P,
    last_updated: T,
    data: {
      kind,
      name: i === 0 ? "Full blood count" : "Malaria rapid diagnostic test",
      encounter_id: E,
      hospital_id: H,
      ordered_by: D,
      ordered_at: T,
    },
  })),
  Observation: [],
  DiagnosticReport: [],
  DocumentReference: [
    {
      id: id(70),
      patient_id: P,
      last_updated: T,
      data: {
        title: "Discharge letter (fictional)",
        category: "discharge_summary",
        mime_type: "application/pdf",
        size_bytes: 12345,
        encounter_id: E,
        hospital_id: H,
        available_at: T,
      },
    },
  ],
};
const resultRows = (["normal", "abnormal", "inconclusive", null] as const).map(
  (interpretation, i) => ({
    id: id(60 + i),
    patient_id: P,
    last_updated: T,
    data: {
      result_text: "Haemoglobin 10.2 g/dL (fictional)",
      interpretation,
      resulted_on: "2026-12-01",
      investigation_id: id(50),
      investigation_name: i === 0 ? "Haemoglobin" : "Malaria rapid diagnostic test",
      kind: i === 1 ? "imaging" : "laboratory",
      encounter_id: E,
      hospital_id: H,
      recorded_by: D,
      released_at: T,
    },
  }),
);
ROWS.Observation = resultRows;
ROWS.DiagnosticReport = resultRows;

let ajv: Ajv;
let validators: Record<string, ValidateFunction>;

beforeAll(() => {
  const schema = JSON.parse(
    gunzipSync(
      readFileSync(new URL("../fixtures/fhir-r4.schema.json.gz", import.meta.url)),
    ).toString(),
  );
  // The HL7 file names itself with the draft-04 `id` keyword; Ajv wants `$id`.
  const { id: schemaId, ...rest } = schema;
  Object.assign(rest, { $id: schemaId });
  ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
  ajv.addMetaSchema(draft6);
  ajv.addSchema(rest, "fhir");
  validators = {};
  for (const t of [...FHIR_TYPES, "Bundle", "OperationOutcome", "CapabilityStatement"]) {
    validators[t] = ajv.getSchema(`fhir#/definitions/${t}`)!;
  }
}, 60_000);

function expectValid(type: string, resource: unknown) {
  const v = validators[type];
  const ok = v(resource);
  expect(ok ? [] : v.errors, `${type} ${JSON.stringify(resource).slice(0, 200)}`).toEqual([]);
}

describe("FHIR R4 resources (D61, D65)", () => {
  for (const type of FHIR_TYPES) {
    it(`${type} is valid R4`, () => {
      expect(ROWS[type].length).toBeGreaterThan(0);
      for (const row of ROWS[type]) {
        const r = toFhir(type, row, SYS);
        expect(r.resourceType).toBe(type);
        expect(r.id).toBe(row.id);
        expectValid(type, r);
      }
    });
  }

  it("a search Bundle and $everything page are valid R4", () => {
    const entries = FHIR_TYPES.flatMap((t) => ROWS[t].map((r) => toFhir(t, r, SYS)));
    expectValid(
      "Bundle",
      bundle("searchset", entries, SYS, {
        self: `${SYS.base}/Patient/${P}/$everything`,
        next: `${SYS.base}/x?_offset=100`,
      }),
    );
    expectValid(
      "Bundle",
      bundle("searchset", [], SYS, { self: `${SYS.base}/Patient?identifier=x` }),
    );
  });

  it("the validator really checks (an invalid resource fails)", () => {
    const p = toFhir("Patient", ROWS.Patient[0], SYS);
    expect(validators.Patient({ ...p, gender: "woman" })).toBe(false);
    expect(validators.Patient({ ...p, nationalId: "1199" })).toBe(false);
    expect(
      validators.Encounter({
        ...toFhir("Encounter", ROWS.Encounter[0], SYS),
        class: undefined,
        status: "done",
      }),
    ).toBe(false);
  });

  it("errors are valid OperationOutcomes", () => {
    expectValid("OperationOutcome", operationOutcome("forbidden", "No."));
  });

  it("the capability statement is valid R4", () => {
    const c = capabilityStatement(SYS.base, `${SYS.base}/auth/token`);
    expectValid("CapabilityStatement", c);
    expect(c.fhirVersion).toBe("4.0.1");
    expect(c.format).toEqual(["json"]);
  });

  it("the SMART configuration offers private_key_jwt with RS384/ES384 only", () => {
    const s = smartConfiguration(`${SYS.base}/auth/token`);
    expect(s.token_endpoint_auth_methods_supported).toEqual(["private_key_jwt"]);
    expect(s.token_endpoint_auth_signing_alg_values_supported).toEqual(["RS384", "ES384"]);
    expect(s.grant_types_supported).toEqual(["client_credentials"]);
  });
});

describe("content rules (D61, D65)", () => {
  it("the patient carries the record number and MRN, never a national ID", () => {
    const p = toFhir("Patient", ROWS.Patient[0], SYS) as {
      identifier: { system: string; value: string }[];
    };
    expect(p.identifier.map((i) => i.value)).toEqual(["HA-EMK8V4N6", "INZ-000104"]);
    expect(JSON.stringify(p)).not.toMatch(/national|nid/i);
    expect((toFhir("Patient", ROWS.Patient[1], SYS) as { gender: string }).gender).toBe("unknown");
  });

  it("diagnoses carry ICD-10; a ruled-out one is refuted with no clinical status", () => {
    const c = toFhir("Condition", ROWS.Condition[1], SYS);
    expect(at(c, "code", "coding", 0)).toEqual({
      system: "http://hl7.org/fhir/sid/icd-10",
      code: "D50.9",
    });
    const r = toFhir("Condition", ROWS.Condition[2], SYS);
    expect(at(r, "verificationStatus", "coding", 0, "code")).toBe("refuted");
    expect(r.clinicalStatus).toBeUndefined();
  });

  it("an allergy entered in error has no clinical status", () => {
    const a = toFhir("AllergyIntolerance", ROWS.AllergyIntolerance[2], SYS);
    expect(at(a, "verificationStatus", "coding", 0, "code")).toBe("entered-in-error");
    expect(a.clinicalStatus).toBeUndefined();
  });

  it("uses LOINC and ATC only for names it is sure of", () => {
    expect(loincFor("Full blood count")?.[0]).toBe("58410-2");
    expect(loincFor("Malaria rapid diagnostic test")).toBeUndefined();
    expect(atcFor("Amlodipine")?.[0]).toBe("C08CA01");
    expect(atcFor("Vitamin D (fictional)")).toBeUndefined();
    const sr = toFhir("ServiceRequest", ROWS.ServiceRequest[1], SYS);
    expect(sr.code).toEqual({ text: "Malaria rapid diagnostic test" });
  });

  it("documents point to the Binary endpoint", () => {
    const d = toFhir("DocumentReference", ROWS.DocumentReference[0], SYS);
    expect(at(d, "content", 0, "attachment", "url")).toBe(`${SYS.base}/Binary/${id(70)}`);
  });
});

describe("SMART scopes (D62)", () => {
  it("grants what was asked, within what was registered", () => {
    expect(grantScopes("system/*.read", ["*"])).toEqual([...FHIR_TYPES]);
    expect(grantScopes("system/*.read", ["Patient", "Encounter"])).toEqual([
      "Patient",
      "Encounter",
    ]);
    expect(grantScopes("system/Patient.rs system/Condition.read", ["*"])).toEqual([
      "Patient",
      "Condition",
    ]);
    expect(grantScopes("system/Encounter.read", ["Patient"])).toEqual([]);
  });

  it("never grants writes, user or patient scopes", () => {
    expect(
      grantScopes("system/*.write system/Patient.cruds user/*.read patient/*.read", ["*"]),
    ).toEqual([]);
    expect(grantScopes("system/Binary.read system/Foo.read", ["*"])).toEqual([]);
  });

  it("describes the grant", () => {
    expect(scopeString([...FHIR_TYPES])).toBe("system/*.read");
    expect(scopeString(["Patient", "Condition"])).toBe("system/Patient.read system/Condition.read");
  });
});
