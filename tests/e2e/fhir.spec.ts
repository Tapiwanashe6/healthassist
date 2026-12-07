import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from "jose";
import { signIn, users } from "./helpers";

/**
 * Phase 10 (D61–D65), end to end, with a fictional hospital system whose key
 * pair is made fresh for each run (the private key never leaves this test):
 * the Inzira admin registers it, a platform admin approves it, it gets a
 * token and reads Esther's record; it is refused for a patient not
 * registered at Inzira, with a tampered, replayed or expired assertion or
 * token, and after revocation; Esther sees the access.
 */
const FHIR = "/api/v1/fhir";
const ESTHER = "00000000-0000-4000-d000-000000000025";
const ESTHER_RN = "HA-EMK8V4N6";
const DIANE = "00000000-0000-4000-d000-000000000023";
const DIANE_RN = "HA-DGN5T6W2";

test.describe.configure({ mode: "serial" });

let privateKey: CryptoKey;
let jwks: string;
let clientId: string;
let tokenUrl: string;
let accessToken: string;
const systemName = `Inzira EHR e2e ${Date.now()} (fictional)`;

async function assertion(
  overrides: { exp?: number; aud?: string; jti?: string; key?: CryptoKey } = {},
) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: "ES384", kid: "e2e-1", typ: "JWT" })
    .setIssuer(clientId)
    .setSubject(clientId)
    .setAudience(overrides.aud ?? tokenUrl)
    .setExpirationTime(overrides.exp ?? now + 240)
    .setJti(overrides.jti ?? crypto.randomUUID())
    .sign(overrides.key ?? privateKey);
}

async function token(request: APIRequestContext, clientAssertion: string, scope = "system/*.read") {
  return request.post(`${FHIR}/auth/token`, {
    form: {
      grant_type: "client_credentials",
      scope,
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: clientAssertion,
    },
  });
}

const get = (request: APIRequestContext, path: string, bearer = accessToken) =>
  request.get(`${FHIR}/${path}`, { headers: { Authorization: `Bearer ${bearer}` } });

async function signOut(page: Page) {
  await page.context().clearCookies();
}

test.beforeAll(async () => {
  const pair = await generateKeyPair("ES384", { extractable: true });
  privateKey = pair.privateKey;
  const pub = await exportJWK(pair.publicKey);
  jwks = JSON.stringify({ keys: [{ ...pub, kid: "e2e-1", alg: "ES384", use: "sig" }] });
});

test("discovery documents are public", async ({ request }) => {
  const meta = await request.get(`${FHIR}/metadata`);
  expect(meta.status()).toBe(200);
  expect(meta.headers()["content-type"]).toContain("application/fhir+json");
  const cs = await meta.json();
  expect(cs.resourceType).toBe("CapabilityStatement");
  expect(cs.fhirVersion).toBe("4.0.1");
  const smart = await (await request.get(`${FHIR}/.well-known/smart-configuration`)).json();
  expect(smart.token_endpoint_auth_methods_supported).toEqual(["private_key_jwt"]);
  tokenUrl = smart.token_endpoint;
  expect(tokenUrl).toMatch(/\/api\/v1\/fhir\/auth\/token$/);
  // Reads need a token.
  const anon = await request.get(`${FHIR}/Patient?identifier=${ESTHER_RN}`);
  expect(anon.status()).toBe(401);
  expect((await anon.json()).resourceType).toBe("OperationOutcome");
});

test("a hospital admin registers a system and a platform admin approves it", async ({ page }) => {
  await signIn(page, users.hospitalAdmin);
  await page.goto("/admin/integrations");
  await expect(page.getByRole("heading", { name: "Integrations", level: 1 })).toBeVisible();
  // A private key is refused.
  await page.getByLabel("System name").fill(systemName);
  await page
    .getByLabel("Public key set (JWKS, JSON)")
    .fill(
      JSON.stringify({ keys: [{ ...JSON.parse(jwks).keys[0], d: "not-a-real-private-part" }] }),
    );
  await page.getByRole("button", { name: "Register system" }).click();
  await expect(page.getByText(/no private key parts/)).toBeVisible();

  await page.getByLabel("Public key set (JWKS, JSON)").fill(jwks);
  await page.getByRole("button", { name: "Register system" }).click();
  await expect(page.getByText("System registered.", { exact: false })).toBeVisible();
  const card = page.getByRole("article", { name: systemName });
  await expect(card).toContainText("Waiting for approval");
  await expect(card).toContainText("Only a platform administrator can approve");
  clientId = (await card.locator("dd.font-mono").first().textContent())!.trim();
  expect(clientId).toMatch(/^[0-9a-f-]{36}$/);
  await signOut(page);

  await signIn(page, users.platformAdmin);
  await page.goto("/admin/integrations");
  const pending = page.getByRole("article", { name: systemName });
  await pending.getByRole("button", { name: "Approve" }).click();
  await expect(pending).toContainText("Active");
});

