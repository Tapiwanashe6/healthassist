import { expect, test, type Page } from "@playwright/test";
import { latestEmailLink, PASSWORD, signIn, users } from "./helpers";

/**
 * Phase 3 journeys (appointments & assignment) against the seeded fictional
 * hospital. Each test creates its own patient and cancels or completes what it
 * books, so the suite runs repeatedly without a database reset.
 */

const KEZA = "00000000-0000-4000-a000-000000000011";
const HOSPITAL = "Inzira Demo Hospital (fictional)";
const TZ = "Africa/Kigali";

async function signOut(page: Page) {
  await page.context().clearCookies();
}

/** Local date and time in the hospital's timezone, `minutes` from now. */
function kigali(minutes = 0) {
  const at = new Date(Date.now() + minutes * 60000);
  return {
    date: new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(at),
    time: new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(at),
  };
}

function addDays(day: string, days: number) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function registerPatientAccount(page: Page, fullName: string, email: string) {
  await page.goto("/register");
  await page.getByLabel("Full name").fill(fullName);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/check-email$/);
  await page.goto(await latestEmailLink(email));
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole("heading", { name: "Before you continue" })).toBeVisible();
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button", { name: "Accept and continue" }).click();
  await expect(page.getByRole("heading", { name: "Your health profile" })).toBeVisible();
  await page.getByLabel("Date of birth", { exact: true }).fill("1993-02-11");
  await page.getByLabel("Sex assigned at birth").selectOption("female");
  await page.getByRole("button", { name: "Create my profile" }).click();
  await expect(page).toHaveURL(/\/patient$/);
}

test("patient books at a new hospital (D24), requests another, admin schedules and reschedules, patient cancels", async ({
  page,
}) => {
  const stamp = Date.now();
  const fullName = `Booking Test ${stamp} (fictional)`;
  const email = `e2e.booking.${stamp}@example.test`;
  await registerPatientAccount(page, fullName, email);

  // 1. Book an open time. The hospital doesn't hold the record yet, so the
  //    patient sees exactly what it will see and must agree.
  await page.goto("/patient/appointments");
  await page.getByRole("link", { name: "Book or request" }).click();
  await page
    .getByRole("listitem")
    .filter({ hasText: HOSPITAL })
    .getByRole("link", { name: "Choose" })
    .click();
  await expect(page.getByText(`${HOSPITAL} doesn't hold your record yet`)).toBeVisible();
  await expect(page.getByText("It will not see your health records")).toBeVisible();

  const bookForm = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Book this time" }) });
  await bookForm.locator("label:has(input[name=slot])").first().click();
  await bookForm.getByLabel("Reason for the visit (optional)").fill("Persistent cough (fictional)");
  await expect(bookForm.getByRole("checkbox")).not.toBeChecked();
  await bookForm.getByRole("checkbox").check();
  await bookForm.getByRole("button", { name: "Book this time" }).click();
  await expect(page).toHaveURL(/\/patient\/appointments\?done=booked$/);
  await expect(page.getByText("Your appointment is booked")).toBeVisible();
  await expect(page.getByText("Dr. Amina Keza").first()).toBeVisible();

  // 2. A request: the hospital now holds the record, so no disclosure again.
  await page.getByRole("link", { name: "Book or request" }).click();
  await page
    .getByRole("listitem")
    .filter({ hasText: HOSPITAL })
    .getByText("Already holds your record")
    .waitFor();
  await page
    .getByRole("listitem")
    .filter({ hasText: HOSPITAL })
    .getByRole("link", { name: "Choose" })
    .click();
  await expect(page.getByText("doesn't hold your record yet")).toHaveCount(0);
  await page.getByLabel("Preferred date").fill(addDays(kigali().date, 7));
  await page.getByLabel("Preferred time of day").selectOption("afternoon");
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page).toHaveURL(/\/patient\/appointments\?done=requested$/);
  await expect(page.getByText("The hospital will choose a time and doctor")).toBeVisible();
  await signOut(page);

  // 3. The admin schedules the request, then reschedules it (reason required).
  await signIn(page, users.hospitalAdmin);
  await page.goto("/admin/appointments?view=requests");
  await page.getByRole("row").filter({ hasText: fullName }).getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fullName);
  const day = addDays(kigali().date, 20);
  await page.getByLabel("Doctor", { exact: true }).selectOption(KEZA);
  await page.getByLabel("Date", { exact: true }).fill(day);
  await page.getByLabel("Time", { exact: true }).fill("15:00");
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(page.getByText("Saved. The patient and doctor have been notified.")).toBeVisible();
  await expect(page.getByText("Scheduled", { exact: true }).first()).toBeVisible();

  await page.getByLabel("Time", { exact: true }).fill("15:30");
  await page.getByLabel("Reason for the change").fill("Doctor in theatre (fictional)");
  await page.getByRole("button", { name: "Save change" }).click();
  await expect(page.getByText("“Doctor in theatre (fictional)”")).toBeVisible();
  await expect(page.getByText("Requested → Scheduled")).toBeVisible();
  await signOut(page);

  // 4. The doctor sees both appointments.
  await signIn(page, users.doctor);
  await page.goto("/doctor/appointments");
  await expect(page.getByText(fullName)).toHaveCount(2);
  await signOut(page);

  // 5. The patient cancels both, giving reasons.
  await signIn(page, email);
  await page.goto("/patient/appointments");
  for (const reason of ["Feeling better (fictional)", "Travelling (fictional)"]) {
    const item = page
      .getByRole("listitem")
      .filter({ has: page.getByText("Cancel appointment…") })
      .first();
    await item.getByText("Cancel appointment…").click();
    await item.getByLabel("Reason for cancelling").fill(reason);
    await item.getByRole("button", { name: "Cancel appointment", exact: true }).click();
    await expect(page.getByText(`You cancelled: ${reason}`)).toBeVisible();
  }
  await expect(page.getByText("No upcoming appointments.")).toBeVisible();
});

