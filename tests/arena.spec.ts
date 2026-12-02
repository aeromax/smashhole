import { expect, test } from "@playwright/test";
test("a browser renders the arena and joins a live room", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("canvas")).toHaveAttribute("data-rendered", "true");
  await expect(page.getByRole("status")).toHaveText("Room connected");
});
