// The widget on a phone: the open chat fills the screen.
import { expect, test } from "@playwright/test";
import { API, APP, testPage, WIDGET } from "./urls.ts";

test("the chat panel fills a phone screen", async ({ page, request }) => {
  // Set up a live bot through the API, as the dashboard would.
  const api = API;
  const headers = { Origin: APP };
  const email = `phone-${Date.now()}@example.com`;
  const signUp = await request.post(`${api}/api/auth/sign-up/email`, {
    headers,
    data: { email, password: "a-long-password-123", name: "Phone Owner" },
  });
  expect(signUp.ok()).toBeTruthy();
  const org = await request.post(`${api}/api/auth/organization/create`, {
    headers,
    data: { name: "Phone Shop", slug: `phone-${Date.now()}` },
  });
  expect(org.ok()).toBeTruthy();
  const bot = await request.patch(`${api}/api/v1/bot`, {
    headers,
    data: { isLive: true, allowedOrigins: [WIDGET] },
  });
  const { publicKey } = await bot.json();

  await page.goto(testPage(publicKey));
  const chat = page.frameLocator("#support-desk-widget");
  await chat.getByRole("button", { name: "Chat with us" }).click();
  const panel = chat.getByRole("dialog", { name: "Phone Shop assistant" });
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  const viewport = page.viewportSize()!;
  expect(Math.round(box!.width)).toBe(viewport.width);
  expect(Math.round(box!.height)).toBe(viewport.height);
});
