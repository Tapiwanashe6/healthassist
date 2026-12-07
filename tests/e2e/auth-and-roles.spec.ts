import { expect, test } from "@playwright/test";
import { latestEmailLink, PASSWORD, signIn, users } from "./helpers";

test.describe("signed-out visitors", () => {
  test("are sent to login, keeping the requested page", async ({ page }) => {
    await page.goto("/patient/sharing");
    await expect(page).toHaveURL(/\/login\?next=%2Fpatient%2Fsharing/);
  });

  test("see a generic error for wrong credentials", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email address").fill(users.patient);
    await page.getByLabel("Password", { exact: true }).fill("Wrong-password-1");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "The email or password is incorrect." }),
    ).toBeVisible();
  });

  test("ignore an off-site ?next= redirect", async ({ page }) => {
    await page.goto("/login?next=//evil.example");
    await page.getByLabel("Email address").fill(users.patient);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/localhost:3100\/patient$/);
  });
});

test.describe("each role lands on its own workspace and cannot reach others", () => {
  test("patient", async ({ page }) => {
    await signIn(page, users.patient);
    await expect(page).toHaveURL(/\/patient$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hello, Alice");
    // Her care team and her upcoming appointment both name Dr. Keza.
    await expect(page.getByText("Dr. Amina Keza").first()).toBeVisible();

    for (const path of ["/doctor", "/admin"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/patient$/);
    }
  });

  test("patient sees who they share with", async ({ page }) => {
    await signIn(page, users.patient);
    await page.goto("/patient/sharing");
    await expect(
      page.getByRole("link", { name: "View details: Inzira Demo Hospital (fictional)" }),
    ).toBeVisible();
    await expect(page.getByText("Full health history")).toBeVisible();
  });

  test("verified doctor", async ({ page }) => {
    await signIn(page, users.doctor);
    await expect(page).toHaveURL(/\/doctor$/);
    await expect(page.getByText("Alice Uwimana")).toBeVisible();
    await expect(page.getByText("Samuel Habimana")).toBeVisible();
    await expect(page.getByText("Diane Ingabire")).toHaveCount(0);

    for (const path of ["/patient", "/admin"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/doctor$/);
    }
  });

  test("doctor without an authenticator must set one up first (D51)", async ({ page }) => {
    await signIn(page, users.unverifiedDoctor, undefined, { mfa: false });
    await expect(page).toHaveURL(/\/mfa$/);
    await expect(page.getByRole("heading", { name: "Set up two-step sign-in" })).toBeVisible();
    for (const path of ["/doctor", "/doctor/patients", "/patient"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/mfa$/);
    }
  });

  test("hospital admin", async ({ page }) => {
    await signIn(page, users.hospitalAdmin);
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByText("Inzira Demo Hospital (fictional)")).toBeVisible();
    // Dr. Mugisha's licence is waiting in the review queue.
    await expect(page.getByRole("link", { name: "Dr. Jean-Paul Mugisha" })).toBeVisible();

    for (const path of ["/patient", "/doctor"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/admin$/);
    }
  });

  test("platform admin", async ({ page }) => {
    await signIn(page, users.platformAdmin);
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: "Platform administration" })).toBeVisible();
  });

  test("sign out ends the session", async ({ page }) => {
    await signIn(page, users.patient);
    await page.locator("summary").first().click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto("/patient");
    await expect(page).toHaveURL(/\/login/);
  });
});

test("new patient: register → confirm email → accept policies → create profile", async ({
  page,
}) => {
  const email = `e2e.${Date.now()}@example.test`;
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Test Patient (fictional)");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/check-email$/);

  await page.goto(await latestEmailLink(email));
  await expect(page).toHaveURL(/\/onboarding$/);

  // Nothing is pre-ticked: submitting without ticking is refused.
  await page.getByRole("button", { name: "Accept and continue" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Please accept each item" }),
  ).toBeVisible();

  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button", { name: "Accept and continue" }).click();
  await expect(page.getByRole("heading", { name: "Your health profile" })).toBeVisible();

  await page.getByLabel("Date of birth", { exact: true }).fill("1990-06-15");
  await page.getByLabel("Sex assigned at birth").selectOption("female");
  await page.getByRole("button", { name: "Create my profile" }).click();
  await expect(page).toHaveURL(/\/patient$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hello, Test");
});

test("patient dashboard works on mobile @responsive", async ({ page }) => {
  await signIn(page, users.patient);
  const tabBar = page.getByRole("navigation", { name: "Main" }).last();
  await expect(tabBar).toBeVisible();
  await tabBar.getByRole("link", { name: "Sharing & access" }).click();
  await expect(page).toHaveURL(/\/patient\/sharing$/);
});
