import { expect, test, type Page } from "@playwright/test";
import { signIn, users } from "./helpers";

/**
 * Phase 6: the longitudinal record. Esther (seed, fictional) has signed
 * visits at three hospitals and shares nothing. Dr. Keza (Inzira) sees her
 * timeline under each way of sharing: none (own records only), selected
 * types (tests), full history, and after revocation (D31, D40). Then results
 * reach the patient only after review (D37), documents are shared by consent
 * and opened through short-lived links (D38), and medicines and outcomes are
 * recorded (D36, D39). Repeatable without a database reset.
 */

const ESTHER = "patient.esther@example.test";
const ESTHER_NAME = "Esther Mukamana";
const INZIRA = "Inzira Demo Hospital (fictional)";
const BWIZA = "Bwiza Demo Hospital (fictional)";

async function signOut(page: Page) {
  await page.context().clearCookies();
}

/** Opens Esther's chart at Inzira as Dr. Keza (a still-open chart is reused). */
async function openEstherChart(page: Page) {
  await signIn(page, users.doctor);
  await page.goto("/doctor/patients");
  await page
    .getByRole("listitem")
    .filter({ hasText: ESTHER_NAME })
    .getByRole("link", { name: "View chart" })
    .click();
  await expect(page.getByRole("heading", { name: ESTHER_NAME })).toBeVisible();
  const open = page.getByRole("button", { name: "Open chart" });
  if (await open.isVisible()) await open.click();
  await expect(page.getByRole("button", { name: "Close chart" })).toBeVisible();
}

/**
 * The timeline list. Role-based locators skip the hidden copy of the previous
 * page that client navigation keeps mounted.
 */
const timelineList = (page: Page) => page.getByRole("list").filter({ has: page.locator("time") });
const banner = (page: Page, text: RegExp) => page.getByRole("status").filter({ hasText: text });

async function kezaTimeline(page: Page) {
  await openEstherChart(page);
  const href = await page.getByRole("link", { name: "Timeline" }).getAttribute("href");
  await page.goto(href!);
  await expect(page).toHaveURL(/\/doctor\/patients\/[0-9a-f-]{36}\/timeline/);
  return timelineList(page);
}

async function share(page: Page, what: "full" | string) {
  await signIn(page, ESTHER);
  await page.goto("/patient/sharing/new");
  await page.getByLabel("Who do you want to share with?").selectOption({ label: INZIRA });
  if (what === "full") await page.getByLabel("My full health history").check();
  else await page.getByLabel(what).check();
  await page.getByLabel(/I understand what I am sharing/).check();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page).toHaveURL(/\/patient\/sharing\/[0-9a-f-]{36}\?granted=1$/);
  const url = page.url().replace(/\?.*$/, "");
  await signOut(page);
  return url;
}

async function stopSharing(page: Page, consentUrl: string) {
  await signIn(page, ESTHER);
  await page.goto(consentUrl);
  await page.getByLabel(/I want to stop sharing my record/).check();
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByText("You have stopped sharing. Access has ended.")).toBeVisible();
  await signOut(page);
}

