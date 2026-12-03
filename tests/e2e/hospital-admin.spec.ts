import { expect, test, type Page } from "@playwright/test";
import { latestEmailLink, PASSWORD, signIn, users } from "./helpers";

/**
 * Phase 2 exit-criteria journeys against the seeded fictional hospital
 * "Inzira Demo Hospital". Each test creates its own unique accounts, so the
 * suite can run repeatedly without a database reset.
 */

const alert = (page: Page, text: string) => page.getByRole("alert").filter({ hasText: text });

async function signOut(page: Page) {
  await page.context().clearCookies();
}

/** Accepts the current terms and privacy notice on the onboarding screen. */
async function acceptPolicies(page: Page) {
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole("heading", { name: "Before you continue" })).toBeVisible();
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button", { name: "Accept and continue" }).click();
}

test("doctor: invited → sets password → accepts → submits licence → officer verifies", async ({
  page,
}) => {
  const email = `e2e.doctor.${Date.now()}@example.test`;
  const name = `Dr. Test Invitee ${Date.now()} (fictional)`;

  // 1. The hospital admin invites a doctor.
  await signIn(page, users.hospitalAdmin);
  await page.goto("/admin/doctors");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText("Invitation sent.")).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  await signOut(page);

  // 2. The doctor opens the email, chooses a password and accepts.
  const inviteLink = await latestEmailLink(email);
  await page.goto(inviteLink);
  await expect(page).toHaveURL(/\/reset-password\?welcome=1$/);
  await expect(page.getByText("Welcome to HealthAssist AI")).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: "Update password" }).click();
  await acceptPolicies(page);
  await expect(page.getByText("Inzira Demo Hospital (fictional) has invited you")).toBeVisible();
  await page.getByRole("button", { name: "Accept invitation" }).click();

  // D22: the invitation link works once.
  await signOut(page);
  await page.goto(inviteLink);
  await expect(page).toHaveURL(/\/login\?error=link_invalid$/);
  await expect(page.getByText("This link is invalid or has expired.")).toBeVisible();
  await signIn(page, email);

  // 3. No licence yet: the doctor is told, and sees no patients.
  await expect(page).toHaveURL(/\/doctor$/);
  await expect(page.getByText("Complete your profile and submit your licence")).toBeVisible();
  await page.getByRole("link", { name: "Go to profile & licence" }).click();
  await page.getByLabel("Specialty").fill("General practice");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved.")).toBeVisible();

  const licenceNumber = `RMDC-E2E-${Date.now()}`;
  await page
    .getByLabel("Licensing authority")
    .selectOption({ label: "Rwanda Medical and Dental Council" });
  await page.getByLabel("Licence number").fill(licenceNumber);
  await page.getByLabel("Expires on").fill("2030-12-31");
  await page.getByLabel(/Licence document/).setInputFiles({
    name: "licence.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% fictional test licence\n%%EOF\n"),
  });
  await page.getByRole("button", { name: "Submit for verification" }).click();
  await expect(page.getByText("Licence submitted. It is pending verification.")).toBeVisible();
  // Uploading a document does not verify anything.
  await expect(page.getByText("Pending verification").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "View document" })).toBeVisible();
  await signOut(page);

  // 4. The hospital admin sees the licence but cannot verify it.
  await signIn(page, users.hospitalAdmin);
  await page.goto("/admin/doctors");
  await page.getByRole("link", { name }).click();
  await expect(
    page.getByText("Licences are verified by HealthAssist licence verification officers"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Verify licence" })).toHaveCount(0);
  await signOut(page);

  // 5. The platform officer verifies it with a method, evidence and attestation.
  await signIn(page, users.licenceOfficer);
  await expect(page).toHaveURL(/\/verification$/);
  await page.getByRole("link", { name }).click();
  await expect(page.getByText(`Hospitals: Inzira Demo Hospital (fictional)`)).toBeVisible();
  await page.getByLabel("How did you verify it?").selectOption("registry_lookup");
  await page.getByLabel("Evidence reference").fill(`Register entry ${licenceNumber}`);
  await page.getByRole("button", { name: "Verify licence" }).click();
  await expect(alert(page, "confirm that you checked it")).toBeVisible();
  await page.getByLabel(/I checked this licence with the official source/).check();
  await page.getByRole("button", { name: "Verify licence" }).click();
  await expect(page.getByText("Licence verified.")).toBeVisible();
  await page.reload();
  await expect(page.getByText(`Evidence: Register entry ${licenceNumber}`)).toBeVisible();
  await signOut(page);

  // 6. The doctor's licence notice is gone.
  await signIn(page, email);
  await expect(page).toHaveURL(/\/doctor$/);
  await expect(page.getByText("Licence verification pending")).toHaveCount(0);
  await expect(page.getByText("Complete your profile and submit your licence")).toHaveCount(0);
});

test("officer: a rejection needs a reason, and the queue is the officer's own workspace", async ({
  page,
}) => {
  await signIn(page, users.licenceOfficer);
  await page.getByRole("link", { name: "Dr. Jean-Paul Mugisha" }).click();
  await page.getByLabel(/Reason for rejection/).fill("too short");
  await page.getByRole("button", { name: "Reject licence" }).click();
  // Blocked (minimum length); the licence stays pending.
  await expect(page.getByText("Pending verification").first()).toBeVisible();
  for (const path of ["/admin", "/doctor", "/patient"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/verification$/);
  }
});

