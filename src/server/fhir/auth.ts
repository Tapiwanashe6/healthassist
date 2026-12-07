import "server-only";
import {
  SignJWT,
  createLocalJWKSet,
  decodeJwt,
  decodeProtectedHeader,
  jwtVerify,
  type JSONWebKeySet,
} from "jose";
import { publicEnv } from "@/lib/env";
import { getAppSigningSecret, getAppSigningSecrets } from "@/lib/env.server";
import { hmacHex } from "@/lib/security/signing";
import { fhirClientForAuth, recordFhirAssertion } from "@/lib/supabase/admin";
import { FHIR_TYPES, type FhirType, grantScopes, scopeString } from "./scopes";

/**
 * D62: SMART Backend Services (client_credentials + private_key_jwt).
 *
 * A registered, platform-approved system signs a short assertion with its
 * private key; we check it against the JWKS the hospital admin registered,
 * refuse replays (the database keeps each jti until it expires) and issue a
 * 5-minute access token. The access token is an HS256 JWT signed with a key
 * derived from APP_SIGNING_SECRET for this purpose only. It carries only the
 * client id and granted resource types: the database re-checks on every
 * request that the client is still active, so revoking takes effect at once.
 */
export const ACCESS_TOKEN_SECONDS = 300;
const MAX_ASSERTION_SECONDS = 300;
const CLOCK_SKEW_SECONDS = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const fhirBaseUrl = () => `${publicEnv.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")}/api/v1/fhir`;
export const tokenUrl = () => `${fhirBaseUrl()}/auth/token`;

export class TokenError extends Error {
  constructor(
    readonly error:
      "invalid_request" | "invalid_client" | "invalid_scope" | "unsupported_grant_type",
    readonly status: 400 | 401 = 400,
  ) {
    super(error);
  }
}

type AccessKey = { kid: string; key: Uint8Array };
const accessKeys = new Map<string, Promise<AccessKey>>();

/**
 * D67: one HS256 key per APP_SIGNING_SECRET value, named by a key id (a hash
 * of the derived key, never the secret), so tokens issued just before a
 * rotation keep working until they expire.
 */
function accessKeyFor(secret: string): Promise<AccessKey> {
  let k = accessKeys.get(secret);
  if (!k) {
    k = (async () => {
      const hex = await hmacHex(secret, "fhir-access-token:v1");
      const kid = (await hmacHex(hex, "fhir-access-token-kid:v1")).slice(0, 16);
      return { kid, key: Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16)) };
    })();
    accessKeys.set(secret, k);
  }
  return k;
}

/** Checks the client assertion; returns the client id and its granted types. */
export async function exchangeClientAssertion(form: {
  grantType: string | null;
  scope: string | null;
  assertionType: string | null;
  assertion: string | null;
}): Promise<{ accessToken: string; scope: string }> {
  if (form.grantType !== "client_credentials") throw new TokenError("unsupported_grant_type");
  if (
    form.assertionType !== "urn:ietf:params:oauth:client-assertion-type:jwt-bearer" ||
    !form.assertion ||
    form.assertion.length > 8192 ||
    !form.scope ||
    form.scope.length > 1000
  ) {
    throw new TokenError("invalid_request");
  }

  let clientId: string;
  try {
    const claims = decodeJwt(form.assertion);
    clientId = String(claims.iss ?? "");
  } catch {
    throw new TokenError("invalid_client", 401);
  }
  if (!UUID.test(clientId)) throw new TokenError("invalid_client", 401);

  const client = await fhirClientForAuth(clientId);
  if (!client || client.status !== "active" || !client.hospital_active) {
    throw new TokenError("invalid_client", 401);
  }

  let jti: string;
  let exp: number;
  try {
    const { payload } = await jwtVerify(
      form.assertion,
      createLocalJWKSet(client.jwks as unknown as JSONWebKeySet),
      {
        algorithms: ["RS384", "ES384"],
        issuer: clientId,
        subject: clientId,
        audience: tokenUrl(),
        requiredClaims: ["exp", "jti"],
        clockTolerance: CLOCK_SKEW_SECONDS,
      },
    );
    jti = String(payload.jti);
    exp = payload.exp!;
  } catch {
    throw new TokenError("invalid_client", 401);
  }
  const now = Math.floor(Date.now() / 1000);
  if (exp - now > MAX_ASSERTION_SECONDS + CLOCK_SKEW_SECONDS) {
    throw new TokenError("invalid_client", 401);
  }

  const granted = grantScopes(form.scope, client.resource_types);
  if (granted.length === 0) throw new TokenError("invalid_scope");

  // Refuses a replayed jti, rate-limits and audits fhir.token_issued.
  const recorded = await recordFhirAssertion(
    clientId,
    jti,
    new Date(Math.max(exp, now + 1) * 1000),
  );
  if (recorded !== "ok") throw new TokenError("invalid_client", 401);

  return { accessToken: await issueAccessToken(clientId, granted), scope: scopeString(granted) };
}

/** A 5-minute access token for a verified client, signed with the current secret. */
export async function issueAccessToken(clientId: string, granted: FhirType[]): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const signing = await accessKeyFor(getAppSigningSecret());
  return new SignJWT({ scope: scopeString(granted), types: granted })
    .setProtectedHeader({ alg: "HS256", typ: "at+jwt", kid: signing.kid })
    .setIssuer(fhirBaseUrl())
    .setAudience(fhirBaseUrl())
    .setSubject(clientId)
    .setIssuedAt(now)
    .setExpirationTime(now + ACCESS_TOKEN_SECONDS)
    .setJti(crypto.randomUUID())
    .sign(signing.key);
}

export type FhirCaller = { clientId: string; types: FhirType[] };

/** Reads the bearer token; null when it is missing, tampered with or expired. */
export async function verifyAccessToken(header: string | null): Promise<FhirCaller | null> {
  const token = header?.match(/^Bearer ([A-Za-z0-9._-]{20,2048})$/)?.[1];
  if (!token) return null;
  try {
    const keys = await Promise.all(getAppSigningSecrets().map(accessKeyFor));
    const kid = decodeProtectedHeader(token).kid;
    const match = keys.find((k) => k.kid === kid);
    if (!match) return null;
    const { payload, protectedHeader } = await jwtVerify(token, match.key, {
      algorithms: ["HS256"],
      issuer: fhirBaseUrl(),
      audience: fhirBaseUrl(),
      requiredClaims: ["exp", "sub"],
    });
    if (protectedHeader.typ !== "at+jwt" || !UUID.test(payload.sub ?? "")) return null;
    const types = Array.isArray(payload.types)
      ? payload.types.filter((t): t is FhirType => (FHIR_TYPES as readonly string[]).includes(t))
      : [];
    return { clientId: payload.sub!, types };
  } catch {
    return null;
  }
}
