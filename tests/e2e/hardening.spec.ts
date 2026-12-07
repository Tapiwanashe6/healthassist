import { expect, test, type Page } from "@playwright/test";
import { enrolMfa, registerPatientAccount, signIn, users } from "./helpers";

/**
 * Phase 8 (D51–D55), with seeded fictional people and fresh test accounts:
 *  - Two-step sign-in: a patient opts in, signs in with a code, and uses a
 *    recovery code; a doctor sets one up, and a hospital admin resets it.
 *  - Idle sign-out with a warning a minute before.
 *  - An upload carrying the EICAR test signature is blocked and deleted, and
 *    the platform administrator sees the alert and a verified audit chain.
 *  - Refusing an erasure request needs a second platform administrator.
 * Each run uses unique text or accounts, and Dr. Mugisha ends without an
 * authenticator, so the file is repeatable without a database reset.
 */

const ESTHER = "patient.esther@example.test";

async function signOut(page: Page) {
  await page.context().clearCookies();
}

test("a patient turns on two-step sign-in and uses a recovery code", async ({ page }) => {
  const email = `e2e.mfa.${Date.now()}@example.test`;
  await registerPatientAccount(page, "Grace Mfa-Test (fictional)", email);

  await page.goto("/patient/privacy");
  await expect(page.getByText(/^Off\. Turn it on/)).toBeVisible();
  await page.getByRole("link", { name: "Turn on" }).click();
  await expect(page).toHaveURL(/\/mfa\?setup=1$/);
  await enrolMfa(page, email);
  await expect(page.getByRole("heading", { name: "Recovery codes" })).toBeVisible();
  await page.getByRole("button", { name: "Create recovery codes" }).click();
  const codes = page.getByRole("list", { name: "Recovery codes" }).getByRole("listitem");
  await expect(codes).toHaveCount(10);
  const recoveryCode = (await codes.first().textContent())!.trim();
  expect(recoveryCode).toMatch(/^[0-9A-F]{5}-[0-9A-F]{5}$/);

  // The next sign-in asks for a code (signIn passes it with the app's key).
  await signOut(page);
  await signIn(page, email);
  await expect(page).toHaveURL(/\/patient$/);
  await page.goto("/patient/privacy");
  await expect(page.getByText(/^On\. You sign in with your password and a code/)).toBeVisible();

  // Without the phone: the password alone does not open the workspace.
  await signOut(page);
  await signIn(page, email, undefined, { mfa: false });
  await expect(page).toHaveURL(/\/mfa$/);
  await page.goto("/patient");
  await expect(page).toHaveURL(/\/mfa$/);
  await page.getByRole("link", { name: "Lost your phone? Use a recovery code" }).click();
  await page.getByLabel("Recovery code").fill(recoveryCode.toLowerCase());
  await page.getByRole("button", { name: "Use code" }).click();
  // Patients may stay without a second step; the old authenticator is gone.
  await expect(page).toHaveURL(/\/patient$/);
  await page.goto("/patient/privacy");
  await expect(page.getByText(/^Off\. Turn it on/)).toBeVisible();
});

test("a doctor sets up two-step sign-in; a hospital admin resets it", async ({ page }) => {
  // Dr. Mugisha has no authenticator in the seed: he must set one up.
  await signIn(page, users.unverifiedDoctor);
  await expect(page).toHaveURL(/\/doctor$/);
  await expect(page.getByText("Licence verification pending")).toBeVisible();
  await expect(page.getByText("No patients are assigned to you yet.")).toBeVisible();
  await signOut(page);

  // He has lost his phone: the hospital admin resets it, with a reason.
  await signIn(page, users.hospitalAdmin);
  await page.goto("/admin/doctors");
  await page.getByRole("link", { name: "Dr. Jean-Paul Mugisha" }).click();
  await page
    .getByLabel("Reason, and how you checked their identity")
    .fill("Lost phone; identity checked in person with staff ID (fictional)");
  await page.getByRole("button", { name: "Reset two-step sign-in" }).click();
  await expect(
    page.getByText("Reset. They will set up a new authenticator at their next sign-in."),
  ).toBeVisible();
  await page.goto("/admin/audit");
  await expect(page.getByText("mfa.reset_authorized").first()).toBeVisible();
  await signOut(page);

  // At his next sign-in he is asked to set up a new one.
  await signIn(page, users.unverifiedDoctor, undefined, { mfa: false });
  await expect(page.getByRole("heading", { name: "Set up two-step sign-in" })).toBeVisible();
  await page.goto("/doctor");
  await expect(page).toHaveURL(/\/mfa$/);
});

