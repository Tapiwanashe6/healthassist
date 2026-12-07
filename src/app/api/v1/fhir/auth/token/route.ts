import { NextResponse, type NextRequest } from "next/server";
import { clientIpHash } from "@/lib/security/client-ip";
import { takePublicRateLimit } from "@/lib/supabase/admin";
import { ACCESS_TOKEN_SECONDS, TokenError, exchangeClientAssertion } from "@/server/fhir/auth";

/**
 * D62: OAuth 2.0 client_credentials with a signed client assertion
 * (SMART Backend Services). Returns a 5-minute bearer token.
 */
const noStore = { "Cache-Control": "no-store", Pragma: "no-cache" };

export async function POST(request: NextRequest) {
  // D70: per-address limit before any work (120 a minute).
  if (!(await takePublicRateLimit("fhir_token_ip", await clientIpHash(request.headers)))) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { ...noStore, "Retry-After": "60" } },
    );
  }
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400, headers: noStore });
  }
  const form = await request.formData().catch(() => null);
  const get = (k: string) => {
    const v = form?.get(k);
    return typeof v === "string" ? v : null;
  };
  try {
    const { accessToken, scope } = await exchangeClientAssertion({
      grantType: get("grant_type"),
      scope: get("scope"),
      assertionType: get("client_assertion_type"),
      assertion: get("client_assertion"),
    });
    return NextResponse.json(
      { access_token: accessToken, token_type: "bearer", expires_in: ACCESS_TOKEN_SECONDS, scope },
      { headers: noStore },
    );
  } catch (e) {
    if (e instanceof TokenError) {
      return NextResponse.json({ error: e.error }, { status: e.status, headers: noStore });
    }
    return NextResponse.json({ error: "server_error" }, { status: 500, headers: noStore });
  }
}