test("staff book a patient today → check-in → doctor starts and completes; every step in the history", async ({
  page,
}) => {
  test.skip(
    kigali(60).date !== kigali().date,
    "too close to midnight in Kigali for a same-day visit",
  );
  const fullName = `Visit Test ${Date.now()} (fictional)`;

  // 1. Register a patient without an account and book them for today.
  await signIn(page, users.hospitalAdmin);
  await page.goto("/admin/patients/new");
  const form = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Register patient" }) });
  await form.getByLabel("Full name").fill(fullName);
  await form.getByLabel("Date of birth").fill("1981-07-19");
  await form.getByLabel("Sex assigned at birth").selectOption("male");
  await form.getByRole("button", { name: "Register patient" }).click();
  await expect(page).toHaveURL(/\/admin\/patients\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "Book appointment" }).click();
  await expect(page).toHaveURL(/\/admin\/appointments\/new\?patient=/);

  await page.getByLabel("Doctor", { exact: true }).selectOption(KEZA);
  await page.getByLabel("Date", { exact: true }).fill(kigali().date);
  await page.getByLabel("Length (minutes)").fill("5");
  // Dr. Keza may already be booked at a given minute (earlier runs): the
  // database refuses the overlap, so try the next free five minutes.
  for (let attempt = 0; attempt < 10; attempt++) {
    const at = kigali(10 + attempt * 6);
    test.skip(at.date !== kigali().date, "ran out of time today in Kigali");
    await page.getByLabel("Time", { exact: true }).fill(at.time);
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" && new URL(r.url()).pathname === "/admin/appointments/new",
    );
    await page.getByRole("button", { name: "Book appointment" }).click();
    await response;
    const booked = await page
      .waitForURL(/\/admin\/appointments\/[0-9a-f-]{36}$/, { timeout: 5000 })
      .then(
        () => true,
        () => false,
      );
    if (booked) break;
    await expect(page.getByText("That time is no longer available")).toBeVisible();
  }
  await expect(page).toHaveURL(/\/admin\/appointments\/[0-9a-f-]{36}$/);
  const appointmentUrl = page.url();

  // 2. Check in.
  await page.getByRole("button", { name: "Check the patient in" }).click();
  await expect(page.getByText("The patient is checked in.")).toBeVisible();
  await expect(page.getByText("Scheduled → Checked in")).toBeVisible();
  await signOut(page);

  // 3. The doctor starts and completes the visit.
  await signIn(page, users.doctor);
  await page.goto("/doctor/appointments");
  const visit = page.getByRole("listitem").filter({ hasText: fullName });
  await visit.getByRole("button", { name: "Start visit" }).click();
  await expect(visit.getByRole("button", { name: "Complete visit" })).toBeVisible();
  await visit.getByRole("button", { name: "Complete visit" }).click();
  await expect(visit.getByText("Completed")).toBeVisible();
  await signOut(page);

  // 4. Every status change is in the appointment's history.
  await signIn(page, users.hospitalAdmin);
  await page.goto(appointmentUrl);
  for (const step of [
    "Scheduled → Checked in",
    "Checked in → In progress",
    "In progress → Completed",
  ])
    await expect(page.getByText(step)).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel appointment", exact: true })).toHaveCount(
    0,
  );
});

test("appointment and schedule pages are closed to other roles", async ({ page }) => {
  await signIn(page, users.patient);
  for (const path of ["/admin/appointments", "/admin/schedules", "/doctor/appointments"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/patient$/);
  }
  await signOut(page);

  await signIn(page, users.doctor);
  for (const path of ["/admin/appointments", "/admin/schedules", "/patient/appointments"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/doctor$/);
  }
  await signOut(page);

  // Working hours are set by the hospital admin only (D25).
  await signIn(page, users.hospitalAdmin);
  await page.goto("/admin/schedules");
  await expect(page.getByRole("heading", { name: "Dr. Amina Keza" })).toBeVisible();
  await expect(
    page.getByText("Patients can't book this doctor until their licence is verified."),
  ).toBeVisible();
});
