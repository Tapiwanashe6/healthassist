import { NextResponse, type NextRequest } from "next/server";
import { clearIdleClock } from "@/lib/auth/activity-cookie";
import { createClient } from "@/lib/supabase/server";

/**
 * D52: the idle watcher signs the user out when their limit passes (the
 * proxy would refuse the next request anyway). Open chart sessions close
 * first. POST from this site only.
 */
export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const supabase = await createClient();
  await supabase.rpc("close_my_chart_sessions");
  await supabase.auth.signOut();
  await clearIdleClock();
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
