import { expect, test } from "@playwright/test";
test("a browser renders the arena and joins a live room", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("canvas")).toHaveAttribute("data-rendered", "true");
  await expect(page.getByRole("status")).toHaveText("Room connected");
});

test("keyboard drives the rendered sedan and the camera can return to chase", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 400 });
  await page.goto("/");
  await expect(page.locator("canvas")).toHaveAttribute("data-rendered", "true");
  await page.keyboard.down("w");
  await expect
    .poll(async () => Number(await page.locator("#speed").textContent()), { timeout: 12000 })
    .toBeGreaterThan(8);
  await page.keyboard.up("w");
  await page.getByRole("button", { name: "Arena view" }).click();
  await page.getByRole("button", { name: "Chase view" }).click();
  await expect(page.getByRole("button", { name: "Arena view" })).toBeVisible();
});

test("a standard gamepad trigger accelerates the sedan", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 400 });
  await page.addInitScript(() => {
    const buttons = Array.from({ length: 17 }, (_, index) => ({
      pressed: index === 7,
      touched: index === 7,
      value: index === 7 ? 1 : 0,
    }));
    Object.defineProperty(navigator, "getGamepads", {
      value: () => [{ mapping: "standard", axes: [0, 0, 0, 0], buttons }],
    });
  });
  await page.goto("/");
  await page.bringToFront();
  await expect
    .poll(async () => Number(await page.locator("#speed").textContent()), { timeout: 15000 })
    .toBeGreaterThan(8);
});

test("driving into the far barrier leaves persistent body damage", async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 640, height: 400 });
  await page.goto("/");
  await expect(page.locator("canvas")).toHaveAttribute("data-rendered", "true");
  await page.keyboard.down("w");
  await expect
    .poll(async () => Number(await page.locator("#integrity").textContent()), { timeout: 60000 })
    .toBeLessThan(99);
  await page.keyboard.up("w");
  await expect(page.locator("#engine-status")).not.toHaveText("Engine 100%");
});
