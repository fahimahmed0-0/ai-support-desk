// The plan's end-to-end journey: sign up, add knowledge, install, chat on a test page,
// leave a lead, and see it in the dashboard; then hand off and reply from the inbox.
import { expect, type Page, test } from "@playwright/test";
import { testPage as testPageFor, WIDGET } from "./urls.ts";

/** The chat runs inside its own iframe on the website. */
const chat = (site: Page) => site.frameLocator("#support-desk-widget");

async function signUpWithBusiness(page: Page, business: string) {
  const email = `owner-${Date.now()}@example.com`;
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Pat Owner");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a-long-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Set up your business" })).toBeVisible();
  await page.getByLabel("Business name").fill(business);
  await page.getByRole("button", { name: "Create business" }).click();
  await expect(page.getByRole("heading", { name: "What your bot knows" })).toBeVisible();
}

async function goLiveOnTestPage(page: Page): Promise<string> {
  await page.getByRole("link", { name: "Add to your website" }).click();
  await page.getByLabel("One address per line").fill(WIDGET);
  await page.getByRole("button", { name: "Save websites" }).click();
  await page.getByRole("button", { name: "Go live" }).click();
  await expect(page.getByText("Live", { exact: true })).toBeVisible();
  const key = await page.locator("code").first().textContent();
  return testPageFor(key!);
}

test("a business owner sets up the assistant and a visitor gets an answer and leaves a lead", async ({
  page,
  context,
}) => {
  await signUpWithBusiness(page, "Harbour Cafe");

  await page.getByLabel("Question or topic").fill("Opening hours");
  await page
    .getByLabel("Answer")
    .fill("Harbour Cafe opening hours: we open at 8am every day and close at 6pm.");
  await page.getByRole("button", { name: "Save answer" }).click();
  await expect(page.getByText("ready")).toBeVisible();

  await page.getByLabel("Question", { exact: true }).fill("cafe opening hours open");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByText("#1 · Opening hours")).toBeVisible();

  const testPage = await goLiveOnTestPage(page);

  const site = await context.newPage();
  await site.goto(testPage);
  const widget = chat(site);
  await widget.getByRole("button", { name: "Chat with us" }).click();
  await widget
    .getByLabel("Your message")
    .fill("What are the cafe opening hours? When do you open?");
  await widget.getByLabel("Send").click();
  await expect(widget.getByText("Opening hours", { exact: true })).toBeVisible();
  await expect(widget.getByText(/we open at 8am/)).toBeVisible();
  await widget.getByLabel("Yes, helpful").click();
  await expect(widget.getByText("Thanks for telling us!")).toBeVisible();

  await widget
    .getByLabel("Your message")
    .fill("Please call me back. My name is Dana Lee, email dana@example.com");
  await widget.getByLabel("Send").click();
  await expect(widget.getByText("Thanks, Dana Lee!")).toBeVisible();

  await page.getByRole("link", { name: /Contact requests/ }).click();
  await expect(page.getByRole("cell", { name: "Dana Lee", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "dana@example.com", exact: true })).toBeVisible();
});

test("a visitor asks for a person and staff reply from the inbox", async ({ page, context }) => {
  await signUpWithBusiness(page, "Riverside Gym");
  const testPage = await goLiveOnTestPage(page);

  const site = await context.newPage();
  await site.goto(testPage);
  const widget = chat(site);
  await widget.getByRole("button", { name: "Chat with us" }).click();
  await widget.getByLabel("Your message").fill("Can I talk to a person?");
  await widget.getByLabel("Send").click();
  await expect(widget.getByText("Waiting for the team")).toBeVisible();

  await expect(page.getByRole("link", { name: /Chats\s*1 waiting/ })).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole("link", { name: /^Chats/ }).click();
  await page
    .getByRole("link", { name: /Can I talk to a person|asked a team member/ })
    .first()
    .click();
  await page.getByPlaceholder("Write a reply…").fill("Hi! This is Sam from the front desk.");
  await page.getByRole("button", { name: "Send" }).click();

  // The widget checks for staff replies every 4 seconds.
  await expect(widget.getByText("Hi! This is Sam from the front desk.")).toBeVisible({
    timeout: 15_000,
  });
  await expect(widget.getByText("You're chatting with the team")).toBeVisible();
});

test("the widget is not shown on websites that are not allowed", async ({ page }) => {
  await signUpWithBusiness(page, "Hilltop Books");
  await page.getByRole("link", { name: "Add to your website" }).click();
  await page.getByRole("button", { name: "Go live" }).click();
  const key = await page.locator("code").first().textContent();
  const site = await page.context().newPage();
  // The browser itself refuses to show the chat frame here (frame-ancestors 'none').
  await site.goto(testPageFor(key!));
  await site.waitForLoadState("networkidle");
  await site.waitForTimeout(1500);
  await expect(chat(site).getByRole("button", { name: "Chat with us" })).toHaveCount(0);
});
