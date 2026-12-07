import { NextResponse, type NextRequest } from "next/server";
import { getDeliveryWorkerSecrets } from "@/lib/env.server";
import { clientIpHash } from "@/lib/security/client-ip";
import { safeEqual } from "@/lib/security/signing";
import { takePublicRateLimit } from "@/lib/supabase/admin";
import { runOperatorReports } from "@/server/notifications/reports";
import { runDeliveries } from "@/server/notifications/worker";

/**
 * D58: runs one pass of the notification delivery worker, and (D68) sends
 * waiting audit anchors and weekly reports. Called by pg_cron (through
 * pg_net) every minute with `Authorization: Bearer <secret>`; the secret
 * lives in the server environment and in Vault, never in the repository.
 * During a rotation the previous secret is accepted until its end date (D67).
 * Without a configured secret the route refuses everything; repeated
 * refusals from one address are limited (D70).
 */
export async function POST(request: NextRequest) {
  const secrets = getDeliveryWorkerSecrets();
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!secrets.some((s) => safeEqual(given, s))) {
    const allowed = await takePublicRateLimit(
      "worker_refused_ip",
      await clientIpHash(request.headers),
    );
    return NextResponse.json(
      { error: allowed ? "forbidden" : "rate_limited" },
      { status: allowed ? 403 : 429 },
    );
  }
  const summary = await runDeliveries();
  const reports = await runOperatorReports();
  return NextResponse.json(
    { ...summary, reports: reports.sent },
    { headers: { "Cache-Control": "no-store" } },
  );
}
