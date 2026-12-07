import type { FhirType } from "./scopes";

/**
 * D61/D65: pure mapping from the database's rows (private.fhir_rows) to FHIR
 * R4 (4.0.1) JSON. Nothing here decides who may see what: the rows arrive
 * already filtered by private.system_can_view. Identifiers never include a
 * national ID; codes are ICD-10 for diagnoses, and LOINC and ATC only where
 * the name matches a short list of codes we are sure of (otherwise text).
 */
export type Row = {
  id: string;
  patient_id: string | null;
  last_updated: string;
  data: Record<string, unknown>;
  type?: FhirType;
};
type Json = Record<string, unknown>;

export type Systems = { base: string };

const ICD10 = "http://hl7.org/fhir/sid/icd-10";
const LOINC = "http://loinc.org";
const ATC = "http://www.whocc.no/atc";
const SNOMED = "http://snomed.info/sct";

/** Lower-case names to LOINC codes; only codes we are certain of. */
const LOINC_CODES: Record<string, [string, string]> = {
  "full blood count": ["58410-2", "CBC panel - Blood by Automated count"],
  "complete blood count": ["58410-2", "CBC panel - Blood by Automated count"],
  haemoglobin: ["718-7", "Hemoglobin [Mass/volume] in Blood"],
  hemoglobin: ["718-7", "Hemoglobin [Mass/volume] in Blood"],
  "blood glucose": ["2345-7", "Glucose [Mass/volume] in Serum or Plasma"],
  hba1c: ["4548-4", "Hemoglobin A1c/Hemoglobin.total in Blood"],
  creatinine: ["2160-0", "Creatinine [Mass/volume] in Serum or Plasma"],
};

/** First word(s) of a medicine name to ATC codes; only codes we are certain of. */
const ATC_CODES: Record<string, [string, string]> = {
  amlodipine: ["C08CA01", "amlodipine"],
  "artemether-lumefantrine": ["P01BF01", "artemether and lumefantrine"],
  paracetamol: ["N02BE01", "paracetamol"],
  amoxicillin: ["J01CA04", "amoxicillin"],
  metformin: ["A10BA02", "metformin"],
  ibuprofen: ["M01AE01", "ibuprofen"],
};

export function loincFor(name: string): [string, string] | undefined {
  return LOINC_CODES[name.trim().toLowerCase()];
}

export function atcFor(medicine: string): [string, string] | undefined {
  const key = medicine.trim().toLowerCase();
  return ATC_CODES[key] ?? ATC_CODES[key.split(/\s+/)[0] ?? ""];
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v : undefined;
const instant = (v: unknown): string | undefined => {
  const s = str(v);
  if (!s) return undefined;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
};
const date = (v: unknown): string | undefined => {
  const s = str(v);
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined;
};
const ref = (type: string, id: unknown) => (str(id) ? { reference: `${type}/${id}` } : undefined);
const coding = (system: string, code: string, display?: string) => ({
  system,
  code,
  ...(display ? { display } : {}),
});
/** Drops undefined fields and empty arrays so the output stays schema-valid. */
function clean<T extends Json>(o: T): T {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) delete o[k];
  }
  return o;
}
const join = (...parts: unknown[]) =>
  parts
    .map(str)
    .filter((p): p is string => !!p)
    .join(", ") || undefined;

function base(type: string, row: Row): Json {
  return { resourceType: type, id: row.id, meta: { lastUpdated: instant(row.last_updated) } };
}

function patient(row: Row, sys: Systems): Json {
  const d = row.data;
  const gender = (
    { female: "female", male: "male", intersex: "other", prefer_not_to_say: "unknown" } as Record<
      string,
      string
    >
  )[String(d.sex_at_birth)];
  return clean({
    ...base("Patient", row),
    identifier: [
      str(d.record_number) && {
        use: "official",
        system: `${sys.base}/sid/record-number`,
        value: d.record_number,
      },
      str(d.hospital_mrn) && {
        use: "usual",
        type: {
          coding: [
            coding("http://terminology.hl7.org/CodeSystem/v2-0203", "MR", "Medical record number"),
          ],
        },
        system: `${sys.base}/sid/hospital-mrn`,
        value: d.hospital_mrn,
      },
    ].filter(Boolean),
    active: true,
    name: str(d.full_name) ? [{ text: d.full_name }] : undefined,
    gender,
    birthDate: date(d.date_of_birth),
  });
}

