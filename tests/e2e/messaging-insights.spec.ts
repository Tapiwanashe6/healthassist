import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { registerPatientAccount, signIn, users } from "./helpers";

/**
 * Phase 7b: secure messaging (D46/D47), the body diagram (D48) and
 * operational insights (D49/D50). Subjects carry a timestamp, so the suite
 * repeats without a database reset (well inside the 20-a-day message limit).
 */

const HOSPITAL = "Inzira Demo Hospital (fictional)";

async function signOut(page: Page) {
  await page.context().clearCookies();
}

/** D45: the body diagram form passes WCAG 2.1 A/AA checks where it is used. */
async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

async function startConversation(page: Page, subject: string, body: string) {
  await page.goto("/patient/messages");
  await expect(page.getByText("Messages are not for emergencies")).toBeVisible();
  await page.getByLabel("To").selectOption({ label: HOSPITAL });
  await page.getByLabel("Subject").fill(subject);
  await page.getByLabel("Your message").fill(body);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page).toHaveURL(/\/patient\/messages\/[0-9a-f-]{36}$/);
  await expect(page.getByText(body)).toBeVisible();
}

test("a patient writes to the care team, the doctor replies and the patient is notified", async ({
  page,
}) => {
  const stamp = Date.now();
  const subject = `Repeat prescription ${stamp}`;
  const question = `Can I get my inhaler renewed? (fictional ${stamp})`;
  const answer = `Yes, I have renewed it for three months (fictional ${stamp}).`;

  await signIn(page, users.patient);
  await startConversation(page, subject, question);
  await expect(page.getByText("This may need urgent care")).toHaveCount(0);
  await signOut(page);

  await signIn(page, users.doctor);
  await page.goto("/doctor/messages");
  const row = page.getByRole("listitem").filter({ hasText: subject });
  await expect(row.getByText("Awaiting reply")).toBeVisible();
  await row.getByRole("link", { name: subject }).click();
  await expect(page.getByText(question)).toBeVisible();
  await expect(page.getByRole("link", { name: "Open chart" })).toBeVisible();
  await page.getByLabel("Reply", { exact: true }).fill(answer);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText(answer)).toBeVisible();
  await signOut(page);

  await signIn(page, users.patient);
  await page.goto("/patient/notifications");
  await page
    .getByRole("button", { name: `Open: New message from ${HOSPITAL}` })
    .first()
    .click();
  await expect(page).toHaveURL(/\/patient\/messages\/[0-9a-f-]{36}$/);
  await expect(page.getByText(answer)).toBeVisible();
  await expect(page.getByText("(care team)")).toBeVisible();
});

