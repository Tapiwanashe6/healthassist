import { NextResponse, type NextRequest } from "next/server";
import { publicEnv } from "@/lib/env";
import { getAppSigningSecret, getAppSigningSecrets } from "@/lib/env.server";
import { buildCsp, newNonce } from "@/lib/security/csp";
import { withAnySecret } from "@/lib/security/rotation";
import {
  DEFAULT_IDLE_MINUTES,
  IDLE_COOKIE,
  decodeActivity,
  encodeActivity,
  hasLapsed,
  idleCookieOptions,
} from "@/lib/security/idle";
import { updateSession } from "@/lib/supabase/proxy";

const PROTECTED_PREFIXES = [
  "/patient",
  "/doctor",
  "/admin",
  "/verification",
  "/onboarding",
  "/dashboard",
  "/mfa",
  "/settings",
];
const AUTH_PAGES = ["/login", "/register"];

/**
 * D15: refreshes the session and does coarse routing only. Authorization is
 * enforced again in each workspace layout (requireWorkspace) and finally by RLS.
 * D45: every response carries a strict CSP with a fresh nonce; Next reads the
 * nonce from the request header and puts it on its own scripts.
 * D52: a signed-in user idle past their limit is signed out here, on the
 * server, whatever the browser does; otherwise their activity is recorded.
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
  const session = await updateSession(request, { "Content-Security-Policy": csp });
  const { userId, supabase } = session;
  const { pathname, search } = request.nextUrl;

  const isProtected = PROTECTED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
  const toLogin = (reason?: string) => {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    if (reason) url.searchParams.set("reason", reason);
    else url.searchParams.set("next", `${pathname}${search}`);
    return url;
  };

  if (userId) {
    const secret = getAppSigningSecret();
    const now = Date.now();
    const cookie = request.cookies.get(IDLE_COOKIE)?.value;
    // D67: a cookie signed with the previous secret still counts during a rotation.
    const activity = await withAnySecret(getAppSigningSecrets(), (s) =>
      decodeActivity(s, cookie, userId),
    );
    if (activity && hasLapsed(activity, now)) {
      await supabase.rpc("close_my_chart_sessions");
      await supabase.auth.signOut({ scope: "local" });
      const res = NextResponse.redirect(toLogin("idle"));
      for (const c of session.response.cookies.getAll()) res.cookies.set(c);
      res.cookies.delete(IDLE_COOKIE);
      return withCsp(res);
    }
    session.response.cookies.set(
      IDLE_COOKIE,
      await encodeActivity(secret, {
        userId,
        lastSeen: now,
        minutes: activity?.minutes ?? DEFAULT_IDLE_MINUTES,
      }),
      idleCookieOptions,
    );
  }

  if (isProtected && !userId) {
    return withCsp(NextResponse.redirect(toLogin()));
  }

  if (userId && AUTH_PAGES.includes(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    const res = NextResponse.redirect(url);
    for (const c of session.response.cookies.getAll()) res.cookies.set(c);
    return withCsp(res);
  }

  const response = session.response;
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