function organization(row: Row, sys: Systems): Json {
  const d = row.data;
  return clean({
    ...base("Organization", row),
    identifier: str(d.slug) ? [{ system: `${sys.base}/sid/hospital`, value: d.slug }] : undefined,
    active: true,
    type: [
      {
        coding: [
          coding(
            "http://terminology.hl7.org/CodeSystem/organization-type",
            "prov",
            "Healthcare Provider",
          ),
        ],
      },
    ],
    name: str(d.name),
    address: str(d.jurisdiction_code) ? [{ country: d.jurisdiction_code }] : undefined,
  });
}

function practitioner(row: Row, sys: Systems): Json {
  const d = row.data;
  return clean({
    ...base("Practitioner", row),
    extension: [
      {
        url: `${sys.base}/StructureDefinition/licence-verified`,
        valueBoolean: d.licence_verified === true,
      },
    ],
    active: true,
    name: str(d.full_name) ? [{ text: d.full_name }] : undefined,
  });
}

function encounter(row: Row): Json {
  const d = row.data;
  return clean({
    ...base("Encounter", row),
    status: "finished",
    class: coding("http://terminology.hl7.org/CodeSystem/v3-ActCode", "AMB", "ambulatory"),
    subject: ref("Patient", row.patient_id),
    participant: ref("Practitioner", d.doctor_id)
      ? [{ individual: ref("Practitioner", d.doctor_id) }]
      : undefined,
    period: clean({
      start: instant(d.started_at) ?? instant(d.signed_at),
      end: instant(d.signed_at),
    }),
    reasonCode: str(d.reason_for_visit) ? [{ text: d.reason_for_visit }] : undefined,
    serviceProvider: ref("Organization", d.hospital_id),
  });
}

function condition(row: Row): Json {
  const d = row.data;
  const status = String(d.status);
  const verification =
    (
      { provisional: "provisional", confirmed: "confirmed", ruled_out: "refuted" } as Record<
        string,
        string
      >
    )[status] ?? "unconfirmed";
  return clean({
    ...base("Condition", row),
    clinicalStatus:
      verification === "refuted"
        ? undefined
        : {
            coding: [coding("http://terminology.hl7.org/CodeSystem/condition-clinical", "active")],
          },
    verificationStatus: {
      coding: [coding("http://terminology.hl7.org/CodeSystem/condition-ver-status", verification)],
    },
    category: [
      {
        coding: [
          coding(
            "http://terminology.hl7.org/CodeSystem/condition-category",
            "encounter-diagnosis",
            "Encounter Diagnosis",
          ),
        ],
      },
    ],
    code: clean({
      coding: str(d.icd10_code) ? [coding(ICD10, String(d.icd10_code))] : undefined,
      text: str(d.description),
    }),
    subject: ref("Patient", row.patient_id),
    encounter: ref("Encounter", d.encounter_id),
    recordedDate: instant(d.recorded_at),
    recorder: ref("Practitioner", d.recorded_by),
  });
}

function allergy(row: Row): Json {
  const d = row.data;
  const change = str(d.change);
  const inError = change === "entered_in_error";
  const severity = ["mild", "moderate", "severe"].includes(String(d.severity))
    ? String(d.severity)
    : undefined;
  return clean({
    ...base("AllergyIntolerance", row),
    clinicalStatus: inError
      ? undefined
      : {
          coding: [
            coding(
              "http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical",
              change === "resolved" ? "resolved" : "active",
            ),
          ],
        },
    verificationStatus: {
      coding: [
        coding(
          "http://terminology.hl7.org/CodeSystem/allergyintolerance-verification",
          inError ? "entered-in-error" : "confirmed",
        ),
      ],
    },
    criticality: severity === "severe" ? "high" : severity === "mild" ? "low" : undefined,
    code: { text: str(d.substance) ?? "Unknown substance" },
    patient: ref("Patient", row.patient_id),
    recordedDate: instant(d.recorded_at),
    recorder: ref("Practitioner", d.recorded_by),
    reaction: str(d.reaction)
      ? [clean({ manifestation: [{ text: d.reaction }], severity })]
      : undefined,
  });
}