test("an idle session is warned, then signed out", async ({ page }) => {
  await signIn(page, users.patient);
  await page.clock.install();
  await page.goto("/patient");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hello, Alice");
  // The watcher starts counting when the page hydrates; jump the clock only after that.
  await page.waitForLoadState("networkidle");

  // Patients: 30 minutes (Rwanda's setting); the warning comes a minute before.
  await page.clock.fastForward("29:10");
  const warning = page.getByRole("alertdialog", { name: "Are you still there?" });
  await expect(warning).toBeVisible();
  await warning.getByRole("button", { name: "Stay signed in" }).click();
  await expect(warning).toHaveCount(0);

  await page.clock.fastForward("30:10");
  await expect(page).toHaveURL(/\/login\?reason=idle$/);
  await expect(page.getByText("You were signed out because you were inactive")).toBeVisible();
  await page.goto("/patient");
  await expect(page).toHaveURL(/\/login/);
});

test("an infected upload is blocked, and the platform admin is alerted", async ({ page }) => {
  const title = `Scan test ${Date.now()}`;
  // The standard antivirus test string (harmless), assembled here so this
  // source file is not itself flagged by a local virus scanner.
  const eicar = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join(
    "",
  );
  await signIn(page, ESTHER);
  await page.goto("/patient/record/documents");
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Type", { exact: true }).selectOption("letter");
  await page.getByLabel("File").setInputFiles({
    name: "letter.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(`%PDF-1.4\n${eicar}\n%%EOF\n`),
  });
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(
    page.getByText("This file was blocked by the virus scan and has not been added."),
  ).toBeVisible();
  const blocked = page.getByRole("listitem").filter({ hasText: title });
  await expect(blocked).toContainText("Blocked by the virus scan");
  await expect(blocked.getByRole("button", { name: "Open" })).toHaveCount(0);
  await signOut(page);

  await signIn(page, users.platformAdmin);
  await page.goto("/admin/security");
  await expect(page.getByRole("heading", { name: "Security", level: 1 })).toBeVisible();
  const alert = page
    .getByRole("listitem")
    .filter({ hasText: "An uploaded file was blocked by the virus scan" })
    .first();
  await expect(alert).toBeVisible();
  await expect(
    page.getByText(/^Verified: all [\d,]+ entries are intact and in order\.$/),
  ).toBeVisible();

  // Alerts are de-duplicated for a day, so a repeated run may find it acknowledged.
  const acknowledge = alert.getByRole("button", { name: "Acknowledge" });
  if (await acknowledge.isVisible()) {
    await alert.getByLabel("What you found (optional)").fill("EICAR test file from e2e.");
    await acknowledge.click();
  }
  await expect(alert).toContainText("Acknowledged");
});

test("refusing an erasure request needs a second platform administrator", async ({ page }) => {
  const ask = `Please erase my account and records (${Date.now()})`;
  await signIn(page, users.patient);
  await page.goto("/patient/privacy");
  await page.getByLabel("Request", { exact: true }).selectOption("erasure");
  await page.getByLabel("Tell us what you want and why").fill(ask);
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Request sent" })).toBeVisible();
  await signOut(page);

  // The first administrator proposes a refusal: the patient is not told yet.
  await signIn(page, users.platformAdmin);
  await page.goto("/admin/data-requests");
  const request = page.getByRole("article").filter({ hasText: ask });
  await request.getByLabel("Decision").selectOption("declined");
  await request
    .getByLabel("Answer for the patient")
    .fill("Medical records must be kept under the health records rules (fictional reason).");
  await request.getByRole("button", { name: "Send answer" }).click();
  await expect(request).toContainText("Waiting for a second platform administrator to confirm.");
  await expect(request.getByRole("button", { name: "Confirm refusal" })).toHaveCount(0);
  await signOut(page);

  await signIn(page, users.patient);
  await page.goto("/patient/privacy");
  const mine = page
    .getByRole("list", { name: "My requests" })
    .getByRole("listitem")
    .filter({ hasText: ask });
  await expect(mine).toContainText("Open");
  await signOut(page);

  // A second administrator confirms; now the patient is told.
  await signIn(page, users.secondPlatformAdmin);
  await page.goto("/admin/data-requests");
  await page
    .getByRole("article")
    .filter({ hasText: ask })
    .getByRole("button", { name: "Confirm refusal" })
    .click();
  // Answered: it leaves the open list, marked declined.
  const answered = page.getByRole("article").filter({ hasText: ask });
  await expect(answered.getByRole("button", { name: "Confirm refusal" })).toHaveCount(0);
  await expect(answered).toContainText("Declined");
  await signOut(page);

  await signIn(page, users.patient);
  await page.goto("/patient/privacy");
  await expect(mine).toContainText("Declined");
  await expect(mine).toContainText("Medical records must be kept");
});
