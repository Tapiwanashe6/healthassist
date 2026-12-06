import { NextResponse, type NextRequest } from "next/server";
import { publicEnv } from "@/lib/env";
import { buildCsp, newNonce } from "@/lib/security/csp";
import { updateSession } from "@/lib/supabase/proxy";

const PROTECTED_PREFIXES = [
  "/patient",
  "/doctor",
  "/admin",
  "/verification",
  "/onboarding",
  "/dashboard",
];
const AUTH_PAGES = ["/login", "/register"];

/**
 * D15: refreshes the session and does coarse routing only. Authorization is
 * enforced again in each workspace layout (requireWorkspace) and finally by RLS.
 * D45: every response carries a strict CSP with a fresh nonce; Next reads the
 * nonce from the request header and puts it on its own scripts.
 */
export async function proxy(request: NextRequest) {
  const csp = buildCsp({
    nonce: newNonce(),
    supabaseUrl: publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    dev: process.env.NODE_ENV === "development",
  });
  const withCsp = (res: NextResponse) => {
    res.headers.set("Content-Security-Policy", csp);
    return res;
  };
  const { response, userId } = await updateSession(request, { "Content-Security-Policy": csp });
  const { pathname, search } = request.nextUrl;

  const isProtected = PROTECTED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
  if (isProtected && !userId) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("next", `${pathname}${search}`);
    return withCsp(NextResponse.redirect(url));
  }

  if (userId && AUTH_PAGES.includes(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return withCsp(NextResponse.redirect(url));
  }

  // Authenticated pages must never be stored by shared caches.
  if (isProtected) {
    response.headers.set("Cache-Control", "private, no-store");
  }

  return withCsp(response);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
