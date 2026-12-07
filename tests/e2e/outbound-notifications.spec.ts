import { expect, test, type Page } from "@playwright/test";
import {
  enrolMfa,
  mailTo,
  registerPatientAccount,
  runDeliveries,
  signIn,
  smsAddress,
  users,
  waitForMail,
} from "./helpers";

/**
 * Phase 9 (D56–D60), with fresh fictional patients each run:
 *  - a patient verifies a mobile number, turns on security texts, and a
 *    security event reaches her by email and text, with no health details;
 *  - an answered data request is emailed; its one-category unsubscribe link
 *    works and the next answer is not emailed;
 *  - the platform admin sees delivery totals; the worker route needs its secret.
 * The worker is run directly, as pg_cron does every minute.
 */

async function signOut(page: Page) {
  await page.context().clearCookies();
}

test("a patient gets a security notice by email and verified text, without health details", async ({
  page,
}) => {
  const stamp = Date.now();
  const email = `e2e.notify.${stamp}@example.test`;
  const phone = `+25078${String(stamp).slice(-7)}`;
  await registerPatientAccount(page, "Ruth Notify-Test (fictional)", email);

  await page.goto("/patient/notifications");
  await page.getByRole("link", { name: "Email and text message settings" }).click();
  await expect(page).toHaveURL(/\/patient\/notifications\/settings$/);
  await expect(
    page.getByRole("heading", { name: "Email and text messages", level: 1 }),
  ).toBeVisible();
  // Security email is always on; text messages need a verified number first.
  await expect(page.getByRole("checkbox", { name: /^Email: Security/ })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: /^Text message:/ })).toHaveCount(0);

  await page.getByLabel("Mobile number").fill(phone.replace(/(\d{3})(\d{3})(\d{3})$/, " $1 $2 $3"));
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByText("We sent a 6-digit code to that number.")).toBeVisible();
  const sms = await waitForMail(smsAddress(phone), "SMS");
  const code = sms.Text.match(/HealthAssist code: (\d{6})\./)?.[1];
  expect(code).toBeTruthy();
  await page.getByLabel("Code from the text message").fill(code!);
  await page.getByRole("button", { name: "Verify number" }).click();
  await expect(page.getByText(`Text messages go to +250 … ${phone.slice(-3)}.`)).toBeVisible();

  await page.getByRole("checkbox", { name: /^Text message: Security/ }).check();
  await page.getByRole("button", { name: "Save choices" }).click();
  await expect(page.getByText("Your choices are saved.")).toBeVisible();

  // A security event: she turns two-step sign-in on and off again.
  await page.goto("/patient/privacy");
  await page.getByRole("link", { name: "Turn on" }).click();
  await enrolMfa(page, email);
  await page.goto("/patient/privacy");
  await page.getByRole("button", { name: "Turn off" }).click();
  await expect(page).toHaveURL(/\/patient\/privacy\?mfa=off$/);

  await runDeliveries();
  const notice = await waitForMail(email, "authenticator for your two-step sign-in was removed");
  expect(notice.Text).toContain("can't be turned off");
  expect(notice.Text).not.toContain("unsubscribe?t=");
  expect(notice.Text).not.toContain("Ruth");
  const text = (await mailTo(smsAddress(phone))).find((m) => m.Text.includes("authenticator"));
  expect(text?.Text).toMatch(
    /^HealthAssist: The authenticator for your two-step sign-in was removed/,
  );

  await page.goto("/patient/notifications/settings");
  const history = page.getByRole("list", { name: "Recently sent" });
  await expect(
    history.getByRole("listitem").filter({ hasText: "Security · Email" }).first(),
  ).toContainText("Sent");
  await expect(
    history.getByRole("listitem").filter({ hasText: "Security · Text message" }).first(),
  ).toContainText("Sent");
});

test("an answered request is emailed; unsubscribing stops that category only", async ({ page }) => {
  const stamp = Date.now();
  const email = `e2e.unsub.${stamp}@example.test`;
  await registerPatientAccount(page, "Paul Unsub-Test (fictional)", email);

  const ask = async (details: string) => {
    await page.goto("/patient/privacy");
    await page.getByLabel("Request", { exact: true }).selectOption("objection");
    await page.getByLabel("Tell us what you want and why").fill(details);
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Request sent" })).toBeVisible();
  };
  const answer = async (details: string, reply: string) => {
    await signIn(page, users.platformAdmin);
    await page.goto("/admin/data-requests");
    const request = page.getByRole("article").filter({ hasText: details });
    await request.getByLabel("Decision").selectOption("completed");
    await request.getByLabel("Answer for the patient").fill(reply);
    await request.getByRole("button", { name: "Send answer" }).click();
    await expect(request.getByRole("button", { name: "Send answer" })).toHaveCount(0);
    await signOut(page);
  };

  const first = `Please stop using my data for reminders (${stamp})`;
  await ask(first);
  await signOut(page);
  await answer(first, "Reminders for this account are stopped (fictional answer).");
  await runDeliveries();

  const mail = await waitForMail(email, "Your data-protection request has been answered.");
  expect(mail.Text).not.toContain("Reminders for this account are stopped");
  expect(mail.Text).not.toContain("Paul");
  const link = mail.Text.match(/https?:\/\/\S+\/unsubscribe\?t=\S+/)?.[0];
  expect(link).toBeTruthy();

  // The link opens a page; only the button unsubscribes (no sign-in needed).
  await page.goto(link!);
  await expect(page.getByRole("heading", { name: "Stop these emails?" })).toBeVisible();
  await expect(page.getByText("You will no longer get emails about: Data requests.")).toBeVisible();
  await page.getByRole("button", { name: "Stop these emails" }).click();
  await expect(page.getByRole("heading", { name: "Unsubscribed" })).toBeVisible();
  // A changed link does nothing.
  await page.goto(link!.replace(/.$/, (c) => (c === "0" ? "1" : "0")));
  await expect(page.getByRole("heading", { name: "This link doesn't work" })).toBeVisible();

  await signIn(page, email);
  await page.goto("/patient/notifications/settings");
  await expect(page.getByRole("checkbox", { name: /^Email: Data requests/ })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: /^Email: Messages/ })).toBeChecked();

  // The next answer stays in the app only.
  const second = `Please also stop surveys (${stamp})`;
  await ask(second);
  await signOut(page);
  await answer(second, "Surveys are stopped (fictional answer).");
  await runDeliveries();
  const answered = (await mailTo(email)).filter((m) => m.Subject.includes("has been answered"));
  expect(answered).toHaveLength(1);
});

test("the platform admin sees delivery totals; the worker needs its secret", async ({
  page,
  request,
}) => {
  const refused = await request.post("/api/internal/deliveries/run", {
    headers: { Authorization: "Bearer not-the-secret-not-the-secret-not-the" },
  });
  expect(refused.status()).toBe(403);
  expect((await request.post("/api/internal/deliveries/run")).status()).toBe(403);

  await runDeliveries();
  await signIn(page, users.platformAdmin);
  await page.goto("/admin/security");
  const totals = page.getByRole("table", { name: "Email and text messages (7 days)" });
  await expect(totals.getByRole("row").filter({ hasText: "Sent" }).first()).toBeVisible();
});
