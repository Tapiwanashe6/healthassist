import { expect, test, type Page } from "@playwright/test";
import { registerPatientAccount, signIn, users } from "./helpers";

/**
 * Phase 4: AI pre-consultation with the deterministic test model
 * (AI_PROVIDER=mock — no network, no key, every reply labelled "[Test model]").
 * A fresh patient each run, who cancels what they book, so the suite repeats
 * without a database reset.
 */

const HOSPITAL = "Inzira Demo Hospital (fictional)";

async function signOut(page: Page) {
  await page.context().clearCookies();
}

async function bookFirstOpenTime(page: Page, firstTime: boolean) {
  await page.goto("/patient/appointments");
  await page.getByRole("link", { name: "Book or request" }).click();
  await page
    .getByRole("listitem")
    .filter({ hasText: HOSPITAL })
    .getByRole("link", { name: "Choose" })
    .click();
  const form = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Book this time" }) });
  await form.locator("label:has(input[name=slot])").first().click();
  if (firstTime) await form.getByRole("checkbox").check();
  await form.getByRole("button", { name: "Book this time" }).click();
  await expect(page).toHaveURL(/\/patient\/appointments\?done=booked$/);
}

async function send(page: Page, text: string, expectReply: string | RegExp) {
  await page.getByLabel("Your message").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText(expectReply).last()).toBeVisible();
}

test("patient prepares with the AI assistant, edits and shares the summary; the doctor reads it; revoking ends access", async ({
  page,
}) => {
  const stamp = Date.now();
  const fullName = `AI Prep Test ${stamp} (fictional)`;
  const email = `e2e.aiprep.${stamp}@example.test`;
  await registerPatientAccount(page, fullName, email);
  await bookFirstOpenTime(page, true);

  // 1. Consent to AI processing first (unticked by default; required).
  await page.getByRole("button", { name: "Prepare with the AI assistant" }).first().click();
  await expect(page).toHaveURL(/\/patient\/pre-consultations\/start\?appointment=/);
  await expect(page.getByText("not a doctor").first()).toBeVisible();
  await expect(page.getByRole("checkbox")).not.toBeChecked();
  await page.getByRole("button", { name: "Accept and start" }).click();
  await expect(
    page.getByText("Please confirm that you understand how the assistant works."),
  ).toBeVisible();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Accept and start" }).click();
  await expect(page).toHaveURL(/\/patient\/pre-consultations\/[0-9a-f-]{36}$/);
  const chatUrl = page.url();
  const pcId = chatUrl.split("/").at(-1)!;

  // 2. The chat: labelled as an AI, one question at a time.
  await expect(page.getByText("You are talking to an AI assistant, not a doctor.")).toBeVisible();
  await send(
    page,
    "I have had a dry cough for two weeks (fictional).",
    "[Test model] When did this start",
  );
  await send(page, "It started after a cold.", "[Test model] How severe is it");
  await send(page, "Moderate, worse at night.", "[Test model] Are you taking any medicines");
  await send(
    page,
    "I take paracetamol tablets sometimes.",
    "[Test model] Do you have any allergies?",
  );
  await send(page, "None that I know of.", "[Test model] Is there anything you would like to ask");
  await send(page, "Should I stay home from work?", "[Test model] Thank you, that is everything");
  await expect(page.getByText("The assistant has what it needs.")).toBeVisible();

  // 3. The summary: reviewed by the patient before anything is shared.
  await page.getByRole("button", { name: "Prepare my summary" }).click();
  await expect(page).toHaveURL(new RegExp(`/patient/pre-consultations/${pcId}/report$`));
  await expect(page.getByText("AI-assisted summary of what you reported")).toBeVisible();
  await expect(page.getByText("Test model summary: I have had a dry cough").first()).toBeVisible();
  await expect(page.getByText("written by the assistant")).toBeVisible();

  await page.getByLabel("Add allergies (one per line)").fill("Penicillin (fictional)");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Your changes are saved.")).toBeVisible();
  await expect(page.getByText("edited by you")).toBeVisible();
  await expect(page.getByText("Penicillin (fictional)").first()).toBeVisible();

  await expect(
    page.getByText("not your conversation with the assistant, which stays private"),
  ).toBeVisible();
  const share = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Share summary" }) });
  await expect(share.getByRole("checkbox")).not.toBeChecked();
  await share.getByRole("button", { name: "Share summary" }).click();
  await expect(
    page.getByText("Please confirm that you understand what you are sharing."),
  ).toBeVisible();
  await share.getByRole("checkbox").check();
  await share.getByRole("button", { name: "Share summary" }).click();
  await expect(page.getByText(`Your summary is shared with ${HOSPITAL}`)).toBeVisible();
  const consentHref = await page
    .getByRole("link", { name: "Stop sharing in Sharing & access" })
    .getAttribute("href");
  await signOut(page);

  // 4. The doctor opens it (audited chart session + consent).
  await signIn(page, users.doctor);
  await page.goto("/doctor/appointments");
  await page
    .getByRole("listitem")
    .filter({ hasText: fullName })
    .getByRole("button", { name: "Open pre-consultation summary" })
    .click();
  await expect(page).toHaveURL(new RegExp(`/doctor/pre-consultations/${pcId}$`));
  await expect(page.getByText("AI-assisted summary of what the patient reported.")).toBeVisible();
  await expect(page.getByText("Edited by the patient")).toBeVisible();
  await expect(page.getByText("Penicillin (fictional)").first()).toBeVisible();
  // The conversation itself is never shown to the doctor.
  await expect(page.getByText("[Test model]")).toHaveCount(0);
  await signOut(page);

  // 5. The patient stops sharing: the doctor loses access at once.
  await signIn(page, email);
  await page.goto(consentHref!);
  await page.getByRole("checkbox").last().check();
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByText("You have stopped sharing. Access has ended.")).toBeVisible();
  await signOut(page);

  await signIn(page, users.doctor);
  await page.goto(`/doctor/pre-consultations/${pcId}`);
  await expect(page.getByText("This summary isn't available")).toBeVisible();
  await page.goto("/doctor/appointments");
  await expect(
    page
      .getByRole("listitem")
      .filter({ hasText: fullName })
      .getByRole("button", { name: "Open pre-consultation summary" }),
  ).toHaveCount(0);
  await signOut(page);

  // 6. A red flag stops a new conversation with urgent-care advice.
  await signIn(page, email);
  await bookFirstOpenTime(page, false);
  await page.getByRole("button", { name: "Prepare with the AI assistant" }).first().click();
  // AI consent is already given: straight into the chat.
  await expect(page).toHaveURL(/\/patient\/pre-consultations\/[0-9a-f-]{36}$/);
  await page
    .getByLabel("Your message")
    .fill("I have crushing chest pain and I can't breathe (fictional).");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Please get medical help now")).toBeVisible();
  await expect(page.getByText("Please don't wait for your appointment")).toBeVisible();
  await expect(page.getByLabel("Your message")).toHaveCount(0);

  // Clean up: cancel both appointments.
  await page.goto("/patient/appointments");
  for (const reason of ["Done testing (fictional)", "Done testing too (fictional)"]) {
    const item = page
      .getByRole("listitem")
      .filter({ has: page.getByText("Cancel appointment…") })
      .first();
    await item.getByText("Cancel appointment…").click();
    await item.getByLabel("Reason for cancelling").fill(reason);
    await item.getByRole("button", { name: "Cancel appointment", exact: true }).click();
    await expect(page.getByText(`You cancelled: ${reason}`)).toBeVisible();
  }
});
