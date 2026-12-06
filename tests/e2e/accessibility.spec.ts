import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signIn, users } from "./helpers";

/**
 * D45: automated accessibility checks (axe-core, WCAG 2.1 A and AA) on the
 * main pages of each workspace. The same visits fail on any Content Security
 * Policy violation, so a page the strict policy breaks is caught here too.
 * Automated checks find only part of what matters; keyboard and screen
 * reader review stays a manual step (docs/SECURITY_REVIEW.md).
 */

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function check(page: Page, paths: string[]) {
  const cspErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy/i.test(m.text())) cspErrors.push(m.text());
  });
  for (const path of paths) {
    await page.goto(path);
    await expect(page.locator("main, #main").first()).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    const summary = violations.map(
      (v) => `${path}: ${v.id} (${v.impact}) ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    );
    expect(summary, `accessibility violations on ${path}`).toEqual([]);
  }
  expect(cspErrors, "Content Security Policy violations").toEqual([]);
}

test("public pages", async ({ page }) => {
  await check(page, ["/", "/login", "/register"]);
});

test("patient workspace", async ({ page }) => {
  await signIn(page, users.patient);
  await check(page, [
    "/patient",
    "/patient/appointments",
    "/patient/record",
    "/patient/record/timeline",
    "/patient/sharing",
    "/patient/sharing/new",
    "/patient/privacy",
    "/patient/notifications",
  ]);
});

test("doctor workspace", async ({ page }) => {
  await signIn(page, users.doctor);
  await check(page, [
    "/doctor",
    "/doctor/appointments",
    "/doctor/patients",
    "/doctor/requests",
    "/doctor/emergency",
    "/doctor/profile",
    "/doctor/notifications",
  ]);
});

test("hospital administration", async ({ page }) => {
  await signIn(page, users.hospitalAdmin);
  await check(page, [
    "/admin",
    "/admin/patients",
    "/admin/doctors",
    "/admin/appointments",
    "/admin/emergency",
    "/admin/audit",
  ]);
});

test("platform administration and licence verification", async ({ page }) => {
  await signIn(page, users.platformAdmin);
  await check(page, ["/admin", "/admin/data-requests", "/admin/hospitals", "/admin/emergency"]);
  await page.context().clearCookies();
  await signIn(page, users.licenceOfficer);
  await check(page, ["/verification", "/verification/notifications"]);
});
