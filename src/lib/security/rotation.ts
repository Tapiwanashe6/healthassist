/**
 * D67: secret rotation. A rotated secret keeps working for a stated overlap
 * so links, cookies and tokens signed just before the change still verify:
 *
 *   NAME                  the current secret (always used to sign)
 *   NAME_PREVIOUS         the old secret, accepted only for verifying…
 *   NAME_PREVIOUS_UNTIL   …until this ISO date-time, at most 30 days ahead.
 *
 * Without a valid end date the previous secret is ignored (fail closed).
 */
export const MAX_OVERLAP_MS = 30 * 24 * 60 * 60 * 1000;

export function secretsFor(
  env: Record<string, string | undefined>,
  name: string,
  now = Date.now(),
): string[] {
  const current = env[name];
  if (!current || current.length < 32) return [];
  const previous = env[`${name}_PREVIOUS`];
  const until = Date.parse(env[`${name}_PREVIOUS_UNTIL`] ?? "");
  const honoured =
    previous &&
    previous.length >= 32 &&
    previous !== current &&
    !Number.isNaN(until) &&
    until > now &&
    until - now <= MAX_OVERLAP_MS;
  return honoured ? [current, previous] : [current];
}

/** The first non-null result of checking with each secret in turn. */
export async function withAnySecret<T>(
  secrets: readonly string[],
  check: (secret: string) => Promise<T | null>,
): Promise<T | null> {
  for (const secret of secrets) {
    const result = await check(secret);
    if (result !== null) return result;
  }
  return null;
}
