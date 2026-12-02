import { expect, test } from "@playwright/test";
test("a browser renders the arena and joins a live room", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("canvas")).toHaveAttribute("data-rendered", "true");
  await expect(page.getByRole("status")).toHaveText("Room connected");
});

test("keyboard drives the rendered sedan and the camera can return to chase", async ({ page }) => {
  await page.setViewportSize({width:640,height:400});
  await page.goto("/");
  await expect(page.locator("canvas")).toHaveAttribute("data-rendered","true");
  await page.keyboard.down("w");
  await expect.poll(async () => Number(await page.locator("#speed").textContent()),{timeout:12000}).toBeGreaterThan(8);
  await page.keyboard.up("w");
  await page.getByRole("button",{name:"Arena view"}).click();
  await page.getByRole("button",{name:"Chase view"}).click();
  await expect(page.getByRole("button",{name:"Arena view"})).toBeVisible();
});
