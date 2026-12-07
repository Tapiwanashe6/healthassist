import { hmacHex, safeEqual } from "./signing";

/**
 * D52: the server-side idle limit. A signed cookie records the user, the
 * last time they were active and their limit in minutes. The proxy refreshes
 * it on every request and signs the user out once it has lapsed, whatever the
 * browser does. The limit itself comes from the country's settings at sign-in.
 */
export const IDLE_COOKIE = "ha_activity";
/** Used until sign-in sets the user's own limit: the strict (staff) default. */
export const DEFAULT_IDLE_MINUTES = 15;

export type Activity = { userId: string; lastSeen: number; minutes: number };

export async function encodeActivity(secret: string, a: Activity): Promise<string> {
  const body = `${a.userId}.${Math.floor(a.lastSeen / 1000)}.${a.minutes}`;
  return `${body}.${await hmacHex(secret, body)}`;
}

/** The cookie's content if it is genuine and belongs to `userId`, else null. */
export async function decodeActivity(
  secret: string,
  value: string | undefined,
  userId: string,
): Promise<Activity | null> {
  const parts = value?.split(".");
  if (!parts || parts.length !== 4) return null;
  const [uid, seconds, minutes, sig] = parts;
  if (uid !== userId || !/^\d{1,12}$/.test(seconds) || !/^\d{1,3}$/.test(minutes)) return null;
  if (!safeEqual(sig, await hmacHex(secret, `${uid}.${seconds}.${minutes}`))) return null;
  const m = Number(minutes);
  if (m < 5 || m > 120) return null;
  return { userId: uid, lastSeen: Number(seconds) * 1000, minutes: m };
}

export function hasLapsed(a: Activity, now: number): boolean {
  return now - a.lastSeen > a.minutes * 60_000;
}

/** The limit to show in the browser; the cookie is verified by the proxy. */
export function minutesFromCookie(value: string | undefined): number {
  const m = Number(value?.split(".")[2]);
  return Number.isInteger(m) && m >= 5 && m <= 120 ? m : DEFAULT_IDLE_MINUTES;
}

export const idleCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure:
    process.env.NODE_ENV === "production" &&
    !process.env.NEXT_PUBLIC_SITE_URL?.startsWith("http://"),
};