function medicationConcept(d: Json) {
  const medicine = str(d.medicine) ?? "Unknown medicine";
  const atc = atcFor(medicine);
  return clean({
    coding: atc ? [coding(ATC, atc[0], atc[1])] : undefined,
    text: join(medicine, d.strength),
  });
}

const medicationStatus = (change: unknown, stopped: string) =>
  change === "entered_in_error" ? "entered-in-error" : change === "stopped" ? stopped : "active";

function medicationRequest(row: Row): Json {
  const d = row.data;
  return clean({
    ...base("MedicationRequest", row),
    status: medicationStatus(d.change, "stopped"),
    intent: "order",
    medicationCodeableConcept: medicationConcept(d),
    subject: ref("Patient", row.patient_id),
    encounter: ref("Encounter", d.encounter_id),
    authoredOn: instant(d.recorded_at),
    requester: ref("Practitioner", d.recorded_by),
    dosageInstruction: join(d.route, d.frequency, d.duration, d.instructions)
      ? [{ text: join(d.route, d.frequency, d.duration, d.instructions) }]
      : undefined,
    note: str(d.quantity) ? [{ text: `Quantity: ${d.quantity}` }] : undefined,
  });
}

function medicationStatement(row: Row): Json {
  const d = row.data;
  return clean({
    ...base("MedicationStatement", row),
    basedOn: ref("MedicationRequest", d.prescription_id)
      ? [ref("MedicationRequest", d.prescription_id)]
      : undefined,
    status: medicationStatus(d.change, "stopped"),
    medicationCodeableConcept: medicationConcept(d),
    subject: ref("Patient", row.patient_id),
    effectivePeriod: date(d.started_on) ? { start: date(d.started_on) } : undefined,
    dateAsserted: instant(d.recorded_at),
    informationSource: ref("Organization", d.hospital_id),
    dosage: join(d.route, d.frequency, d.instructions)
      ? [{ text: join(d.route, d.frequency, d.instructions) }]
      : undefined,
  });
}

function testCode(d: Json) {
  const name = str(d.investigation_name) ?? str(d.name) ?? "Investigation";
  const loinc = loincFor(name);
  return clean({ coding: loinc ? [coding(LOINC, loinc[0], loinc[1])] : undefined, text: name });
}

function serviceRequest(row: Row): Json {
  const d = row.data;
  const category =
    d.kind === "laboratory"
      ? coding(SNOMED, "108252007", "Laboratory procedure")
      : d.kind === "imaging"
        ? coding(SNOMED, "363679005", "Imaging")
        : undefined;
  return clean({
    ...base("ServiceRequest", row),
    status: "active",
    intent: "order",
    category: category ? [{ coding: [category] }] : undefined,
    code: testCode(d),
    subject: ref("Patient", row.patient_id),
    encounter: ref("Encounter", d.encounter_id),
    authoredOn: instant(d.ordered_at),
    requester: ref("Practitioner", d.ordered_by),
  });
}

function interpretation(v: unknown) {
  const c = (
    {
      normal: ["N", "Normal"],
      abnormal: ["A", "Abnormal"],
      inconclusive: ["IND", "Indeterminate"],
    } as Record<string, [string, string]>
  )[String(v)];
  return c
    ? [
        {
          coding: [
            coding(
              "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation",
              c[0],
              c[1],
            ),
          ],
        },
      ]
    : undefined;
}

