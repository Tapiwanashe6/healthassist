import { NextResponse, type NextRequest } from "next/server";

/**
 * D52: the browser reports activity (typing, scrolling) that makes no other
 * request, at most once a minute. The proxy has already refreshed the idle
 * cookie by the time this runs; there is nothing else to do.
 */
export function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
