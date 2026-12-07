import type { NextRequest } from "next/server";
import { fhirError, handleFhirGet } from "@/server/fhir/service";

/** D61: reads, searches, Patient/$everything and Binary (documents). */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/v1/fhir/[...path]">) {
  const { path } = await ctx.params;
  return handleFhirGet(request, path);
}

const readOnly = () => fhirError(405, "not-supported", "This server is read-only.");
export const POST = readOnly;
export const PUT = readOnly;
export const PATCH = readOnly;
export const DELETE = readOnly;
