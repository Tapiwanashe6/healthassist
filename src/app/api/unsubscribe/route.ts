import { NextResponse, type NextRequest } from "next/server";
import { publicEnv } from "@/lib/env";
import { getAppSigningSecrets } from "@/lib/env.server";
import { clientIpHash } from "@/lib/security/client-ip";
import { withAnySecret } from "@/lib/security/rotation";
import { verifyUnsubscribe } from "@/lib/security/unsubscribe";
import { takePublicRateLimit, unsubscribeCategory } from "@/lib/supabase/admin";

/**
 * D60: one-click unsubscribe (RFC 8058). The signed token is the authority:
 * it names one person, category and channel and cannot be forged, so no
 * sign-in or Origin check is needed (mail providers post without one). The
 * page at /unsubscribe posts here from a button, so link scanners that only
 * fetch links never unsubscribe anyone.
 */
export async function POST(request: NextRequest) {
  // D70: per-address limit (30 a minute), so tokens cannot be guessed at speed.
  if (!(await takePublicRateLimit("unsubscribe_ip", await clientIpHash(request.headers)))) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const form = await request.formData().catch(() => null);
  const token = request.nextUrl.searchParams.get("t") ?? (form?.get("t") as string | null);
  const u = await withAnySecret(getAppSigningSecrets(), (s) => verifyUnsubscribe(s, token));
  if (!u) return NextResponse.json({ error: "invalid_link" }, { status: 400 });
  await unsubscribeCategory(u.userId, u.category, u.channel);
  // A browser (the confirmation button) is shown the result; a mail provider gets 200.
  if (form?.get("from") === "page") {
    return NextResponse.redirect(
      new URL(`/unsubscribe?done=${u.category}`, publicEnv.NEXT_PUBLIC_SITE_URL),
      303,
    );
  }
  return new NextResponse(null, { status: 200 });
}
