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
  await check(page, ["/", "/login", "/register", "/unsubscribe?t=invalid"]);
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
    "/patient/messages",
    "/patient/notifications/settings",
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
    "/doctor/messages",
    "/doctor/notifications/settings",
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
    "/admin/insights",
    "/admin/security",
    "/admin/integrations",
  ]);
});

test("platform administration and licence verification", async ({ page }) => {
  await signIn(page, users.platformAdmin);
  await check(page, [
    "/admin",
    "/admin/data-requests",
    "/admin/hospitals",
    "/admin/emergency",
    "/admin/insights",
    "/admin/security",
    "/admin/integrations",
    "/admin/notifications/settings",
  ]);
  await page.context().clearCookies();
  await signIn(page, users.licenceOfficer);
  await check(page, ["/verification", "/verification/notifications"]);
});

test("a conversation, from both sides (Phase 7b)", async ({ page }) => {
  await signIn(page, users.patient);
  await page.goto("/patient/messages");
  await page.getByLabel("Subject").fill(`Accessibility check ${Date.now()}`);
  await page.getByLabel("Your message").fill("A question for the team (fictional).");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page).toHaveURL(/\/patient\/messages\/[0-9a-f-]{36}$/);
  const id = page.url().split("/").at(-1)!;
  await check(page, [`/patient/messages/${id}`]);
  await page.context().clearCookies();
  await signIn(page, users.doctor);
  await check(page, [`/doctor/messages/${id}`]);
});

test("two-step sign-in pages (Phase 8)", async ({ page }) => {
  // The code step, before it is passed.
  await signIn(page, users.doctor, undefined, { mfa: false });
  await check(page, ["/mfa", "/mfa/recover"]);
  await page.context().clearCookies();
  // Setting up an authenticator (Dr. Mugisha has none).
  await signIn(page, users.unverifiedDoctor, undefined, { mfa: false });
  await check(page, ["/mfa"]);
  await page.getByRole("button", { name: "Show my QR code" }).click();
  await expect(page.getByTestId("totp-secret")).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.context().clearCookies();
  // Recovery codes, once signed in.
  await signIn(page, users.doctor);
  await check(page, ["/mfa"]);
});