/** Ends any sharing with Inzira left by an interrupted earlier run. */
async function stopAllSharingWithInzira(page: Page) {
  await signIn(page, ESTHER);
  await page.goto("/patient/sharing");
  // Wait for the streamed lists (Inzira always holds a record for her).
  await expect(page.getByRole("listitem").filter({ hasText: INZIRA }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Access history" })).toBeVisible();
  const active = page
    .getByRole("listitem")
    .filter({ hasText: INZIRA })
    .filter({ has: page.getByText("Active", { exact: true }) });
  const hrefs = await active
    .getByRole("link", { name: `View details: ${INZIRA}` })
    .evaluateAll((links) => links.map((a) => a.getAttribute("href")!));
  await signOut(page);
  for (const href of hrefs) await stopSharing(page, href);
}

test("a three-hospital record is shown correctly under each way of sharing", async ({ page }) => {
  test.setTimeout(150_000);
  await stopAllSharingWithInzira(page);

  // 1. No consent: Inzira sees only its own records.
  let timeline = await kezaTimeline(page);
  await expect(banner(page, /You see this hospital's records only/)).toBeVisible();
  await expect(timeline.getByText("Tiredness (fictional)")).toBeVisible();
  await expect(timeline.getByText("Full blood count").first()).toBeVisible();
  await expect(timeline.getByText("Fever and headache (fictional)")).toHaveCount(0);
  await expect(timeline.getByText("Chest X-ray")).toHaveCount(0);
  await expect(timeline.getByText("Vitamin D (fictional)")).toHaveCount(0);
  // Nothing hints at hidden records (D40): no other hospitals to filter by.
  await expect(page.getByRole("link", { name: BWIZA })).toHaveCount(0);
  await signOut(page);

  // 2. Selected types: tests and investigations only.
  const testsConsent = await share(page, "Tests and investigations");
  timeline = await kezaTimeline(page);
  await expect(timeline.getByText("Chest X-ray").first()).toBeVisible();
  await expect(timeline.getByText("Malaria rapid diagnostic test").first()).toBeVisible();
  await expect(timeline.getByText("Wheeze and cough at night (fictional)")).toHaveCount(0);
  await signOut(page);
  await stopSharing(page, testsConsent);

  // 3. Full history: all three hospitals, filterable by hospital and type.
  const fullConsent = await share(page, "full");
  timeline = await kezaTimeline(page);
  await expect(banner(page, /The patient has shared records with you/)).toBeVisible();
  await expect(timeline.getByText("Fever and headache (fictional)")).toBeVisible();
  await expect(timeline.getByText("Wheeze and cough at night (fictional)")).toBeVisible();
  await expect(timeline.getByText("Vitamin D (fictional)").first()).toBeVisible();
  await page.getByRole("link", { name: BWIZA }).click();
  await expect(timeline.getByText("Wheeze and cough at night (fictional)")).toBeVisible();
  await expect(timeline.getByText("Tiredness (fictional)")).toHaveCount(0);
  await page.getByRole("link", { name: "Visits", exact: true }).click();
  await expect(page).toHaveURL(/kind=visit/);
  await expect(page).toHaveURL(/from=/);
  await expect(timeline.getByText("Chest X-ray")).toHaveCount(0);
  await signOut(page);

  // 4. After revocation Inzira keeps its own records only (D31).
  await stopSharing(page, fullConsent);
  timeline = await kezaTimeline(page);
  await expect(timeline.getByText("Tiredness (fictional)")).toBeVisible();
  await expect(timeline.getByText("Fever and headache (fictional)")).toHaveCount(0);
  await signOut(page);

  // The patient always sees everything, filtered by hospital.
  await signIn(page, ESTHER);
  await page.goto("/patient/record/timeline");
  const mine = timelineList(page);
  await expect(mine.getByText("Fever and headache (fictional)")).toBeVisible();
  await expect(mine.getByText("Tiredness (fictional)")).toBeVisible();
  await page.getByRole("link", { name: "Added by you" }).click();
  await expect(page).toHaveURL(/hospital=self/);
  await expect(mine.getByText("Vitamin D (fictional)").first()).toBeVisible();
  await expect(mine.getByText("Tiredness (fictional)")).toHaveCount(0);
});

test("results reach the patient after review; documents, medicines and outcomes", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const stamp = Date.now();
  const testName = `Ferritin ${stamp} (fictional)`;
  const docTitle = `Clinic letter ${stamp} (fictional)`;
  const myMedicine = `Paracetamol ${stamp}`;

  // 1. Dr. Keza records a walk-in visit with a test and a prescription, and signs.
  await openEstherChart(page);
  await page.getByLabel("For appointment").selectOption({ label: "No appointment (walk-in)" });
  await page.getByRole("button", { name: "Start visit record" }).click();
  await expect(page).toHaveURL(/\/doctor\/encounters\/[0-9a-f-]{36}$/);
  const encounterUrl = page.url();
  await page.goto(encounterUrl); // drop the hidden chart page kept by client navigation
  await page.getByLabel("Reason for visit", { exact: true }).fill("Iron review (fictional)");
  await page.getByLabel("Assessment", { exact: true }).fill("Improving anaemia.");
  await page.getByLabel("Plan", { exact: true }).fill("Check iron stores; continue tablets.");
  await page
    .getByLabel("Summary for the patient", { exact: true })
    .fill("You are improving. We are checking your iron stores.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.", { exact: false })).toBeVisible();
  await page.getByLabel("Test", { exact: true }).fill(testName);
  await page.getByRole("button", { name: "Order test" }).click();
  await expect(page.getByText("Test ordered.")).toBeVisible();
  await page.getByLabel("Medicine", { exact: true }).fill("Folic acid");
  await page.getByLabel("How it is taken").fill("By mouth");
  await page.getByLabel("How often").fill("Once daily");
  await page.getByRole("button", { name: "Add prescription" }).click();
  await expect(page.getByText("Prescription added.")).toBeVisible();
  await page.getByLabel("I confirm this record is accurate and complete.").check();
  await page.getByRole("button", { name: "Sign record" }).click();
  await expect(page).toHaveURL(/done=signed$/);

  // 2. The result is recorded but not yet shared (D37).
  const tests = page.getByRole("listitem").filter({ hasText: testName });
  await tests.getByText("Record result").click();
  await tests.getByLabel("Result", { exact: true }).fill("Ferritin 18 ug/L (low) (fictional)");
  await tests.getByLabel("Interpretation").selectOption("abnormal");
  await tests.getByRole("button", { name: "Save result" }).click();
  await expect(page.getByText(/Result saved\. It isn't shared/)).toBeVisible();
  await expect(tests.getByText("Not yet shared with the patient.", { exact: false })).toBeVisible();
  await signOut(page);

  await signIn(page, ESTHER);
  await page.goto("/patient/record/tests");
  const myTest = page.getByRole("listitem").filter({ hasText: testName });
  await expect(myTest.getByText("No result shared with you yet.", { exact: false })).toBeVisible();
  await expect(myTest.getByText("Ferritin 18 ug/L")).toHaveCount(0);
  // The signed prescription joined her medicines (D36).
  await page.goto("/patient/record/medicines");
  await expect(page.getByText("Folic acid").first()).toBeVisible();
  await signOut(page);

  // 3. Dr. Keza reviews it with a comment: now the patient sees it.
  await openEstherChart(page);
  await page.goto(encounterUrl);
  await tests
    .getByLabel("Comment for the patient (optional)")
    .first()
    .fill("Your iron is still a little low; keep taking the tablets.");
  await tests.getByRole("button", { name: "Review and share with the patient" }).click();
  await expect(tests.getByText(/^Reviewed and shared with the patient/)).toBeVisible();
  await signOut(page);

  await signIn(page, ESTHER);
  await page.goto("/patient/record/tests");
  await expect(myTest.getByText("Ferritin 18 ug/L (low) (fictional)")).toBeVisible();
  await expect(myTest.getByText("Your iron is still a little low")).toBeVisible();

  // 4. Outcome after the visit (D39).
  await page.goto("/patient/record");
  await page.getByText("How are you doing?").first().click();
  await page.getByLabel("How are you doing since this visit?").first().selectOption("better");
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page.getByText("Saved. Thank you.")).toBeVisible();

  // 5. A medicine she takes, then struck out.
  await page.goto("/patient/record/medicines");
  await page.getByLabel("Medicine", { exact: true }).fill(myMedicine);
  await page.getByRole("button", { name: "Add medicine" }).click();
  await expect(page.getByText("Medicine added.")).toBeVisible();
  const mine = page.getByRole("listitem").filter({ hasText: myMedicine });
  await mine.getByText("Stop or strike out…").click();
  await mine.getByLabel("Change").selectOption("entered_in_error");
  await mine.getByLabel("Reason").fill("Added by mistake (fictional)");
  await mine.getByRole("button", { name: "Save change" }).click();
  // It moves to the past medicines (the form goes with it).
  await expect(page.getByRole("listitem").filter({ hasText: myMedicine })).toHaveCount(0);
  await page.getByText(/^Past medicines/).click();
  await expect(page.getByRole("listitem").filter({ hasText: myMedicine })).toContainText(
    "Entered in error",
  );

  // 6. Documents (D38): a disguised file is refused; a real PDF is uploaded.
  await page.goto("/patient/record/documents");
  await page.getByLabel("Title").fill(`Fake ${stamp}`);
  await page.getByLabel("File").setInputFiles({
    name: "letter.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("<html><script>alert(1)</script></html>"),
  });
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.getByText("Only PDF, JPEG and PNG files can be uploaded.")).toBeVisible();
  await page.getByLabel("Title").fill(docTitle);
  await page.getByLabel("Type", { exact: true }).selectOption("letter");
  await page.getByLabel("File").setInputFiles({
    name: "letter.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n"),
  });
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.getByText("Document uploaded.")).toBeVisible();
  await expect(page.getByText(docTitle)).toBeVisible();
  await signOut(page);

  // Without sharing, the doctor doesn't see it.
  await openEstherChart(page);
  await expect(page.getByText(docTitle)).toHaveCount(0);
  await signOut(page);

  // Shared as documents, the doctor opens it through a short-lived link.
  const docsConsent = await share(page, "Uploaded documents");
  await openEstherChart(page);
  const doc = page.getByRole("listitem").filter({ hasText: docTitle });
  await expect(doc).toBeVisible();
  const served = page.waitForResponse(/\/storage\/v1\/object\/sign\/patient-documents\//);
  await doc.getByRole("button", { name: "Open" }).click();
  const response = await served;
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");
  await signOut(page);
  await stopSharing(page, docsConsent);

  // The patient withdraws it; it stays in her record, marked withdrawn.
  await signIn(page, ESTHER);
  await page.goto("/patient/record/documents");
  const myDoc = page.getByRole("listitem").filter({ hasText: docTitle });
  await myDoc.getByText("Withdraw…").click();
  await myDoc.getByLabel(/Withdraw this document/).check();
  await myDoc.getByRole("button", { name: "Withdraw" }).click();
  await expect(myDoc.getByText(/Withdrawn .* Doctors no longer see it/)).toBeVisible();
});

test("hospital admins cannot open any part of a patient's record", async ({ page }) => {
  await signIn(page, users.hospitalAdmin);
  for (const path of [
    "/patient/record/timeline",
    "/patient/record/medicines",
    "/patient/record/tests",
    "/patient/record/documents",
  ]) {
    await page.goto(path);
    await expect(page).not.toHaveURL(new RegExp(path));
  }
});
