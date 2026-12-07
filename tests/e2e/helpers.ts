import { createHmac } from "node:crypto";
import { expect, type Page } from "@playwright/test";

/** Seeded fictional accounts (supabase/seed.sql). Local-only password. */
export const PASSWORD = "HealthAssist-Dev1";
export const users = {
  platformAdmin: "platform.admin@example.test",
  hospitalAdmin: "hospital.admin@inzira.example.test",
  licenceOfficer: "licence.officer@example.test",
  doctor: "dr.keza@inzira.example.test",
  unverifiedDoctor: "dr.mugisha@inzira.example.test",
  patient: "patient.alice@example.test",
  patientNoCare: "patient.diane@example.test",
  secondPlatformAdmin: "platform.admin2@example.test",
} as const;

/**
 * D51: seeded staff have an authenticator with this DEVELOPMENT-ONLY secret
 * (supabase/seed.sql); it works only against the local stack.
 */
export const SEED_TOTP_SECRET = "HEALTHASSISTDEVTOTPSEEDONLY23456";

function base32(secret: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secret.replace(/=+$/, "").toUpperCase()) {
    bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** RFC 6238 TOTP (SHA-1, 30 seconds, 6 digits), as authenticator apps compute it. */
export function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac("sha1", base32(secret)).update(counter).digest();
  const offset = h[h.length - 1] & 0xf;
  const n = (h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return n.toString().padStart(6, "0");
}

/** Secrets of authenticators enrolled during this run, by email. */
const enrolledSecrets = new Map<string, string>();
export const totpSecretFor = (email: string) => enrolledSecrets.get(email) ?? SEED_TOTP_SECRET;

/** Passes the second step with the given authenticator secret. */
export async function passMfa(page: Page, secret = SEED_TOTP_SECRET) {
  await page.getByLabel("Code", { exact: true }).fill(totp(secret));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).not.toHaveURL(/\/mfa(\?|$)/);
}

/** On "Set up two-step sign-in": reads the key as a user types it into their app. */
export async function enrolMfa(page: Page, email: string): Promise<string> {
  await page.getByRole("button", { name: "Show my QR code" }).click();
  const secret = ((await page.getByTestId("totp-secret").textContent()) ?? "").trim();
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
  enrolledSecrets.set(email, secret);
  await page.getByLabel("Code", { exact: true }).fill(totp(secret));
  await page.getByRole("button", { name: "Turn on two-step sign-in" }).click();
  await expect(page).toHaveURL(/\/mfa\?step=codes$/);
  return secret;
}

/**
 * Signs in. D51: staff (and patients who opted in) then confirm with their
 * authenticator, and staff without one set it up. With `mfa: false` it stops
 * on that step instead.
 */
export async function signIn(
  page: Page,
  email: string,
  password = PASSWORD,
  { mfa = true }: { mfa?: boolean } = {},
) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !/^\/(login|dashboard)$/.test(u.pathname));
  // The workspace may still redirect to the second step: wait for the final page.
  const title = page.locator("#main h1, main h1").first();
  await expect(title).not.toHaveText("Sign in to HealthAssist AI");
  const text = (await title.textContent()) ?? "";
  if (!mfa) return;
  if (text.includes("Set up two-step sign-in")) {
    await enrolMfa(page, email);
    await page.goto("/dashboard");
    await page.waitForURL((u) => u.pathname !== "/dashboard");
  } else if (text.includes("Two-step sign-in")) {
    await passMfa(page, totpSecretFor(email));
  }
}

const MAILPIT = "http://127.0.0.1:54324";

/** Reads the newest email sent to `to` from the local Mailpit inbox. */
export async function latestEmailLink(to: string): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
    const { messages } = (await res.json()) as { messages: { ID: string }[] };
    if (messages?.length) {
      const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${messages[0].ID}`)).json()) as {
        HTML: string;
      };
      // Our templates link to /auth/confirm?token_hash=… (supabase/templates).
      const link = msg.HTML.match(/href="(https?:\/\/[^"]*\/auth\/confirm[^"]*)"/)?.[1];
      if (link) return link.replaceAll("&amp;", "&");
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No email for ${to}`);
}

/** Registers a new fictional patient account through the UI (email confirmation via Mailpit). */
export async function registerPatientAccount(page: Page, fullName: string, email: string) {
  await page.goto("/register");
  await page.getByLabel("Full name").fill(fullName);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/check-email$/);
  await page.goto(await latestEmailLink(email));
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole("heading", { name: "Before you continue" })).toBeVisible();
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button", { name: "Accept and continue" }).click();
  await expect(page.getByRole("heading", { name: "Your health profile" })).toBeVisible();
  await page.getByLabel("Date of birth", { exact: true }).fill("1993-02-11");
  await page.getByLabel("Sex assigned at birth").selectOption("female");
  await page.getByRole("button", { name: "Create my profile" }).click();
  await expect(page).toHaveURL(/\/patient$/);
}
