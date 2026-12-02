interface ObservedNode {
  name: string;
  children: ObservedNode[];
  isScene?: boolean;
  geometry?: { attributes: { position: { array: Float32Array } } };
  getObjectByName(name: string): ObservedNode | undefined;
}
declare global {
  interface Window {
    derbyScene?: ObservedNode;
  }
}
async function bodyShape(page: Page, id: string) {
  return page.evaluate((id) => {
    const body = window.derbyScene?.getObjectByName(id);
    if (!body) return "";
    let hash = 2166136261;
    for (const part of body.children.filter((p) => p.name.startsWith("body_") || p.name === "roof")) {
      const positions = part.geometry!.attributes.position.array;
      for (const byte of new Uint8Array(positions.buffer, positions.byteOffset, positions.byteLength))
        hash = Math.imul(hash ^ byte, 16777619);
    }
    return hash.toString(16);
  }, id);
}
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
  test.setTimeout(195000);
  const contexts = await Promise.all([
    browser.newContext({ viewport: { width: 580, height: 360 } }),
    browser.newContext({ viewport: { width: 580, height: 360 } }),
  ]);
  try {
    const [host, guest] = await Promise.all(contexts.map((c) => c.newPage()));
    for (const page of [host, guest]) {
      await page.addInitScript(() => {
        const devtools = new EventTarget();
        Object.defineProperty(window, "__THREE_DEVTOOLS__", { value: devtools });
        devtools.addEventListener("observe", (event) => {
          const node = (event as CustomEvent<ObservedNode>).detail;
          if (node.isScene) window.derbyScene = node;
        });
      });
      page.on("pageerror", (error) => console.error("Browser error", error.message));
      await page.addInitScript(() => {
        const Native = window.WebSocket;
        class DelayedSocket extends Native {
          constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols);
            if (!new URL(url).pathname.startsWith("/ws/")) return;
            const delayed = new WeakSet<Event>();
            this.addEventListener("message", (event) => {
              if (delayed.has(event)) return;
              event.stopImmediatePropagation();
              const copy = new MessageEvent("message", { data: event.data, origin: event.origin });
              delayed.add(copy);
              setTimeout(() => this.dispatchEvent(copy), 75);
            });
          }
          override send(data: Parameters<WebSocket["send"]>[0]) {
            if (!new URL(this.url).pathname.startsWith("/ws/")) {
              super.send(data);
              return;
            }
            const copy = ArrayBuffer.isView(data)
              ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
              : data;
            setTimeout(() => {
              if (this.readyState === Native.OPEN) super.send(copy);
            }, 75);
          }
        }
        window.WebSocket = DelayedSocket;
      });
    }
    await host.goto(baseURL!);
    await host.locator("#multiplayer").click();
    await enter(host, "Alex");
    await expect
      .poll(
        async () => [
          await host.locator("#status").textContent(),
          await host.locator("#join-error").textContent(),
        ],
        { timeout: 20000 },
      )
      .toEqual(["Free Roam", ""]);
    await guest.goto(host.url());
    await enter(guest, "Sam", "wrong");
    await expect(guest.locator("#join-error")).toContainText("Incorrect room password", {
      timeout: 15000,
    });
    await enter(guest, "Sam");
    await expect(guest.locator("#status")).toHaveText("Free Roam", { timeout: 15000 });
    const driver = await guest.locator("#opponents li").first().getAttribute("data-driver");
    if (!driver) throw new Error("Guest never received the host car");
    const pristine = await bodyShape(host, driver);
    expect(pristine).not.toBe("");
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
    await expect
      .poll(
        async () => {
          const a = await bodyShape(host, driver);
          return a !== pristine && a === (await bodyShape(guest, driver));
        },
        { timeout: 20000 },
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
    await host.locator("#free").click();
    for (const page of [host, guest]) {
      await expect(page.locator("#round-status")).toHaveText("Free Roam");
      await page.locator("#ready").click();
    }
    await expect(guest.getByLabel("Game mode")).toBeHidden();
    await host.getByLabel("Game mode").selectOption("sumo");
    await host.locator("#start").click();
    for (const page of [host, guest]) {
      await expect(page.locator("h1")).toHaveText("The Plate");
      await expect(page.locator("#objective-status")).toHaveText("Plate diameter 80 m");
    }
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
