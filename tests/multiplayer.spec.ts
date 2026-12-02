import { test, expect, type Page } from "@playwright/test";

async function enter(page: Page, nickname: string, password = "playwright-room-fixture") {
  await page.getByLabel("Driver name").fill(nickname);
  await page.getByLabel("Server password").fill(password);
  await page.getByRole("button", { name: "Enter room" }).click();
}

test("two isolated drivers share movement, a wall impact and the Derby result at 150 ms RTT", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(150000);
  const contexts = await Promise.all([
    browser.newContext({ viewport: { width: 580, height: 360 } }),
    browser.newContext({ viewport: { width: 580, height: 360 } }),
  ]);
  try {
    const [host, guest] = await Promise.all(contexts.map((c) => c.newPage()));
    for (const page of [host, guest]) {
      await page.routeWebSocket(/\/ws\//, (ws) => {
        const upstream = ws.connectToServer();
        ws.onMessage((data) => setTimeout(() => upstream.send(data), 75));
        upstream.onMessage((data) => setTimeout(() => ws.send(data), 75));
      });
    }
    await host.goto(baseURL!);
    await host.locator("#multiplayer").click();
    await enter(host, "Alex");
    await expect(host.locator("#status")).toHaveText("Free Roam", { timeout: 15000 });
    await guest.goto(host.url());
    await enter(guest, "Sam", "wrong");
    await expect(guest.locator("#join-error")).not.toBeEmpty();
    await enter(guest, "Sam");
    await expect(guest.locator("#status")).toHaveText("Free Roam", { timeout: 15000 });
    await host.keyboard.down("w");
    await expect(guest.locator("#opponents")).toHaveText(/Alex · [1-9]\d* km\/h/, { timeout: 30000 });
    await expect
      .poll(async () => Number(await host.locator("#integrity").textContent()), { timeout: 75000 })
      .toBeLessThan(99);
    await host.keyboard.up("w");
    await expect
      .poll(
        async () => {
          const own = await host.locator("#integrity").textContent();
          return (await guest.locator("#opponents").textContent())?.includes("Body " + own + "%");
        },
        { timeout: 15000 },
      )
      .toBe(true);
    for (const page of [host, guest]) {
      await page.locator("#multiplayer").click();
      await page.locator("#ready").click();
    }
    await host.locator("#start").click();
    await expect(guest.locator("#round-status")).toHaveText("Classic Derby · Round 1");
    await guest.locator("#retire").click();
    for (const page of [host, guest])
      await expect(page.locator("#round-status")).toHaveText("Alex wins round 1");
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
