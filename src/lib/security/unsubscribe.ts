import { hmacHex, safeEqual } from "./signing";

/**
 * D60: one-click unsubscribe links. The token names one person, category and
 * channel and is signed with APP_SIGNING_SECRET, so it works without signing
 * in but cannot be forged or pointed at anyone else. Security notices never
 * get one.
 */
const CATEGORIES = ["messages", "record", "appointments", "requests", "work", "account"] as const;
export type UnsubscribeCategory = (typeof CATEGORIES)[number];
export type Unsubscribe = {
  userId: string;
  category: UnsubscribeCategory;
  channel: "email" | "sms";
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const payload = (u: Unsubscribe) => `unsubscribe:v1:${u.userId}:${u.category}:${u.channel}`;

export async function signUnsubscribe(secret: string, u: Unsubscribe): Promise<string> {
  return `${u.userId}.${u.category}.${u.channel}.${await hmacHex(secret, payload(u))}`;
}

export async function verifyUnsubscribe(
  secret: string,
  token: string | null | undefined,
): Promise<Unsubscribe | null> {
  if (!token || token.length > 200) return null;
  const [userId, category, channel, sig, ...rest] = token.split(".");
  if (rest.length || !UUID.test(userId ?? "") || !/^[0-9a-f]{64}$/.test(sig ?? "")) return null;
  if (!(CATEGORIES as readonly string[]).includes(category ?? "")) return null;
  if (channel !== "email" && channel !== "sms") return null;
  const u = { userId, category: category as UnsubscribeCategory, channel } as Unsubscribe;
  return safeEqual(sig, await hmacHex(secret, payload(u))) ? u : null;
}