function observation(row: Row): Json {
  const d = row.data;
  return clean({
    ...base("Observation", row),
    basedOn: ref("ServiceRequest", d.investigation_id)
      ? [ref("ServiceRequest", d.investigation_id)]
      : undefined,
    status: "final",
    category: [
      {
        coding: [
          coding(
            "http://terminology.hl7.org/CodeSystem/observation-category",
            d.kind === "imaging" ? "imaging" : "laboratory",
          ),
        ],
      },
    ],
    code: testCode(d),
    subject: ref("Patient", row.patient_id),
    encounter: ref("Encounter", d.encounter_id),
    effectiveDateTime: date(d.resulted_on),
    issued: instant(d.released_at),
    performer: ref("Organization", d.hospital_id)
      ? [ref("Organization", d.hospital_id)]
      : undefined,
    valueString: str(d.result_text),
    interpretation: interpretation(d.interpretation),
  });
}

function diagnosticReport(row: Row): Json {
  const d = row.data;
  return clean({
    ...base("DiagnosticReport", row),
    basedOn: ref("ServiceRequest", d.investigation_id)
      ? [ref("ServiceRequest", d.investigation_id)]
      : undefined,
    status: "final",
    category: [
      {
        coding: [
          coding(
            "http://terminology.hl7.org/CodeSystem/v2-0074",
            d.kind === "imaging" ? "RAD" : "LAB",
          ),
        ],
      },
    ],
    code: testCode(d),
    subject: ref("Patient", row.patient_id),
    encounter: ref("Encounter", d.encounter_id),
    effectiveDateTime: date(d.resulted_on),
    issued: instant(d.released_at),
    performer: ref("Organization", d.hospital_id)
      ? [ref("Organization", d.hospital_id)]
      : undefined,
    result: [{ reference: `Observation/${row.id}` }],
    conclusion: str(d.result_text),
  });
}

const DOC_CATEGORY: Record<string, string> = {
  lab_report: "Laboratory report",
  imaging: "Imaging report",
  letter: "Letter",
  discharge_summary: "Discharge summary",
  other: "Other document",
};

function documentReference(row: Row, sys: Systems): Json {
  const d = row.data;
  const size = typeof d.size_bytes === "number" ? d.size_bytes : undefined;
  return clean({
    ...base("DocumentReference", row),
    status: "current",
    type: { text: DOC_CATEGORY[String(d.category)] ?? "Other document" },
    subject: ref("Patient", row.patient_id),
    date: instant(d.available_at),
    custodian: ref("Organization", d.hospital_id),
    description: str(d.title),
    content: [
      {
        attachment: clean({
          contentType: str(d.mime_type),
          url: `${sys.base}/Binary/${row.id}`,
          size,
          title: str(d.title),
        }),
      },
    ],
    context: ref("Encounter", d.encounter_id)
      ? { encounter: [ref("Encounter", d.encounter_id)] }
      : undefined,
  });
}

export function toFhir(type: FhirType, row: Row, sys: Systems): Json {
  switch (type) {
    case "Patient":
      return patient(row, sys);
    case "Organization":
      return organization(row, sys);
    case "Practitioner":
      return practitioner(row, sys);
    case "Encounter":
      return encounter(row);
    case "Condition":
      return condition(row);
    case "AllergyIntolerance":
      return allergy(row);
    case "MedicationRequest":
      return medicationRequest(row);
    case "MedicationStatement":
      return medicationStatement(row);
    case "ServiceRequest":
      return serviceRequest(row);
    case "Observation":
      return observation(row);
    case "DiagnosticReport":
      return diagnosticReport(row);
    case "DocumentReference":
      return documentReference(row, sys);
  }
}

export function bundle(
  kind: "searchset",
  entries: Json[],
  sys: Systems,
  links: { self: string; next?: string },
): Json {
  return {
    resourceType: "Bundle",
    type: kind,
    link: [
      { relation: "self", url: links.self },
      ...(links.next ? [{ relation: "next", url: links.next }] : []),
    ],
    entry: entries.length
      ? entries.map((resource) => ({
          fullUrl: `${sys.base}/${resource.resourceType}/${resource.id}`,
          resource,
          search: { mode: "match" },
        }))
      : undefined,
  };
}

export type IssueCode =
  "invalid" | "security" | "forbidden" | "not-found" | "not-supported" | "throttled" | "exception";

export function operationOutcome(code: IssueCode, diagnostics: string): Json {
  return {
    resourceType: "OperationOutcome",
    issue: [{ severity: "error", code, diagnostics }],
  };
}