test("platform admin sees the licence verification officers", async ({ page }) => {
  await signIn(page, users.platformAdmin);
  await page.goto("/admin/verifiers");
  await expect(page.getByText("Claudine Licence-Officer · RW")).toBeVisible();
  await expect(page.getByRole("button", { name: "Revoke" })).toBeVisible();
});

test("patient without an account: registered by hospital → link code → claims record", async ({
  page,
}) => {
  const stamp = Date.now();
  const fullName = `Claim Test ${stamp} (fictional)`;
  const dob = "1975-03-08";

  // 1. Admin registers a patient who has no account.
  await signIn(page, users.hospitalAdmin);
  await page.goto("/admin/patients/new");
  const form = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Register patient" }) });
  await form.getByLabel("Full name").fill(fullName);
  await form.getByLabel("Date of birth").fill(dob);
  await form.getByLabel("Sex assigned at birth").selectOption("male");
  await form.getByRole("button", { name: "Register patient" }).click();
  await expect(page).toHaveURL(/\/admin\/patients\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fullName);
  const recordNumber = (await page.locator("dd.font-mono").first().textContent())!.trim();
  expect(recordNumber).toMatch(/^HA-[A-Z0-9]{8}$/);

  // 2. A link code requires an in-person identity check.
  await page.getByRole("button", { name: "Issue link code" }).click();
  await expect(alert(page, "checked the patient's identity")).toBeVisible();
  await page.getByLabel("I checked the patient's identity document in person.").check();
  await page.getByRole("button", { name: "Issue link code" }).click();
  const code = (await page.locator("p.font-mono").textContent())!.trim();
  expect(code).toMatch(/^[A-Z0-9]{5}-[A-Z0-9]{5}$/);
  await signOut(page);

  // 3. The patient creates an account and claims the record.
  const email = `e2e.claim.${stamp}@example.test`;
  await page.goto("/register");
  await page.getByLabel("Full name").fill(fullName);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.goto(await latestEmailLink(email));
  await acceptPolicies(page);

  // A wrong date of birth is refused without revealing which part was wrong.
  await page.getByLabel("Link code").fill(code);
  await page.getByLabel("Your date of birth").fill("1975-03-09");
  await page.getByRole("button", { name: "Connect my record" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/onboarding$/);

  await page.getByLabel("Your date of birth").fill(dob);
  await page.getByRole("button", { name: "Connect my record" }).click();
  await expect(page).toHaveURL(/\/patient$/);
  await expect(page.getByText(recordNumber)).toBeVisible();
  await signOut(page);

  // 4. The hospital now sees the record as linked, and can no longer edit it.
  await signIn(page, users.hospitalAdmin);
  await page.goto(`/admin/patients?q=${encodeURIComponent(recordNumber)}`);
  await page.getByRole("link", { name: fullName }).click();
  await expect(page.getByText("This patient has linked their account")).toBeVisible();
});

test("patient grants and revokes consent with a clear summary, and sees it in history", async ({
  page,
}) => {
  // Diane is not registered anywhere and shares with nobody.
  await signIn(page, users.patientNoCare);
  await page.goto("/patient/sharing");
  await page.getByRole("link", { name: "Share my record" }).click();
  await expect(page).toHaveURL(/\/patient\/sharing\/new$/);

  await page
    .getByLabel("Who do you want to share with?")
    .selectOption({ label: "Inzira Demo Hospital (fictional)" });
  await page.getByLabel("Diagnoses").check();
  await page.getByLabel("Allergies").check();

  // The summary names the recipient and exactly what they will see.
  const summary = page.getByRole("complementary");
  await expect(
    summary.getByText("Inzira Demo Hospital (fictional) will be able to see:"),
  ).toBeVisible();
  await expect(summary.getByText("Diagnoses")).toBeVisible();
  await expect(summary.getByText("Prescriptions")).toHaveClass(/line-through/);

  // Consent is never pre-ticked.
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(alert(page, "understand what you are sharing")).toBeVisible();
  await page.getByLabel(/I understand what I am sharing/).check();
  await page.getByRole("button", { name: "Share", exact: true }).click();

  await expect(page).toHaveURL(/\/patient\/sharing\/[0-9a-f-]{36}\?granted=1$/);
  await expect(
    page.getByText("You are now sharing with Inzira Demo Hospital (fictional)."),
  ).toBeVisible();
  await expect(page.getByText("Selected records").filter({ visible: true })).toBeVisible();
  await expect(page.getByText("Agreed to:")).toBeVisible();

  // Revoking needs explicit confirmation.
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(alert(page, "confirm that you want to stop sharing")).toBeVisible();
  await page.getByLabel(/I want to stop sharing my record/).check();
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(page).toHaveURL(/\?revoked=1$/);
  await expect(page.getByText("You have stopped sharing. Access has ended.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop sharing" })).toHaveCount(0);

  await page.goto("/patient/sharing");
  await expect(page.getByText("Revoked", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Access history" })).toBeVisible();
});

test("staff pages are closed to other roles", async ({ page }) => {
  await signIn(page, users.patient);
  for (const path of ["/admin/patients", "/admin/doctors", "/doctor/profile", "/verification"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/patient$/);
  }
  await signOut(page);

  await signIn(page, users.hospitalAdmin);
  for (const path of ["/admin/hospitals", "/admin/verifiers"]) {
    await page.goto(path);
    await expect(page.getByText("Page not found")).toBeVisible();
  }
  await page.goto("/verification");
  await expect(page).toHaveURL(/\/admin$/);
});
