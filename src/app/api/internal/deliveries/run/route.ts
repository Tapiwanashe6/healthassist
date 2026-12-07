import { NextResponse, type NextRequest } from "next/server";
import { getDeliveryWorkerSecret } from "@/lib/env.server";
import { safeEqual } from "@/lib/security/signing";
import { runDeliveries } from "@/server/notifications/worker";

/**
 * D58: runs one pass of the notification delivery worker. Called by pg_cron
 * (through pg_net) every minute with `Authorization: Bearer <secret>`; the
 * secret lives in the server environment and in Vault, never in the
 * repository. Without a configured secret the route refuses everything.
 */
export async function POST(request: NextRequest) {
  const secret = getDeliveryWorkerSecret();
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!secret || !safeEqual(given, secret)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const summary = await runDeliveries();
  return NextResponse.json(summary, { headers: { "Cache-Control": "no-store" } });
}
