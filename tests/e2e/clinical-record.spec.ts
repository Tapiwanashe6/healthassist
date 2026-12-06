import { expect, test, type Page } from "@playwright/test";
import { registerPatientAccount, signIn, users } from "./helpers";

/**
 * Phase 5: the doctor workspace. A fresh fictional patient prepares and
 * shares a summary (test model), the doctor opens the chart, confirms the
 * reported allergy, writes, diagnoses, prescribes past an allergy warning and
 * signs; the patient sees the signed record and the chart opening; after the
 * patient stops sharing, the hospital's own record stays (D31); a correction
 * keeps the earlier version (D32). Repeatable without a database reset.
 */

const HOSPITAL = "Inzira Demo Hospital (fictional)";

async function signOut(page: Page) {
  await page.context().clearCookies();
}

async function send(page: Page, text: string) {
  await page.getByLabel("Your message").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText(text).first()).toBeVisible();
  await expect(page.getByLabel("Your message")).toBeEnabled();
}

test("doctor records, prescribes past an allergy warning and signs; the patient sees the record; own records survive revocation; corrections keep history", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const fullName = `Record Test ${stamp} (fictional)`;
  const email = `e2e.record.${stamp}@example.test`;
  await registerPatientAccount(page, fullName, email);

  // 1. Book, prepare with the test model, report a penicillin allergy, share.
  await page.goto("/patient/appointments");
  await page.getByRole("link", { name: "Book or request" }).click();
  await page
    .getByRole("listitem")
    .filter({ hasText: HOSPITAL })
    .getByRole("link", { name: "Choose" })
    .click();
  const book = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Book this time" }) });
  await book.locator("label:has(input[name=slot])").first().click();
  await book.getByRole("checkbox").check();
  await book.getByRole("button", { name: "Book this time" }).click();
  await expect(page).toHaveURL(/done=booked$/);

  await page.getByRole("button", { name: "Prepare with the AI assistant" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Accept and start" }).click();
  await expect(page).toHaveURL(/\/patient\/pre-consultations\/[0-9a-f-]{36}$/);
  for (const m of [
    "Cough and fever for five days (fictional).",
    "It started after travelling.",
    "Moderate.",
    "No medicines.",
    "Penicillin gives me hives.",
    "No questions.",
  ])
    await send(page, m);
  await page.getByRole("button", { name: "Prepare my summary" }).click();
  await page.getByLabel("Add allergies (one per line)").fill("Penicillin (fictional)");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Your changes are saved.")).toBeVisible();
  const share = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Share summary" }) });
  await share.getByRole("checkbox").check();
  await share.getByRole("button", { name: "Share summary" }).click();
  await expect(page.getByText(`Your summary is shared with ${HOSPITAL}`)).toBeVisible();
  const consentHref = await page
    .getByRole("link", { name: "Stop sharing in Sharing & access" })
    .getAttribute("href");
  await signOut(page);

  // 2. The doctor opens the chart from the schedule (recorded).
  await signIn(page, users.doctor);
  await page.goto("/doctor/appointments");
  await page
    .getByRole("listitem")
    .filter({ hasText: fullName })
    .getByRole("link", { name: "Patient chart" })
    .click();
  await expect(page.getByRole("heading", { name: fullName })).toBeVisible();
  await page.getByLabel("Reason (optional)").fill("Today's visit (fictional)");
  await page.getByRole("button", { name: "Open chart" }).click();
  await expect(page.getByText("The patient has shared records with you")).toBeVisible();

  // 3. Confirm the patient-reported allergy as verified.
  await expect(page.getByText("Reported by the patient")).toBeVisible();
  await page
    .locator("form")
    .filter({ has: page.locator('input[name=substance][value="Penicillin (fictional)"]') })
    .getByRole("button", { name: "Confirm as verified" })
    .click();
  await expect(page.getByText("Confirmed as verified.")).toBeVisible();

  // 4. Start the visit record for the appointment and write it.
  await page.getByRole("button", { name: "Start visit record" }).click();
  await expect(page).toHaveURL(/\/doctor\/encounters\/[0-9a-f-]{36}$/);
  const encounterUrl = page.url();
  // Drop the hidden chart page that client navigation keeps mounted (its
  // medicine form also has a "Medicine" field).
  await page.goto(encounterUrl);
  await expect(page.getByText("Known allergies")).toBeVisible();
  await page.getByLabel("Reason for visit", { exact: true }).fill("Cough and fever (fictional)");
  await page
    .getByLabel("History", { exact: true })
    .fill("Five days of cough and fever after travel.");
  await page
    .getByLabel("Examination", { exact: true })
    .fill("Temperature 38.2. Crackles at the right base.");
  await page.getByLabel("Assessment", { exact: true }).fill("Chest infection (fictional).");
  await page
    .getByLabel("Plan", { exact: true })
    .fill("Antibiotic for five days; fluids; return if breathless.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved. Only you can see it until you sign.")).toBeVisible();

  await page.getByRole("button", { name: "Mark as reviewed" }).click();
  await expect(page.getByText(/^Reviewed /)).toBeVisible();

  await page.getByLabel("Diagnosis", { exact: true }).fill("Acute bronchitis (fictional)");
  await page.getByLabel("ICD-10 code (optional)").fill("J20.9");
  await page.getByRole("button", { name: "Add diagnosis" }).click();
  await expect(page.getByText("Diagnosis added.")).toBeVisible();

  // 5. Prescribing a penicillin raises the allergy warning (D35).
  await page.getByLabel("Medicine", { exact: true }).fill("Amoxicillin");
  await page.getByLabel("Strength", { exact: true }).fill("500 mg");
  await page.getByLabel("How it is taken").fill("By mouth");
  await page.getByLabel("How often").fill("Three times daily");
  await page.getByLabel("For how long").fill("5 days");
  await page.getByRole("button", { name: "Add prescription" }).click();
  await expect(page.getByText("Possible allergy: Penicillin (fictional)")).toBeVisible();
  await page.getByLabel(/I have checked the allergy/).check();
  await page.getByRole("button", { name: "Add prescription" }).click();
  await expect(page.getByText("Prescription added.")).toBeVisible();
  await expect(page.getByText("Prescribed despite a possible allergy match").first()).toBeVisible();

  // 6. Signing needs the summary for the patient and a confirmation.
  await page.getByLabel("I confirm this record is accurate and complete.").check();
  await page.getByRole("button", { name: "Sign record" }).click();
  await expect(page.getByText("Before signing, fill in")).toBeVisible();
  await page
    .getByLabel("Summary for the patient", { exact: true })
    .fill("You have a chest infection. Take the antibiotic for 5 days and drink plenty of fluids.");
  await page.getByLabel("I confirm this record is accurate and complete.").check();
  await page.getByRole("button", { name: "Sign record" }).click();
  await expect(page).toHaveURL(/done=signed$/);
  await expect(page.getByText("Signed. The patient has been notified.")).toBeVisible();
  await signOut(page);

  // 7. The patient sees the signed record and the chart opening.
  await signIn(page, email);
  await page.goto("/patient/record");
  await expect(page.getByText("You have a chest infection.")).toBeVisible();
  await expect(page.getByText("Acute bronchitis (fictional)")).toBeVisible();
  await expect(page.getByText("Amoxicillin 500 mg").first()).toBeVisible();
  await expect(page.getByText("Penicillin (fictional)")).toBeVisible();
  await expect(page.getByText("Clinician-verified").first()).toBeVisible();
  await page.goto("/patient/sharing");
  await expect(page.getByText("Dr. Amina Keza").first()).toBeVisible();

  // 8. The patient stops sharing the summary.
  await page.goto(consentHref!);
  await page.getByRole("checkbox").last().check();
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByText("You have stopped sharing. Access has ended.")).toBeVisible();
  await signOut(page);

  // 9. The hospital's own record stays with it (D31); the summary is gone.
  await signIn(page, users.doctor);
  await page.goto("/doctor/patients");
  await page
    .getByRole("listitem")
    .filter({ hasText: fullName })
    .getByRole("link", { name: "View chart" })
    .click();
  await page.getByRole("button", { name: "Open chart" }).click();
  await expect(page.getByText("You see this hospital's records only")).toBeVisible();
  await expect(page.getByText("Acute bronchitis (fictional)")).toBeVisible();
  await expect(page.getByText("None shared with you.")).toBeVisible();

  // 10. A correction keeps the earlier version (D32).
  await page.goto(encounterUrl);
  await page.getByLabel("Reason for the correction").fill("Added follow-up advice (fictional)");
  await page.getByRole("button", { name: "Start correction" }).click();
  await expect(page.getByText("You are correcting a signed record.")).toBeVisible();
  await page.getByLabel("Follow-up", { exact: true }).fill("Review in one week if not better.");
  await page.getByLabel("I confirm this record is accurate and complete.").check();
  await page.getByRole("button", { name: "Sign record" }).click();
  await expect(page.getByText("Signed. The patient has been notified.")).toBeVisible();
  await expect(page.getByText("Corrected: Added follow-up advice (fictional)")).toBeVisible();
  await signOut(page);

  await signIn(page, email);
  await page.goto("/patient/record");
  await expect(page.getByText("Corrected: Added follow-up advice (fictional)")).toBeVisible();
  await expect(page.getByText("Earlier version (1)")).toBeVisible();

  // Clean up: cancel the appointment (the signed record stays, as it must).
  await page.goto("/patient/appointments");
  const item = page
    .getByRole("listitem")
    .filter({ has: page.getByText("Cancel appointment…") })
    .first();
  await item.getByText("Cancel appointment…").click();
  await item.getByLabel("Reason for cancelling").fill("Done testing (fictional)");
  await item.getByRole("button", { name: "Cancel appointment", exact: true }).click();
  await expect(page.getByText("You cancelled: Done testing (fictional)")).toBeVisible();
});

test("hospital admins cannot open the doctor workspace or the patient's record", async ({
  page,
}) => {
  await signIn(page, users.hospitalAdmin);
  await page.goto("/doctor/patients");
  await expect(page).not.toHaveURL(/\/doctor\/patients/);
  await page.goto("/patient/record");
  await expect(page).not.toHaveURL(/\/patient\/record/);
});
