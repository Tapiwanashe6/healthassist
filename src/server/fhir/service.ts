import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { FhirDbError, fhirDocumentFile, fhirEverything, fhirSearch } from "@/lib/supabase/admin";
import { fhirBaseUrl, verifyAccessToken, type FhirCaller } from "./auth";
import { bundle, operationOutcome, toFhir, type IssueCode, type Row } from "./map";
import { isFhirType, type FhirType } from "./scopes";

/**
 * D61: the read API. Every request needs a valid access token (D62); the
 * database applies the access rule (D63), the rate limits and the audit (D64).
 * JSON only; every error is an OperationOutcome.
 */
export const FHIR_JSON = "application/fhir+json; charset=utf-8";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PATIENT_TYPES: readonly FhirType[] = [
  "Encounter",
  "Condition",
  "AllergyIntolerance",
  "MedicationRequest",
  "MedicationStatement",
  "ServiceRequest",
  "Observation",
  "DiagnosticReport",
  "DocumentReference",
];
const COMMON_PARAMS = ["_count", "_offset", "_format", "_lastUpdated", "_id"];
const SEARCH_PARAMS: Record<string, string[]> = {
  Patient: ["identifier"],
  Organization: [],
  Practitioner: [],
  ...Object.fromEntries(PATIENT_TYPES.map((t) => [t, ["patient"]])),
};

const headers = { "Content-Type": FHIR_JSON, "Cache-Control": "no-store" };

export function fhirJson(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new NextResponse(JSON.stringify(body), { status, headers: { ...headers, ...extra } });
}

export function fhirError(status: number, code: IssueCode, diagnostics: string, extra = {}) {
  return fhirJson(operationOutcome(code, diagnostics), status, extra);
}

const unauthorized = () =>
  fhirError(401, "security", "A valid access token is required.", {
    "WWW-Authenticate": 'Bearer error="invalid_token"',
  });

function fromDbError(e: unknown) {
  const code = e instanceof FhirDbError ? e.message : "";
  switch (code) {
    case "fhir_client_inactive":
      return unauthorized();
    case "fhir_scope_denied":
      return fhirError(403, "forbidden", "This client may not read that resource type.");
    case "rate_limited":
      return fhirError(429, "throttled", "Too many requests. Try again in a minute.", {
        "Retry-After": "60",
      });
    case "invalid_input":
    case "fhir_unsupported_type":
      return fhirError(400, "invalid", "The request is not valid.");
    default:
      return fhirError(500, "exception", "The request could not be completed.");
  }
}

class BadRequest extends Error {}

function int(v: string | null, def: number, min: number, max: number): number {
  if (v === null) return def;
  if (!/^\d{1,6}$/.test(v)) throw new BadRequest("_count and _offset must be whole numbers.");
  return Math.min(Math.max(Number(v), min), max);
}

/** `_lastUpdated=ge2026-01-01` (or gt); other comparators are not supported. */
function since(v: string | null): string | undefined {
  if (v === null) return undefined;
  const m = /^(ge|gt)(\d{4}-\d{2}-\d{2}(T[0-9:.]+(Z|[+-]\d{2}:\d{2}))?)$/.exec(v);
  const d = m ? new Date(m[2]) : null;
  if (!d || Number.isNaN(d.getTime())) {
    throw new BadRequest("_lastUpdated supports ge or gt with a date or instant.");
  }
  return d.toISOString();
}

