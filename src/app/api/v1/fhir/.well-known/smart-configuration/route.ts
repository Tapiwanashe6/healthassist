import { NextResponse } from "next/server";
import { tokenUrl } from "@/server/fhir/auth";
import { smartConfiguration } from "@/server/fhir/capability";

/** D62: SMART discovery document (public). */
export async function GET() {
  return NextResponse.json(smartConfiguration(tokenUrl()), {
    headers: { "Cache-Control": "no-store" },
  });
}
