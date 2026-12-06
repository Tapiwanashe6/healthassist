import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { signIn, users } from "./helpers";

/**
 * Phase 7a (D41–D43), with seeded fictional people:
 *  - Emergency access: Dr. Nshuti (Bwiza) has no care relationship with
 *    Samuel, who is registered at Bwiza. The chart opens read-only, Samuel
 *    is notified and sees the justification, the platform administrator
 *    reviews it and Samuel sees the outcome.
 *  - The notifications inbox: open one, mark all read.
 *  - Esther downloads a copy of her record, and asks Bwiza for a correction
 *    that Dr. Nshuti answers.
 * Each run uses unique text, so it is repeatable without a database reset
 * (up to the doctor's 3 emergency openings per 24 hours).
 */

const NSHUTI = "dr.nshuti@bwiza.example.test";
const SAMUEL = "patient.samuel@example.test";
const ESTHER = "patient.esther@example.test";
const SAMUEL_RECORD = "HA-SMH4P8Q3";
const BWIZA = "Bwiza Demo Hospital (fictional)";

async function signOut(page: Page) {
  await page.context().clearCookies();
}

test("emergency access is read-only, notified, and reviewed by an administrator", async ({
  page,
}) => {
  const why = `Unconscious after a road accident; need allergies and medicines (${Date.now()})`;

  // The doctor opens the chart from the patient's record number.
  await signIn(page, NSHUTI);
  await page.goto("/doctor/emergency");
  await page.getByLabel("Hospital").selectOption({ label: BWIZA });
  await page.getByLabel("Patient record number").fill(SAMUEL_RECORD.toLowerCase());
  await page.getByLabel("Why is this an emergency?").fill(why);
  await page.getByRole("button", { name: "Open emergency access" }).click();

  await expect(page.getByRole("heading", { name: "Samuel Habimana" })).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "Emergency access, read-only" }),
  ).toBeVisible();
  // Read-only: no way to start a visit or add anything.
  await expect(page.getByRole("button", { name: "Start visit record" })).toHaveCount(0);
  await expect(page.getByText("Record a medicine the patient takes")).toHaveCount(0);
  await expect(page.getByText("Record an allergy")).toHaveCount(0);

  // The patient is told at once and sees the justification.
  await signOut(page);
  await signIn(page, SAMUEL);
  await expect(page.getByRole("link", { name: /Notifications, \d+ unread/ })).toBeVisible();
  await page.goto("/patient/sharing");
  const access = page.getByRole("listitem").filter({ hasText: why });
  await expect(access).toContainText("Dr. Patrick Nshuti");
  await expect(access).toContainText("Emergency access");
  await expect(access).toContainText("Awaiting administrator review");

  // The platform administrator sees the flag, then reviews.
  await signOut(page);
  await signIn(page, users.platformAdmin);
  await page.goto("/admin");
  await expect(
    page.getByRole("link", { name: /emergency access(es)? needs? review/ }),
  ).toBeVisible();
  await page.goto("/admin/emergency");
  const caseCard = page.getByRole("article").filter({ hasText: why });
  await expect(caseCard).toContainText(`Record ${SAMUEL_RECORD}`);
  await expect(caseCard).not.toContainText("Samuel");
  await caseCard.getByLabel("Outcome").selectOption("unjustified");
  await caseCard.getByRole("button", { name: "Save review" }).click();
  await expect(caseCard.getByRole("alert")).toContainText("Add notes");
  await caseCard.getByLabel("Notes").fill("The patient was awake and could have been asked.");
  await caseCard.getByRole("button", { name: "Save review" }).click();
  await expect(page.getByRole("article").filter({ hasText: why })).toHaveCount(0);

  // The patient sees the outcome.
  await signOut(page);
  await signIn(page, SAMUEL);
  await page.goto("/patient/sharing");
  await expect(page.getByRole("listitem").filter({ hasText: why })).toContainText(
    "Reviewed: not justified",
  );
});

test("the notifications inbox opens a notification and marks all as read", async ({ page }) => {
  await signIn(page, SAMUEL);
  await page.goto("/patient/notifications");
  const inbox = page.getByRole("list", { name: "Notifications" });
  const item = inbox
    .getByRole("listitem")
    .filter({ hasText: /Emergency access to your record at/ })
    .first();
  await expect(item).toBeVisible();
  // No clinical details, only what happened and where.
  await expect(item).not.toContainText("road accident");
  await item.getByRole("button", { name: /^Open/ }).click();
  await expect(page).toHaveURL(/\/patient\/sharing$/);

  await page.goto("/patient/notifications");
  // The review notification (previous test) is still unread.
  const markAll = page.getByRole("button", { name: "Mark all as read" });
  await expect(markAll).toBeVisible();
  await markAll.click();
  // Nothing is left unread, so the button (and its message) go away.
  await expect(markAll).toHaveCount(0);
  await page.goto("/patient/notifications");
  await expect(page.getByRole("link", { name: "Notifications", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark all as read" })).toHaveCount(0);
});

test("a patient downloads a copy of her record, and it is logged", async ({ page }) => {
  await signIn(page, ESTHER);
  await page.goto("/patient/privacy");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download my data" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^healthassist-record-\d{4}-\d{2}-\d{2}\.json$/);
  const copy = JSON.parse(await readFile((await download.path())!, "utf8"));
  expect(copy.format).toBe("healthassist-export");
  expect(copy.patient_profile.full_name).toBe("Esther Mukamana");
  expect(copy.clinical_record.visits.length).toBeGreaterThanOrEqual(3);
  expect(copy.clinical_record).not.toHaveProperty("timeline");
  expect(copy.data_requests.some((r: { kind: string }) => r.kind === "access")).toBe(true);

  await page.goto("/patient/privacy");
  await expect(
    page.getByRole("list", { name: "My requests" }).getByText("Copy of my data").first(),
  ).toBeVisible();
});

test("a correction request is answered by the patient's doctor", async ({ page }) => {
  const ask = `My asthma visit says 2025 but it was 2024 (${Date.now()})`;
  await signIn(page, ESTHER);
  await page.goto("/patient/privacy");
  await page.getByLabel("Hospital").selectOption({ label: BWIZA });
  await page.getByLabel("What is wrong, and what should it say?").fill(ask);
  await page.getByRole("button", { name: "Send correction request" }).click();
  await expect(page.getByRole("status")).toContainText("Request sent");

  await signOut(page);
  await signIn(page, NSHUTI);
  await page.goto("/doctor/requests");
  const request = page.getByRole("article").filter({ hasText: ask });
  await expect(request).toContainText("Esther Mukamana");
  await expect(request.getByRole("link", { name: "Open chart" })).toBeVisible();
  await request.getByLabel("Decision").selectOption("completed");
  await request.getByLabel("Answer for the patient").fill("Corrected the visit date to 2024.");
  await request.getByRole("button", { name: "Send answer" }).click();
  // Answered: the request moves to the answered list, without a form.
  await expect(request.getByRole("button", { name: "Send answer" })).toHaveCount(0);
  await expect(request).toContainText("Corrected the visit date to 2024.");

  await signOut(page);
  await signIn(page, ESTHER);
  await page.goto("/patient/privacy");
  const mine = page
    .getByRole("list", { name: "My requests" })
    .getByRole("listitem")
    .filter({ hasText: ask });
  await expect(mine).toContainText("Completed");
  await expect(mine).toContainText("Corrected the visit date to 2024.");
});