function patientRef(v: string | null): string | undefined {
  if (v === null) return undefined;
  const id = v.replace(/^(?:.*\/)?Patient\//, "");
  if (!UUID.test(id)) throw new BadRequest("patient must be a Patient id.");
  return id;
}

function identifier(v: string | null): string | undefined {
  if (v === null) return undefined;
  const value = v.includes("|") ? v.slice(v.indexOf("|") + 1) : v;
  if (!value || value.length > 64) throw new BadRequest("identifier is not valid.");
  return value;
}

function selfUrl(request: NextRequest) {
  return `${fhirBaseUrl()}${request.nextUrl.pathname.replace(/^\/api\/v1\/fhir/, "")}${request.nextUrl.search}`;
}

function pageUrl(request: NextRequest, offset: number) {
  const url = new URL(selfUrl(request));
  url.searchParams.set("_offset", String(offset));
  return url.toString();
}

async function search(request: NextRequest, caller: FhirCaller, type: FhirType) {
  const q = request.nextUrl.searchParams;
  for (const key of new Set(q.keys())) {
    if (!COMMON_PARAMS.includes(key) && !SEARCH_PARAMS[type].includes(key)) {
      throw new BadRequest(`Search parameter ${key} is not supported for ${type}.`);
    }
  }
  const id = q.get("_id");
  if (id !== null && !UUID.test(id))
    return fhirJson(bundle("searchset", [], sys(), { self: selfUrl(request) }));
  const patientId = patientRef(q.get("patient"));
  const ident = identifier(q.get("identifier"));
  // No bulk listing of patients or their records (bulk export is out of scope).
  if (type === "Patient" && !ident && !id) {
    throw new BadRequest("Patient search needs identifier or _id.");
  }
  if (PATIENT_TYPES.includes(type) && !patientId && !id) {
    throw new BadRequest(`${type} search needs patient or _id.`);
  }
  const count = int(q.get("_count"), 50, 1, 200);
  const offset = int(q.get("_offset"), 0, 0, 100000);
  const rows = (await fhirSearch({
    clientId: caller.clientId,
    type,
    id: id ?? undefined,
    patientId,
    identifier: ident,
    since: since(q.get("_lastUpdated")),
    limit: count,
    offset,
  })) as Row[];
  return fhirJson(
    bundle(
      "searchset",
      rows.map((r) => toFhir(type, r, sys())),
      sys(),
      {
        self: selfUrl(request),
        next: rows.length === count ? pageUrl(request, offset + count) : undefined,
      },
    ),
  );
}

async function read(caller: FhirCaller, type: FhirType, id: string) {
  if (!UUID.test(id)) return fhirError(404, "not-found", `${type}/${id} is not available.`);
  const rows = (await fhirSearch({
    clientId: caller.clientId,
    type,
    id,
    limit: 1,
    offset: 0,
  })) as Row[];
  if (rows.length === 0) return fhirError(404, "not-found", `${type}/${id} is not available.`);
  return fhirJson(toFhir(type, rows[0], sys()));
}

async function everything(request: NextRequest, caller: FhirCaller, patientId: string) {
  if (!UUID.test(patientId)) return fhirError(404, "not-found", "Patient is not available.");
  const q = request.nextUrl.searchParams;
  for (const key of q.keys()) {
    if (!["_count", "_offset", "_format"].includes(key)) {
      throw new BadRequest(`Parameter ${key} is not supported for $everything.`);
    }
  }
  const count = int(q.get("_count"), 100, 1, 500);
  const offset = int(q.get("_offset"), 0, 0, 100000);
  const rows = ((await fhirEverything(caller.clientId, patientId)) as Row[]).filter(
    (r) => r.type && caller.types.includes(r.type),
  );
  if (!rows.some((r) => r.type === "Patient")) {
    return fhirError(404, "not-found", "Patient is not available.");
  }
  const page = rows.slice(offset, offset + count);
  return fhirJson(
    bundle(
      "searchset",
      page.map((r) => toFhir(r.type!, r, sys())),
      sys(),
      {
        self: selfUrl(request),
        next: offset + count < rows.length ? pageUrl(request, offset + count) : undefined,
      },
    ),
  );
}

async function binary(caller: FhirCaller, id: string) {
  if (!caller.types.includes("DocumentReference")) {
    return fhirError(403, "forbidden", "This client may not read documents.");
  }
  if (!UUID.test(id)) return fhirError(404, "not-found", "Binary is not available.");
  const file = await fhirDocumentFile(caller.clientId, id);
  if (!file) return fhirError(404, "not-found", "Binary is not available.");
  return new NextResponse(file.bytes, {
    status: 200,
    headers: {
      "Content-Type": file.mimeType,
      "Content-Disposition": "attachment",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

const sys = () => ({ base: fhirBaseUrl() });

export async function handleFhirGet(request: NextRequest, path: string[]) {
  const caller = await verifyAccessToken(request.headers.get("authorization"));
  if (!caller) return unauthorized();
  const format = request.nextUrl.searchParams.get("_format");
  if (format && !["json", "application/json", "application/fhir+json"].includes(format)) {
    return fhirError(406, "not-supported", "Only JSON is supported.");
  }
  try {
    const [type, id, op, ...rest] = path;
    if (rest.length > 0 || !type) return fhirError(404, "not-found", "Unknown path.");
    if (type === "Binary" && id && !op) return await binary(caller, id);
    if (!isFhirType(type)) return fhirError(404, "not-supported", `${type} is not supported.`);
    if (!caller.types.includes(type)) {
      return fhirError(403, "forbidden", "The access token does not cover that resource type.");
    }
    if (!id) return await search(request, caller, type);
    if (!op) return await read(caller, type, id);
    if (type === "Patient" && op === "$everything") return await everything(request, caller, id);
    return fhirError(404, "not-supported", "Unknown operation.");
  } catch (e) {
    if (e instanceof BadRequest) return fhirError(400, "invalid", e.message);
    return fromDbError(e);
  }
}
