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
} as const;

export async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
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