test("a red-flag message shows urgent advice; the team sees it as urgent and can close it", async ({
  page,
}) => {
  const stamp = Date.now();
  const subject = `Feeling unwell ${stamp}`;

  await signIn(page, users.patient);
  await startConversation(
    page,
    subject,
    `I have chest pain and I cannot breathe properly (fictional ${stamp}).`,
  );
  const alert = page.getByRole("alert").filter({ hasText: "This may need urgent care" });
  await expect(alert.getByText("This may need urgent care")).toBeVisible();
  await expect(alert.getByText("nearest health facility")).toBeVisible();
  const url = page.url();
  await signOut(page);

  await signIn(page, users.doctor);
  await page.goto("/doctor/messages");
  const row = page.getByRole("listitem").filter({ hasText: subject });
  await expect(row.getByText("Urgent")).toBeVisible();
  await row.getByRole("link", { name: subject }).click();
  await expect(page.getByText("The red-flag screen matched a patient message")).toBeVisible();
  await expect(page.getByText("Matched the red-flag screen")).toBeVisible();
  await page.getByLabel("Note for the patient (optional)").fill("We called you (fictional).");
  await page.getByRole("button", { name: "Close conversation" }).click();
  await expect(page.getByText(/^Closed .*We called you/)).toBeVisible();
  await signOut(page);

  await signIn(page, users.patient);
  await page.goto(url);
  await expect(page.getByText(/^Closed .*We called you/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toHaveCount(0);
});

test("the patient marks the body diagram, the doctor sees it on the summary and marks the examination", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const fullName = `Body Map Test ${stamp} (fictional)`;
  const email = `e2e.body.${stamp}@example.test`;
  await registerPatientAccount(page, fullName, email);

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

  // 1. Mark the left knee: the list is the control, the figure follows.
  await page.getByRole("checkbox", { name: "Left knee" }).check();
  await page.getByLabel("What is it: Left knee").selectOption("swelling");
  await page.getByLabel("Note: Left knee").fill("Since the football match");
  await page.getByRole("button", { name: "Save marks" }).click();
  await expect(page.getByText("Marks saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Left knee" })).toBeChecked();
  await expectAccessible(page);

  // 2. Chat with the test model, prepare and share the summary.
  for (const m of [
    "My left knee is swollen (fictional).",
    "Since Saturday.",
    "Mild.",
    "No medicines.",
    "No allergies.",
    "No questions.",
  ]) {
    await page.getByLabel("Your message").fill(m);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText(m).first()).toBeVisible();
    await expect(page.getByLabel("Your message")).toBeEnabled();
  }
  await page.getByRole("button", { name: "Prepare my summary" }).click();
  const share = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Share summary" }) });
  await share.getByRole("checkbox").check();
  await share.getByRole("button", { name: "Share summary" }).click();
  await expect(page.getByText(`Your summary is shared with ${HOSPITAL}`)).toBeVisible();
  await signOut(page);

  // 3. The doctor sees the marks with the summary, labelled patient-reported.
  await signIn(page, users.doctor);
  await page.goto("/doctor/appointments");
  await page
    .getByRole("listitem")
    .filter({ hasText: fullName })
    .getByRole("button", { name: "Open pre-consultation summary" })
    .click();
  await expect(page.getByText("Where the patient marked symptoms")).toBeVisible();
  await expect(page.getByText("Left knee").first()).toBeVisible();
  await expect(page.getByText("Since the football match")).toBeVisible();
  await expectAccessible(page);

  // 4. The doctor marks the examination on the visit record.
  await page.goto("/doctor/appointments");
  await page
    .getByRole("listitem")
    .filter({ hasText: fullName })
    .getByRole("link", { name: "Patient chart" })
    .click();
  // Opening the shared summary already opened the chart (a recorded session).
  await expect(page.getByRole("button", { name: "Close chart" })).toBeVisible();
  await page.getByRole("button", { name: "Start visit record" }).click();
  await expect(page).toHaveURL(/\/doctor\/encounters\/[0-9a-f-]{36}$/);
  await page.goto(page.url());
  await page.getByRole("checkbox", { name: "Left knee" }).check();
  await page.getByLabel("What is it: Left knee").selectOption("swelling");
  await page.getByLabel("Note: Left knee").fill("Effusion, no redness");
  await page.getByRole("button", { name: "Save marks" }).click();
  await expect(page.getByText("Marks saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Left knee" })).toBeChecked();
  await expect(page.getByLabel("Note: Left knee")).toHaveValue("Effusion, no redness");
  await expectAccessible(page);
});

test("insights show operational totals, suppress small counts and are not for doctors", async ({
  page,
}) => {
  await signIn(page, users.hospitalAdmin);
  await page.goto("/admin/insights");
  await expect(page.getByRole("heading", { name: "Insights" })).toBeVisible();
  await expect(page.getByText(`Operational figures for ${HOSPITAL}`)).toBeVisible();
  await expect(page.getByRole("img", { name: "Appointments per week", exact: true })).toBeVisible();
  await expect(page.getByText("Missed appointments", { exact: true })).toBeVisible();
  await expect(page.getByText("fewer than 5").first()).toBeVisible();
  await page.getByText("Figures for: Appointments per week").click();
  await expect(page.getByRole("cell", { name: "fewer than 5" }).first()).toBeVisible();
  await signOut(page);

  await signIn(page, users.platformAdmin);
  await page.goto("/admin/insights");
  await expect(page.getByText("Operational figures for all hospitals")).toBeVisible();
  await signOut(page);

  await signIn(page, users.doctor);
  await page.goto("/doctor");
  await expect(page.getByRole("heading", { name: "Your workload" })).toBeVisible();
  await page.goto("/admin/insights");
  await expect(page).not.toHaveURL(/\/admin\/insights/);
});