test("the system gets a token and reads a registered patient's record", async ({ request }) => {
  const res = await token(request, await assertion());
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toContain("no-store");
  const body = await res.json();
  expect(body).toMatchObject({ token_type: "bearer", expires_in: 300, scope: "system/*.read" });
  accessToken = body.access_token;

  const search = await get(request, `Patient?identifier=${ESTHER_RN}`);
  expect(search.status()).toBe(200);
  const bundle = await search.json();
  expect(bundle.resourceType).toBe("Bundle");
  expect(bundle.entry).toHaveLength(1);
  const patient = bundle.entry[0].resource;
  expect(patient.id).toBe(ESTHER);
  expect(patient.identifier.map((i: { value: string }) => i.value)).toContain("INZ-000104");

  const read = await get(request, `Patient/${ESTHER}`);
  expect((await read.json()).birthDate).toBe("1993-07-18");

  const everything = await (await get(request, `Patient/${ESTHER}/$everything`)).json();
  const types = new Set(
    everything.entry.map((e: { resource: { resourceType: string } }) => e.resource.resourceType),
  );
  expect(types).toContain("Patient");
  expect(types).toContain("Encounter");
  expect(types).toContain("Condition");
  // Inzira's own result for Esther is not released yet: never sent.
  const results = everything.entry.filter(
    (e: { resource: { resourceType: string; id: string } }) =>
      e.resource.id === "00000000-0000-4000-1000-0000000000e3",
  );
  expect(results).toEqual([]);

  // Paging.
  const page1 = await (await get(request, `Patient/${ESTHER}/$everything?_count=2`)).json();
  expect(page1.entry).toHaveLength(2);
  expect(page1.link.find((l: { relation: string }) => l.relation === "next")?.url).toContain(
    "_offset=2",
  );
});

test("it is refused for a patient not registered at its hospital", async ({ request }) => {
  const search = await (await get(request, `Patient?identifier=${DIANE_RN}`)).json();
  expect(search.entry ?? []).toEqual([]);
  expect((await get(request, `Patient/${DIANE}`)).status()).toBe(404);
  expect((await get(request, `Patient/${DIANE}/$everything`)).status()).toBe(404);
  // No bulk listing, and read-only.
  expect((await get(request, "Encounter")).status()).toBe(400);
  const write = await request.post(`${FHIR}/Patient`, {
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/fhir+json" },
    data: { resourceType: "Patient" },
  });
  expect(write.status()).toBe(405);
});

test("tampered, replayed, expired and wrong-key assertions and tokens are refused", async ({
  request,
}) => {
  const tampered = accessToken.slice(0, -2) + (accessToken.endsWith("AA") ? "BB" : "AA");
  expect((await get(request, `Patient/${ESTHER}`, tampered)).status()).toBe(401);

  const once = await assertion();
  expect((await token(request, once)).status()).toBe(200);
  expect((await token(request, once)).status()).toBe(401);

  const expired = await assertion({ exp: Math.floor(Date.now() / 1000) - 120 });
  expect((await token(request, expired)).status()).toBe(401);

  const longLived = await assertion({ exp: Math.floor(Date.now() / 1000) + 3600 });
  expect((await token(request, longLived)).status()).toBe(401);

  const otherAudience = await assertion({ aud: "https://elsewhere.example/token" });
  expect((await token(request, otherAudience)).status()).toBe(401);

  const stranger = (await generateKeyPair("ES384")).privateKey;
  expect((await token(request, await assertion({ key: stranger }))).status()).toBe(401);

  const res = await token(request, await assertion(), "system/*.write");
  expect(res.status()).toBe(400);
  expect((await res.json()).error).toBe("invalid_scope");
});

test("the patient sees which hospital system read her record", async ({ page }) => {
  await signIn(page, "patient.esther@example.test");
  await page.goto("/patient/sharing");
  const list = page.getByRole("list", { name: "Hospital systems that read your record" });
  await expect(list).toContainText(
    `Inzira Demo Hospital (fictional) system “${systemName}” read your record`,
  );
});

test("revoking stops the system at once, even with a live token", async ({ page, request }) => {
  await signIn(page, users.hospitalAdmin);
  await page.goto("/admin/integrations");
  const card = page.getByRole("article", { name: systemName });
  await expect(card).toContainText(/Last 7 days: \d+ requests? about 1 patient/);
  await card.getByLabel("Reason for revoking").fill("End of the fictional e2e test run");
  await card.getByRole("button", { name: "Revoke access" }).click();
  await expect(card).toContainText("Revoked");

  expect((await get(request, `Patient/${ESTHER}`)).status()).toBe(401);
  expect((await token(request, await assertion())).status()).toBe(401);
});
