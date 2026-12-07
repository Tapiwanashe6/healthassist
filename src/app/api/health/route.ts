import { NextResponse } from "next/server";
import { deploymentEnv } from "@/lib/deployment";
import { SCHEMA_VERSION } from "@/lib/schema-version";
import { deploymentStatus } from "@/lib/supabase/admin";

/**
 * D69: liveness and readiness for the hosting platform. Public, so it says
 * only whether each check passed: never versions, settings or counts.
 */
export async function GET() {
  const status = await deploymentStatus().catch(() => null);
  const database = status !== null;
  const schema = database && status.schemaVersion === SCHEMA_VERSION;
  const noDevAccounts =
    !database || deploymentEnv(process.env) !== "production" || !status.seedAccountsPresent;
  const ready = database && schema && noDevAccounts;
  return NextResponse.json(
    { status: ready ? "ok" : "not_ready", checks: { database, schema, noDevAccounts } },
    { status: ready ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
