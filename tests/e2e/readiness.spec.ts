import { expect, test } from "@playwright/test";
import {
  mailTo,
  registerPatientAccount,
  runDeliveries,
  signIn,
  users,
  waitForMail,
} from "./helpers";

/**
 * Phase 11 (D66–D70), with fictional data:
 *  - the flows that used to write tables directly now go through database
 *    functions and still work (departments, doctor access, care team,
 *    hospital registration, language);
 *  - the health check;
 *  - a platform admin sends the weekly report and audit anchor, which reach
 *    the data protection officer's mailbox with counts and hashes only.
 */
const DPO = "dpo@healthassist.example";
const JEAN_BOSCO = "00000000-0000-4000-d000-000000000024";

test("the health check reports a ready server without details", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toContain("no-store");
  expect(await res.json()).toEqual({
    status: "ok",
    checks: { database: true, schema: true, noDevAccounts: true },
  });
});

test("hospital administration still works through the database functions", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, users.hospitalAdmin);

  // Departments.
  await page.goto("/admin/departments");
  const name = `Cardiology ${stamp} (fictional)`;
  const add = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Add department" }) });
  await add.getByLabel("Department name").fill(name);
  await add.getByRole("button", { name: "Add department" }).click();
  await expect(page.getByText("Department added.")).toBeVisible();

  // A doctor's department.
  await page.goto("/admin/doctors/00000000-0000-4000-a000-000000000012");
  const move = page.locator("form").filter({
    has: page.getByRole("button", { name: "Change department" }),
  });
  await move.getByLabel("Department").selectOption({ label: name });
  await move.getByRole("button", { name: "Change department" }).click();
  await expect(page.getByText("Access updated.")).toBeVisible();

  // The care team of a patient without an account.
  await page.goto(`/admin/patients/${JEAN_BOSCO}`);
  // "End" appears only in the care team on this page.
  const end = page.getByRole("button", { name: "End", exact: true });
  // Start from an empty team (an interrupted earlier run may have left one).
  await expect(page.getByRole("heading", { name: "Care team" })).toBeVisible();
  while ((await end.count()) > 0) {
    await end.first().click();
    await page.waitForLoadState("networkidle");
    await page.reload();
  }
  const assign = page.locator("form").filter({ has: page.getByRole("button", { name: "Assign" }) });
  await assign.getByLabel("Assign doctor").selectOption({ index: 1 });
  await assign.getByRole("button", { name: "Assign" }).click();
  // The form goes away once every verified doctor is on the team, so check the list.
  await expect(end).toHaveCount(1);
  await end.click();
  await expect(page.getByText("No doctor is assigned.")).toBeVisible();
});

test("a platform admin registers a hospital", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, users.platformAdmin);
  await page.goto("/admin/hospitals");
  await page.getByLabel("Hospital name").fill(`Readiness Clinic ${stamp} (fictional)`);
  await page.getByLabel("Short name (URL)").fill(`readiness-${stamp}`);
  await page.getByRole("button", { name: "Register hospital" }).click();
  await expect(page.getByText("Hospital registered.", { exact: false })).toBeVisible();
});

test("a patient's language choice is saved to their account", async ({ page }) => {
  const stamp = Date.now();
  const email = `e2e.lang.${stamp}@example.test`;
  await registerPatientAccount(page, "Grace Lang-Test (fictional)", email);
  await page.locator("summary").filter({ hasText: "Grace Lang-Test" }).click();
  await page.getByRole("combobox", { name: "Language" }).selectOption("rw");
  await expect(page.locator("html")).toHaveAttribute("lang", "rw");
  // A new session (no language cookie) still uses the saved choice.
  await page.context().clearCookies();
  await signIn(page, email);
  await expect(page.locator("html")).toHaveAttribute("lang", "rw");
});

test("the weekly report and audit anchor reach the data protection officer, counts only", async ({
  page,
}) => {
  const before = (await mailTo(DPO)).length;
  await signIn(page, users.platformAdmin);
  await page.goto("/admin/security");
  await page.getByRole("button", { name: "Send the weekly report now" }).click();
  await expect(page.getByText("Queued.", { exact: false })).toBeVisible();
  await runDeliveries();

  const weekly = await waitForMail(DPO, "HealthAssist weekly report");
  expect(weekly.Text).toContain("Emergency accesses opened:");
  expect(weekly.Text).toContain("Patients whose records hospital systems read:");
  const anchor = await waitForMail(DPO, "HealthAssist audit anchor");
  expect(anchor.Text).toMatch(/Entry hash \(SHA-256\): [0-9a-f]{64}/);
  for (const m of [weekly, anchor]) {
    for (const s of ["Alice", "Esther", "Uwimana", "Inzira", "@example.test"]) {
      expect(m.Text).not.toContain(s);
    }
    expect(m.Text).not.toMatch(/HA-[A-Z0-9]{8}/); // no record numbers
  }
  expect((await mailTo(DPO)).length).toBeGreaterThan(before);

  await page.reload();
  await expect(page.getByText(/anchors? sent outside HealthAssist still match/)).toBeVisible();
});
