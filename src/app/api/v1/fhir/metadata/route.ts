import { fhirBaseUrl, tokenUrl } from "@/server/fhir/auth";
import { capabilityStatement } from "@/server/fhir/capability";
import { fhirJson } from "@/server/fhir/service";

/** D61: the capability statement is public, as FHIR requires. */
export async function GET() {
  return fhirJson(capabilityStatement(fhirBaseUrl(), tokenUrl()));
}
