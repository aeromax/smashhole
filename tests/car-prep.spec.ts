import { expect, test } from "@playwright/test";
import { encodeCarGlb } from "../apps/server/src/garage";
import { wheelIds } from "../packages/shared/src/garage";
import type { GarageCar } from "../packages/shared/src/garage";

function cube(id: string, kind: GarageCar["parts"][number]["kind"], center: [number, number, number], size: [number, number, number]) {
  const corners = Array.from({ length: 8 }, (_, i) => size.map((side, axis) => side * ((i >> axis) & 1 ? 0.5 : -0.5)));
  const faces = [0, 2, 1, 2, 3, 1, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 4, 6, 2, 1, 3, 5, 3, 7, 5];
  return { id, kind, center, size, vertices: faces.flatMap((i) => corners[i]),
    maxCrush: 0.4, paint: kind === "body", color: kind === "body" ? 0x8a9b52 : 0x2c2c2c };
}

const chassis = cube("chassis", "body", [0, 0.3, 0], [1.75, 0.6, 4.5]);
const sourceParts = [chassis, ...wheelIds.map((wheel, index) =>
  cube(wheel, "wheel", [index % 2 ? -0.95 : 0.95, -0.02, index < 2 ? 1.45 : -1.45], [0.3, 0.68, 0.68]),
)];
const model = encodeCarGlb({ parts: [{ ...chassis, center: [0, 0, 0],
  vertices: sourceParts.flatMap((part) => part.vertices.map((value, i) => value + part.center[i % 3])),
}] });

test("an admin can prepare a model, drive it, and publish it to the practice garage", async ({ page, request }) => {
  test.setTimeout(60_000);
  const name = `Fixture ${Date.now()}`;
  await page.goto("/admin/cars");
  const password = page.getByLabel("Admin password");
  await password.fill("invalid");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.locator("#prep-status")).toHaveText("Incorrect admin password.");
  const anonymous = await request.post("/api/admin/cars", { data: {} });
  expect(anonymous.status()).toBe(401);
  await password.fill("playwright-admin-fixture");
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByLabel("Model files").setInputFiles({ name: "fixture.glb", mimeType: "model/gltf-binary", buffer: model });
  await expect(page.locator("#prep-status")).toContainText("5 pieces");
  for (const [index, corner] of wheelIds.entries()) {
    await page.getByLabel("Mesh piece").selectOption(String(index + 1));
    await expect(page.getByLabel("Part type")).toHaveValue("wheel");
    await expect(page.getByLabel("Wheel corner")).toHaveValue(corner);
  }
  await page.getByLabel("Car name").fill(name);
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Open test bay" }).click();
  const bay = await popup;
  await expect(bay.getByRole("heading", { name: "Test Bay" })).toBeVisible();
  await expect(bay.locator("canvas")).toHaveAttribute("data-rendered", "true", { timeout: 15_000 });
  await bay.keyboard.down("w");
  await expect.poll(async () => Number(await bay.locator("#speed").textContent()), { timeout: 12_000 }).toBeGreaterThan(20);
  await bay.keyboard.up("w");
  await bay.close();

  await page.getByRole("button", { name: "Publish to garage" }).click();
  await expect(page.locator("#prep-status")).toContainText(`Published ${name}`);
  const id = name.toLowerCase().replace(" ", "-");
  const publishedModel = await request.get(`/api/cars/${id}/car.glb`);
  expect(publishedModel.ok()).toBe(true);
  expect((await publishedModel.body()).subarray(0, 4).toString()).toBe("glTF");
  await page.goto("/");
  await page.getByLabel("Practice car").selectOption(id);
  await expect(page.locator("#event")).toHaveText(name);
  await expect(page.locator("canvas")).toHaveAttribute("data-rendered", "true", { timeout: 15_000 });
});


test("Juggernaut replaces the selected race cars with a truck and a shitbox", async ({ browser, baseURL }) => {
  test.setTimeout(65_000);
  const [host, guest] = await Promise.all([browser.newPage(), browser.newPage()]);
  try {
    await host.goto(baseURL ?? "http://127.0.0.1:5173");
    await host.getByRole("button", { name: "Multiplayer" }).click();
    await host.getByLabel("Driver name").fill("Host");
    await host.getByLabel("Server password").fill("playwright-room-fixture");
    await host.getByLabel("Car", { exact: true }).selectOption("weekend-muscle");
    await host.getByRole("button", { name: "Enter room" }).click();
    await expect(host.locator("canvas")).toHaveAttribute("data-vehicle", "weekend-muscle");
    await guest.goto(host.url());
    await guest.getByLabel("Driver name").fill("Guest");
    await guest.getByLabel("Server password").fill("playwright-room-fixture");
    await guest.getByRole("button", { name: "Enter room" }).click();
    for (const page of [host, guest]) {
      await page.getByRole("button", { name: "Multiplayer" }).click();
      await expect(page.locator("#roster li")).toHaveCount(2);
      await page.locator("#ready").click();
    }
    await host.getByLabel("Game mode").selectOption("juggernaut");
    await host.locator("#start").click();
    await expect.poll(async () => {
      const cars = await Promise.all([host, guest].map((page) => page.locator("canvas").getAttribute("data-vehicle")));
      return cars.sort();
    }, { timeout: 20_000 }).toEqual(["municipal-menace", "shitbox-deluxe"]);
  } finally {
    await Promise.all([host.close(), guest.close()]);
  }
});
